import { installPackage, packageRegistration } from './skill-packages'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { RemoveSkillsResult, Skill, SkillApproval } from '../shared/ipc-contract'
import { getHarness, harnessRegistry } from './harness/index'
import { consumeReview } from './skill-review'
import { parseSkillFrontmatter } from './skill-frontmatter'
import { t } from './translate'

function stripAnsi(s: string): string {
  return s
    // CSI: ESC [ <params> <intermediates> <final 0x40-0x7E>
    .replace(/\x1b\[[\d;?>=!]*[@-~]/g, '')
    // OSC: ESC ] ... BEL or ST
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    // Single-char escape sequences (ESC + one letter)
    .replace(/\x1b[A-Za-z=>]/g, '')
}

function canonicalSkillsDir(scope: 'project' | 'global', projectPath: string): string {
  return scope === 'project'
    ? path.join(projectPath, '.agents', 'skills')
    : path.join(os.homedir(), '.agents', 'skills')
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

type SkillRoot = { path: string; harnessIds: Set<string> }

function skillRoots(scope: 'project' | 'global', projectPath: string): SkillRoot[] {
  const roots = new Map<string, SkillRoot>()
  const canonical = canonicalSkillsDir(scope, projectPath)
  for (const harness of harnessRegistry.list()) {
    if (!harness.capabilities.skills) continue
    for (const location of harness.getSkillLocations(scope, projectPath)) {
      const normalized = path.resolve(location.path)
      const existing = roots.get(normalized) ?? {
        path: normalized,
        harnessIds: new Set<string>(),
      }
      existing.harnessIds.add(harness.id)
      roots.set(normalized, existing)
    }
  }
  // The canonical store remains manageable even when no installed adapter is
  // currently available.
  if (!roots.has(path.resolve(canonical))) {
    roots.set(path.resolve(canonical), {
      path: path.resolve(canonical), harnessIds: new Set(),
    })
  }
  return [...roots.values()]
}

const availabilityCache = new Map<string, { expires: number; available: boolean }>()
const availabilityInflight = new Map<string, Promise<boolean>>()

async function skillHarnessAvailable(harness: ReturnType<typeof harnessRegistry.list>[number]): Promise<boolean> {
  const cached = availabilityCache.get(harness.id)
  if (cached && cached.expires > Date.now()) return cached.available
  const pending = availabilityInflight.get(harness.id)
  if (pending) return pending
  const probe = (async () => {
    let available = false
    try { available = (await harness.probeAvailability()).available } catch { /* unavailable */ }
    availabilityCache.set(harness.id, { available, expires: Date.now() + 30_000 })
    return available
  })()
  availabilityInflight.set(harness.id, probe)
  try { return await probe } finally { availabilityInflight.delete(harness.id) }
}

async function installedSkillHarnesses() {
  return (await Promise.all(harnessRegistry.list().map(async (harness) => {
    if (!harness.capabilities.skills) return null
    return await skillHarnessAvailable(harness) ? harness : null
  }))).filter((harness): harness is NonNullable<typeof harness> => harness !== null)
}

export type SkillLinkResult = { path: string; status: 'created' | 'linked' | 'conflict' }

/** Link one canonical skill into native roots for installed harnesses that do
 * not discover `.agents/skills` at this scope. Existing entries are never
 * replaced. Exported for filesystem-level tests. */
export async function reconcileSkillLinks(
  canonicalSkillDir: string,
  nativeTargets: string[],
): Promise<SkillLinkResult[]> {
  const results: SkillLinkResult[] = []
  const physicalCanonical = await fs.realpath(canonicalSkillDir)
  for (const root of new Set(nativeTargets.map((target) => path.resolve(target)))) {
    const destination = path.join(root, path.basename(canonicalSkillDir))
    try {
      const resolved = await fs.realpath(destination)
      results.push({ path: destination, status: path.resolve(resolved) === path.resolve(physicalCanonical) ? 'linked' : 'conflict' })
      continue
    } catch {
      // Missing and broken links are distinguished below with lstat.
    }
    try {
      await fs.lstat(destination)
      results.push({ path: destination, status: 'conflict' })
      continue
    } catch { /* absent */ }
    try {
      await ensureDirectory(path.dirname(root))
      await ensureDirectory(root)
    } catch {
      results.push({ path: destination, status: 'conflict' })
      continue
    }
    const target = process.platform === 'win32'
      ? path.resolve(canonicalSkillDir)
      : path.relative(root, canonicalSkillDir)
    try {
      await fs.symlink(target, destination, process.platform === 'win32' ? 'junction' : 'dir')
      results.push({ path: destination, status: 'created' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      results.push({ path: destination, status: 'conflict' })
    }
  }
  return results
}

async function reconcileCanonicalScope(scope: 'project' | 'global', projectPath: string): Promise<void> {
  const canonicalRoot = canonicalSkillsDir(scope, projectPath)
  let entries: string[]
  try { entries = await fs.readdir(canonicalRoot) } catch { return }
  const harnesses = await installedSkillHarnesses()
  const targets = new Set<string>()
  for (const harness of harnesses) {
    const locations = harness.getSkillLocations(scope, projectPath)
    if (locations.some((location) => location.canonical || path.resolve(location.path) === path.resolve(canonicalRoot))) continue
    const native = locations.find((location) => location.kind === 'native')
    if (native) targets.add(native.path)
  }
  await Promise.all(entries.map(async (entry) => {
    const skillDir = path.join(canonicalRoot, entry)
    try {
      if (!(await fs.stat(skillDir)).isDirectory()) return
      await fs.access(path.join(skillDir, 'SKILL.md'))
    } catch { return /* skip malformed entries */ }
    if (!await packageRegistration(skillDir)) await reconcileSkillLinks(skillDir, [...targets])
  }))
}

// The skills CLI records each install's source in a lock file: a v3 file
// beside the global store, a v1 `skills-lock.json` at the project root.
async function readSkillSources(scope: 'project' | 'global', projectPath: string): Promise<Map<string, string>> {
  const lockPath = scope === 'project'
    ? path.join(projectPath, 'skills-lock.json')
    : path.join(os.homedir(), '.agents', '.skill-lock.json')
  const sources = new Map<string, string>()
  try {
    const parsed = JSON.parse(await fs.readFile(lockPath, 'utf8')) as { skills?: Record<string, { source?: unknown }> }
    for (const [id, entry] of Object.entries(parsed.skills ?? {})) {
      if (typeof entry?.source === 'string' && entry.source.trim()) sources.set(id, entry.source.trim())
    }
  } catch { /* no lock file, or unreadable */ }
  return sources
}

function skillNamespace(id: string, name: string, sources: Map<string, string>): string {
  for (const candidate of [id, name]) {
    const colon = candidate.indexOf(':')
    if (colon > 0) return candidate.slice(0, colon)
  }
  return sources.get(id) ?? 'local'
}

async function listScope(
  scope: 'project' | 'global',
  projectPath: string,
): Promise<Skill[]> {
  await reconcileCanonicalScope(scope, projectPath)
  const canonicalRoot = canonicalSkillsDir(scope, projectPath)
  const physicalCanonicalRoot = await fs.realpath(canonicalRoot).catch(() => path.resolve(canonicalRoot))
  const byPhysicalPath = new Map<string, Skill>()
  const sources = await readSkillSources(scope, projectPath)
  for (const root of skillRoots(scope, projectPath)) {
    let entries: string[]
    try { entries = await fs.readdir(root.path) } catch { continue }
    for (const entry of entries) {
      const registeredDir = path.join(root.path, entry)
      try {
        if (!(await fs.stat(registeredDir)).isDirectory()) continue
        const physicalDir = await fs.realpath(registeredDir)
        const content = await fs.readFile(path.join(physicalDir, 'SKILL.md'), 'utf8')
        const { name, description, body, argumentHint, userInvocable } = parseSkillFrontmatter(content)
        const key = path.resolve(physicalDir)
        const existing = byPhysicalPath.get(key)
        if (existing) {
          if (!existing.locations.includes(registeredDir)) existing.locations.push(registeredDir)
          existing.harnessIds = [...new Set([...existing.harnessIds, ...root.harnessIds])].sort()
          continue
        }
        const registration = await packageRegistration(key)
        const providerPackage = registration?.provider
        try {
          const metadata = JSON.parse(await fs.readFile(path.join(key, '.agentkeeper-source.json'), 'utf8'))
          if (typeof metadata.source === 'string') sources.set(entry, metadata.source)
        } catch { /* existing or locally authored skill */ }
        byPhysicalPath.set(key, {
          ...(providerPackage ? { providerPackage } : {}),
          id: entry,
          scope,
          ...(scope === 'project' ? { projectPath } : {}),
          path: key,
          locations: [registeredDir],
          harnessIds: [...root.harnessIds].sort(),
          managed: isWithin(physicalCanonicalRoot, key),
          conflict: false,
          namespace: registration?.source ?? skillNamespace(entry, name || entry, sources),
          name: name || entry,
          description,
          ...(argumentHint ? { argumentHint } : {}),
          userInvocable,
          body,
        })
      } catch {
        // Skip malformed, missing, or broken skill entries.
      }
    }
  }
  const results = [...byPhysicalPath.values()]
  // Native variants from the same package share an owner. Standalone
  // copies or a second package with the same skill id still conflict.
  const owners = new Map<string, Set<string>>()
  for (const skill of results) {
    const group = owners.get(skill.id) ?? new Set<string>()
    group.add(skill.providerPackage ? 'package:' + skill.namespace : skill.path)
    owners.set(skill.id, group)
  }
  for (const skill of results) skill.conflict = owners.get(skill.id)!.size > 1
  return results.sort((a, b) => a.id.localeCompare(b.id) || a.path.localeCompare(b.path))
}

export async function listSkills(projectPath: string): Promise<Skill[]> {
  const [project, global] = await Promise.all([
    projectPath ? listScope('project', projectPath) : Promise.resolve([]),
    listScope('global', projectPath),
  ])
  return [...project, ...global]
}

export { previewSkills } from './skill-review'

async function ensureDirectory(directory: string) {
  try { await fs.mkdir(directory, { mode: 0o700 }) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error(t('errors.skills.linkedDirectory'))
}

export async function installSkill(
  projectPath: string,
  source: string,
  scope: 'project' | 'global',
  approvals: SkillApproval[] | undefined,
  packageInstall?: import('@shared/skill-packages').SkillPackageInstall,
): Promise<void> {
  if (scope === 'global' ? projectPath !== '' : scope !== 'project' || !path.isAbsolute(projectPath)) {
    throw new Error(t('errors.skills.invalidTarget'))
  }
  if (packageInstall) return installPackage(projectPath, source, scope, packageInstall)
  const { repository, selected } = consumeReview(projectPath, source, approvals ?? [])
  const root = canonicalSkillsDir(scope, projectPath)
  const parent = path.dirname(root)
  await ensureDirectory(parent)
  await ensureDirectory(root)
  const staging = await fs.mkdtemp(path.join(parent, '.skill-review-'))
  const published: string[] = []
  try {
    for (const skill of selected) {
      try {
        await fs.lstat(path.join(root, skill.id))
        throw new Error(t('errors.skills.aCanonicalSkillNamedAlreadyExists', { id: skill.id }))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      const dir = path.join(staging, skill.id)
      for (const file of skill.files) {
        const dest = path.join(dir, file.path)
        await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })
        await fs.writeFile(dest, file.content, { flag: 'wx', mode: 0o600 })
      }
      await fs.writeFile(path.join(dir, '.agentkeeper-source.json'),
        JSON.stringify({ source: repository, commit: skill.commit }), { flag: 'wx', mode: 0o600 })
    }
    for (const { id } of selected) {
      const destination = path.join(root, id)
      await fs.rename(path.join(staging, id), destination)
      published.push(destination)
    }
  } catch (error) {
    for (const dir of published) await fs.rm(dir, { recursive: true, force: true })
    throw error
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
  await reconcileCanonicalScope(scope, projectPath)
}

export async function removeSkill(projectPath: string, skill: Skill): Promise<void> {
  const result = await removeSkills(projectPath, [skill])
  if (result.failed[0]) throw new Error(result.failed[0].error)
}

/** Lists each owning scope once, so removing hundreds of skills doesn't rescan
 * every discovery root per skill. Failures are per-skill and never abort the rest. */
export async function removeSkills(projectPath: string, skills: Skill[]): Promise<RemoveSkillsResult> {
  const result: RemoveSkillsResult = { removed: [], failed: [] }
  const byOwner = new Map<string, Skill[]>()
  for (const skill of skills) {
    const owningProject = skill.scope === 'project' ? skill.projectPath ?? projectPath : projectPath
    if (skill.scope === 'project' && !owningProject) {
      result.failed.push({ path: skill.path, error: t('errors.skills.theSkillSOwningProjectIs') })
      continue
    }
    const group = byOwner.get(owningProject) ?? []
    group.push(skill)
    byOwner.set(owningProject, group)
  }
  for (const [owningProject, group] of byOwner) {
    let current: Skill[]
    try {
      current = await listSkills(owningProject)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      for (const skill of group) result.failed.push({ path: skill.path, error })
      continue
    }
    for (const skill of group) {
      try {
        const found = current.find((candidate) => candidate.scope === skill.scope && candidate.path === path.resolve(skill.path))
        if (!found) throw new Error(t('errors.skills.skillIsNoLongerInstalled'))
        if (found.providerPackage) throw new Error(t('skills.skillsView.packageOwned'))
        const allowedRoots = skillRoots(found.scope, owningProject).map((root) => root.path)
        const locations = [...found.locations].sort((a, b) => Number(a === found.path) - Number(b === found.path))
        if (!locations.every((location) => allowedRoots.some((root) => isWithin(root, location)))) {
          throw new Error(t('errors.skills.refusingToRemoveASkillOutside'))
        }
        for (const location of locations) await fs.rm(location, { recursive: true, force: true })
        result.removed.push(skill.path)
      } catch (err) {
        result.failed.push({ path: skill.path, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }
  return result
}

/** Move an existing harness-specific skill into the canonical store and leave
 * a compatibility link in its original location. A recoverable backup is kept
 * outside all harness discovery roots. */
export async function adoptSkill(
  projectPath: string,
  skill: Skill,
  backupBasePath: string,
): Promise<void> {
  const owningProject = skill.scope === 'project' ? skill.projectPath ?? projectPath : projectPath
  if (skill.scope === 'project' && !owningProject) throw new Error(t('errors.skills.theSkillSOwningProjectIs'))
  const current = await listSkills(owningProject)
  const found = current.find((candidate) => candidate.scope === skill.scope && candidate.path === path.resolve(skill.path))
  if (!found) throw new Error(t('errors.skills.skillIsNoLongerInstalled'))
  if (found.providerPackage) throw new Error(t('skills.skillsView.packageOwned'))
  if (found.managed) return
  if (found.conflict) throw new Error(t('errors.skills.resolveTheSameNameSkillConflict'))

  const roots = skillRoots(found.scope, owningProject).map((root) => root.path)
  let source: string | undefined
  for (const location of found.locations) {
    try {
      const stat = await fs.lstat(location)
      if (stat.isDirectory() && path.resolve(await fs.realpath(location)) === found.path) {
        source = location
        break
      }
    } catch { /* stale registration */ }
  }
  if (!source || !roots.some((root) => isWithin(root, source))) {
    throw new Error(t('errors.skills.thisSkillIsLinkedFromOutside'))
  }
  const canonicalRoot = canonicalSkillsDir(found.scope, owningProject)
  const destination = path.join(canonicalRoot, found.id)
  try {
    await fs.lstat(destination)
    throw new Error(t('errors.skills.aCanonicalSkillNamedAlreadyExists', { id: found.id }))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  const token = `${Date.now()}-${randomUUID()}`
  const staging = path.join(canonicalRoot, `.agentkeeper-${token}.tmp`)
  const backupRoot = path.join(backupBasePath, 'skill-backups', found.scope, token)
  const backup = path.join(backupRoot, found.id)
  await fs.mkdir(canonicalRoot, { recursive: true })
  try {
    await fs.cp(source, staging, { recursive: true, errorOnExist: true })
    await fs.rename(staging, destination)
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {})
    throw error
  }
  let sourceMoved = false
  try {
    await fs.mkdir(backupRoot, { recursive: true })
    await fs.rename(source, backup)
    sourceMoved = true
    const result = await reconcileSkillLinks(destination, [path.dirname(source)])
    if (result[0]?.status === 'conflict') throw new Error(t('errors.skills.couldNotLinkTheCanonicalSkill', { source }))
    await reconcileCanonicalScope(found.scope, owningProject)
  } catch (error) {
    if (sourceMoved) {
      await fs.rm(source, { recursive: true, force: true }).catch(() => {})
      await fs.rename(backup, source).catch(() => {})
    }
    await fs.rm(destination, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

const SKILL_GENERATION_SYSTEM = `You generate agent skill files. Output ONLY the skill markdown starting with \`---\`. No explanation, no code fences, no prose before or after.

Format:
---
name: <kebab-case-id>
description: <one-line description of what this skill does>
---

# Title

Instructions to the agent...`

function validateGeneratedSkill(raw: string): string {
  const text = stripAnsi(raw).trim()
  if (!text.startsWith('---')) {
    throw new Error(t('errors.skills.generationReturnedUnexpectedFormatTryRephrasing'))
  }
  return text
}

export async function generateSkillContent(prompt: string): Promise<string> {
  const userContent = `Create an agent skill that does the following: ${prompt}`
  const fullPrompt = `${SKILL_GENERATION_SYSTEM}\n\n${userContent}`
  try {
    const stdout = await getHarness().runPrompt(fullPrompt, { cwd: os.homedir() })
    return validateGeneratedSkill(stdout)
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: string }
    if (e.code === 'ENOENT') {
      throw new Error(t('errors.skills.cliNotFoundInPathMake'))
    }
    const raw = e.stderr?.trim() || e.stdout?.trim() || e.message || t('errors.roles.unknownError')
    throw new Error(t('errors.skills.skillGenerationFailed', { detail: stripAnsi(raw).trim() }))
  }
}

export async function saveSkill(
  projectPath: string,
  id: string,
  scope: 'project' | 'global',
  content: string,
): Promise<Skill> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error(t('errors.skills.skillIdMustUseLowercaseLetters'))
  }
  const dir = canonicalSkillsDir(scope, projectPath)
  const skillDir = path.join(dir, id)
  if (await packageRegistration(skillDir)) throw new Error(t('skills.skillsView.packageOwned'))
  const skillFile = path.join(skillDir, 'SKILL.md')
  await fs.mkdir(skillDir, { recursive: true })
  await fs.writeFile(skillFile, content.trimEnd() + '\n', 'utf8')
  await reconcileCanonicalScope(scope, projectPath)
  const { name, description, body, argumentHint, userInvocable } = parseSkillFrontmatter(content)
  return {
    id, scope, ...(scope === 'project' ? { projectPath } : {}), path: skillDir,
    locations: [skillDir], harnessIds: [], managed: true,
    conflict: false, namespace: skillNamespace(id, name || id, new Map()), name: name || id, description,
    ...(argumentHint ? { argumentHint } : {}), userInvocable, body,
  }
}
