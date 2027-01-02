import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { packageProviders, type PackageProvider, type ProviderPreview, type SkillPackagePreview } from '../shared/skill-packages'
import { getHarness } from './harness/index'
import { parseSkillFrontmatter } from './skill-frontmatter'
import { exists, receipt, remember, type Snapshot, type Write } from './skill-packages'
import { inspectSkillFiles } from './skill-review'
import { inspectSource } from './skill-package-source'
import { InternalError } from './translate'

const layouts = {
  codex: ['.agents', '.codex'],
  claude: ['.claude'],
  opencode: ['.opencode'],
  cursor: ['.cursor'],
  grok: ['.grok'],
}
const ids = Object.keys(packageProviders) as PackageProvider[]
const valid = (name: string) => /^[\w.-]+$/.test(name) && !/^\.+$/.test(name)

async function entries(dir: string) {
  try {
    if (!(await fs.lstat(dir)).isDirectory()) return []
    return await fs.readdir(dir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

async function metadata(file: string) {
  if (!await exists(file) || !(await fs.lstat(file)).isFile()) return
  return JSON.parse(await fs.readFile(file, 'utf8'))
}

async function skillDirs(root: string) {
  const skills: string[] = []
  for (const item of await entries(root)) {
    if (!item.isDirectory() || !valid(item.name)) continue
    const dir = path.join(root, item.name)
    if (await exists(path.join(dir, 'SKILL.md'))) skills.push(dir)
  }
  return skills
}

async function companions(root: string, kind: string, ext: RegExp) {
  const dir = path.join(root, kind)
  return (await entries(dir)).filter(e => e.isFile() && valid(e.name) && ext.test(e.name)).map(e => path.join(dir, e.name))
}

async function discover(root: string, id: PackageProvider) {
  const native = path.join(root, '.' + id)
  const top = await entries(root)
  const dirs = top.filter(e => e.isDirectory()).map(e => e.name)
  const skills: string[] = []
  for (const folder of layouts[id]) {
    if (dirs.includes(folder)) skills.push(...await skillDirs(path.join(root, folder, 'skills')))
  }
  const plugin = dirs.includes('.' + id + '-plugin') ? await metadata(path.join(root, '.' + id + '-plugin', 'plugin.json')) : undefined
  const declared = typeof plugin?.skills === 'string' ? [plugin.skills] : plugin?.skills
  if (!skills.length && Array.isArray(declared)) {
    for (const relative of declared) {
      if (typeof relative !== 'string') continue
      const segments = relative.replace(/^\.\//, '').replace(/\/$/, '').split('/')
      if (!segments.every(valid)) continue
      let dir = root
      for (const segment of segments) {
        dir = path.join(dir, segment)
        if (!await exists(dir) || !(await fs.lstat(dir)).isDirectory()) { dir = ''; break }
      }
      if (!dir) continue
      if (await exists(path.join(dir, 'SKILL.md'))) skills.push(dir)
      else skills.push(...await skillDirs(dir))
    }
  }
  const base = dirs.includes('.' + id) ? native : root
  const agents = await companions(base, 'agents', id === 'codex' ? /\.toml$/ : /\.md$/)
  const commands = await companions(base, 'commands', /\.(md|toml)$/)
  const hookName = id === 'claude' ? 'settings.json' : 'hooks.json'
  const direct = base === native && ['codex', 'claude', 'cursor'].includes(id) ? await metadata(path.join(native, hookName)) : undefined
  const hookFile = typeof plugin?.hooks === 'string' ? plugin.hooks.replace(/^\.\//, '') : 'hooks/hooks.json'
  const bundled = dirs.includes('hooks') && /^hooks\/[\w.-]+\.json$/.test(hookFile) &&
    (id === 'claude' || typeof plugin?.hooks === 'string') && !direct?.hooks
  const hooks = bundled ? (await metadata(path.join(root, hookFile)))?.hooks : direct?.hooks
  return { id, skills: [...new Set(skills)], plugin, agents, commands, hookName, hooks, bundled }
}

export async function previewPackage(projectPath: string, source: string, scope: 'project' | 'global'): Promise<SkillPackagePreview | null> {
  const cwd = scope === 'global' ? os.homedir() : projectPath
  if (!path.isAbsolute(cwd) || !['project','global'].includes(scope)) throw new InternalError('Invalid package scope')
  return inspectSource(source, cwd, async (root, resolved) => {
    const top = await entries(root)
    const generic = await skillDirs(path.join(root, 'skills'))
    if (!generic.length) generic.push(...(await skillDirs(root)).filter(dir => !path.basename(dir).startsWith('.')))
    if (top.some(e => e.name === 'SKILL.md' && e.isFile())) generic.splice(0, generic.length, root)
    const found = await Promise.all(ids.map(id => discover(root, id)))
    const native = found.filter(p => p.skills.length)
    const manifests = found.filter(p => p.plugin)
    const candidates = found.filter(p => {
      if (p.skills.length) return true
      if (!generic.length) return false
      if (manifests.length) return !!p.plugin
      return !!(p.hooks || p.agents.length || p.commands.length)
    })
    if (native.length < 2 && !candidates.some(p => p.plugin || p.agents.length || p.commands.length || p.hooks)) return null
    const pkg = await metadata(path.join(root, 'package.json'))
    const manifest = manifests[0]?.plugin ?? pkg
    const name = String(manifest?.name || resolved.split('/').filter(Boolean).pop()).replace(/\.git$/, '')
    const plan: SkillPackagePreview = {
      token: randomUUID(), source: resolved, name, version: String(manifest?.version ?? ''),
      commands: [], dependencies: Object.keys(pkg?.dependencies ?? {}), providers: [],
    }
    const snapshot: Snapshot = { projectPath, source, scope, plan, writes: new Map() }
    let size = 0
    let count = 0
    async function read(file: string) {
      const stat = await fs.lstat(file)
      size += stat.size
      if (!stat.isFile() || ++count > 5000 || size > 48 * 1024 * 1024) throw new InternalError('Unsupported package file or size')
      return { bytes: await fs.readFile(file), executable: !!(stat.mode & 0o111) }
    }
    for (const p of candidates) {
      const { id } = p
      const harness = getHarness(id === 'claude' ? 'claude-code' : id)
      const skillRoot = harness.getSkillLocations(scope, projectPath).find(location => location.kind === 'native')!.path
      const base = id === 'codex'
        ? (scope === 'global' && process.env.CODEX_HOME || path.join(cwd, '.codex'))
        : path.dirname(skillRoot)
      const provider: ProviderPreview = { id, skills: [], commands: [], agents: [], conflict: false, review: [], findings: [], blocked: false }
      const writes: Write[] = []
      snapshot.writes.set(id, writes)
      plan.providers.push(provider)
      async function location(target: string) {
        const present = await exists(target)
        if (present) provider.conflict = true
        return { path: target, exists: present }
      }
      for (const dir of p.skills.length ? p.skills : generic) {
        const text = (await read(path.join(dir, 'SKILL.md'))).bytes.toString()
        const fm = parseSkillFrontmatter(text)
        const slug = dir === root ? fm.name || name : path.basename(dir)
        if (!valid(slug)) throw new InternalError('Invalid skill directory')
        const dest = path.join(skillRoot, slug)
        const skill: ProviderPreview['skills'][number] = {
          ...await location(dest), name: fm.name || slug, description: fm.description,
          version: text.match(/^\s*version:\s*([\w.-]+)/m)?.[1] ?? plan.version, files: [],
        }
        provider.skills.push(skill)
        async function copy(folder: string) {
          for (const entry of await entries(folder)) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
            if (dir === root && folder === root && ['agents','commands','hooks','skills'].includes(entry.name)) continue
            const file = path.join(folder, entry.name)
            if (entry.isDirectory()) { await copy(file); continue }
            if (!entry.isFile()) continue
            const relative = path.relative(dir, file)
            const target = path.join(dest, relative)
            const data = await read(file)
            writes.push({ path: target, ...data })
            skill.files.push(await location(target))
            if (entry.name === 'command-metadata.json' && !plan.commands.length) {
              const commands = JSON.parse(data.bytes.toString()) as Record<string, { description: string }>
              plan.commands = Object.entries(commands).map(([key, cmd]) => ({ name: key, description: cmd.description }))
            }
            if (relative === path.join('scripts', 'VERSION')) {
              const version = data.bytes.toString().trim()
              if (/^\d+\.\d+\.\d+$/.test(version) && !plan.dependencies.includes('scripts/VERSION ' + version)) plan.dependencies.push('scripts/VERSION ' + version)
            }
          }
        }
        await copy(dir)
        writes.push({ path: path.join(dest, receipt), bytes: Buffer.from(JSON.stringify({ source: resolved, provider: id })) })
      }
      for (const file of [...p.agents, ...p.commands]) {
        const target = path.join(base, path.basename(path.dirname(file)), path.basename(file))
        const data = await read(file)
        writes.push({ path: target, ...data })
        const info = await location(target)
        if (p.commands.includes(file)) provider.commands.push(info)
        else {
          const raw = data.bytes.toString()
          provider.agents.push({ ...info, description: parseSkillFrontmatter(raw).description || raw.match(/^description = "(.*)"$/m)?.[1] || '' })
        }
      }
      if (p.hooks && Object.keys(p.hooks).length) {
        const target = path.join(base, p.hookName)
        const previous = await exists(target) ? (await read(target)).bytes : undefined
        const settings = previous ? JSON.parse(previous.toString()) : {}
        const merged = new Map<string, unknown[]>(Object.entries(settings.hooks ?? {}))
        const hookFiles = []
        if (p.bundled) {
          for (const file of await companions(root, 'hooks', /^(?!.*\.json$).+/)) {
            const dest = path.join(base, 'hooks', path.basename(file))
            hookFiles.push({ path: dest, exists: await exists(dest) })
            writes.push({ path: dest, hook: true, ...await read(file) })
          }
        }
        let content = JSON.stringify(p.hooks, null, 2)
        if (id === 'codex') content = content.replaceAll('.codex/skills/', '.agents/skills/')
        if (p.bundled) {
          const prefix = id === 'claude' ? '${CLAUDE_PLUGIN_ROOT}/hooks/' : './hooks/'
          const destination = id === 'claude' ? '${CLAUDE_PROJECT_DIR}/.claude/hooks/' : '.cursor/hooks/'
          const resolved = scope === 'global' ? base.replaceAll('\\', '/') + '/hooks/' : destination
          content = content.replaceAll(prefix, () => JSON.stringify(resolved).slice(1, -1))
        }
        const hooks = JSON.parse(content)
        for (const event of Object.keys(hooks)) {
          if (!Array.isArray(hooks[event])) throw new InternalError('Unsupported hook format')
          merged.set(event, [...(merged.get(event) ?? []), ...hooks[event]])
        }
        provider.hook = { path: target, exists: !!previous, events: Object.keys(hooks), content, files: hookFiles }
        writes.push({ path: target, hook: true, previous, bytes: Buffer.from(JSON.stringify({ ...(id === 'cursor' ? { version: 1 } : {}), ...settings, hooks: Object.fromEntries(merged) }, null, 2) + '\n') })
      }
      const executable = new Set<string>()
      for (const write of writes) {
        if (path.basename(write.path) === receipt) continue
        // Never return the user's existing settings to the review panel.
        const content = write.path === provider.hook?.path ? provider.hook.content
          : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(write.bytes)
        const file = write.path.replaceAll('\\', '/')
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(file + content)) {
          throw new InternalError('Unsupported package content')
        }
        if (write.executable || write.hook || file.includes('/scripts/')) executable.add(file)
        provider.review.push({ path: file, content })
      }
      provider.findings = inspectSkillFiles(provider.review, executable)
      provider.blocked = provider.findings.some(f => f.reason === 'injection' || f.reason === 'automatic')
    }
    remember(snapshot)
    return plan
  })
}
