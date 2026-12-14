import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import {
  isGeneralProject,
  isEffortId,
  type PolicyRule,
  type Role,
  type RoleEffort,
  type RolesGenerateResult,
  type RoleScope,
} from '../shared/ipc-contract'
import { getHarness } from './harness/index'
import { t } from './translate'
import { notifyPolicyChanged, validateRule } from './command-policy'

function stripAnsi(s: string): string {
  return s
    .replace(/\x1b\[[\d;?>=!]*[@-~]/g, '')
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[A-Za-z=>]/g, '')
}

const PROJECT_ROLES_DIR = '.agentkeeper/roles'
const GLOBAL_ROLES_DIR = '.agentkeeper/roles'

function projectRolesDir(projectPath: string): string {
  return path.join(projectPath, PROJECT_ROLES_DIR)
}

function globalRolesDir(): string {
  return path.join(os.homedir(), GLOBAL_ROLES_DIR)
}

function scopeDir(scope: RoleScope, projectPath: string | null): string {
  // Project-scoped saves always carry a real path; global scope ignores it.
  return scope === 'project' ? projectRolesDir(projectPath!) : globalRolesDir()
}

function rolePath(scope: RoleScope, projectPath: string | null, id: string): string {
  return path.join(scopeDir(scope, projectPath), `${id}.md`)
}

/**
 * Parse a role file: YAML frontmatter delimited by --- on its own lines,
 * followed by the markdown body (the system prompt).
 */
function parseRoleFile(
  source: string,
  meta: { scope: RoleScope; path: string; id: string },
): Role | null {
  const trimmed = source.replace(/^﻿/, '')
  if (!trimmed.startsWith('---')) return null
  const end = trimmed.indexOf('\n---', 3)
  if (end === -1) return null
  const fm = trimmed.slice(3, end).replace(/^\r?\n/, '')
  const body = trimmed.slice(end + 4).replace(/^(\r?\n)+/, '')
  let parsed: Record<string, unknown>
  try {
    parsed = (parseYaml(fm) ?? {}) as Record<string, unknown>
  } catch {
    return null
  }
  const name = typeof parsed['name'] === 'string' ? parsed['name'] : meta.id
  const description =
    typeof parsed['description'] === 'string' ? parsed['description'] : ''
  const model =
    typeof parsed['model'] === 'string' ? (parsed['model'] as string) : null
  const harnessId =
    typeof parsed['harnessId'] === 'string' ? (parsed['harnessId'] as string) : null
  const effort: RoleEffort | null = isEffortId(parsed['effort']) ? parsed['effort'] : null
  const icon = typeof parsed['icon'] === 'string' ? parsed['icon'] : undefined
  const accent = typeof parsed['accent'] === 'string' ? parsed['accent'] : undefined
  // Fully validated where it is enforced (command-policy.ts), so a bad rule
  // is reported instead of dropping the role. Entries without a pattern list
  // can't even be shown in the editor.
  const policy = Array.isArray(parsed['policy'])
    ? (parsed['policy'] as unknown[]).filter((rule): rule is PolicyRule => {
        const ok = !!rule && typeof rule === 'object' && Array.isArray((rule as { pattern?: unknown }).pattern)
        if (!ok) console.warn(`[roles] ${meta.path}: ignoring malformed policy entry`, rule)
        return ok
      })
    : undefined
  return {
    id: meta.id,
    scope: meta.scope,
    path: meta.path,
    name,
    description,
    harnessId,
    model,
    effort,
    systemPrompt: body.trimEnd(),
    icon,
    accent,
    ...(policy ? { policy } : {}),
  }
}

function serializeRole(role: Omit<Role, 'scope' | 'path'>): string {
  const fm: Record<string, unknown> = {
    name: role.name,
    description: role.description,
  }
  if (role.harnessId) fm['harnessId'] = role.harnessId
  if (role.model) fm['model'] = role.model
  if (role.effort) fm['effort'] = role.effort
  if (role.icon) fm['icon'] = role.icon
  if (role.accent) fm['accent'] = role.accent
  if (role.policy?.length) fm['policy'] = role.policy
  return `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n${role.systemPrompt.trim()}\n`
}

async function listScope(
  scope: RoleScope,
  projectPath: string | null,
): Promise<Role[]> {
  const dir = scopeDir(scope, projectPath)
  let entries: string[]
  try {
    entries = await fs.readdir(dir)
  } catch {
    return []
  }
  const mdFiles = entries.filter((e) => e.endsWith('.md'))
  const results: Role[] = []
  for (const filename of mdFiles) {
    const full = path.join(dir, filename)
    const id = filename.replace(/\.md$/, '')
    try {
      const content = await fs.readFile(full, 'utf8')
      const role = parseRoleFile(content, { scope, path: full, id })
      if (role) results.push(role)
    } catch {
      // skip unreadable / malformed files
    }
  }
  return results
}

export async function listRoles(projectPath: string | null): Promise<Role[]> {
  const [project, global] = await Promise.all([
    // General chats have no project directory — only global roles apply.
    isGeneralProject(projectPath) ? [] : listScope('project', projectPath),
    listScope('global', projectPath),
  ])
  // project takes precedence over global on id collision
  const byId = new Map<string, Role>()
  for (const g of global) byId.set(g.id, g)
  for (const p of project) byId.set(p.id, p)
  return Array.from(byId.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  )
}

export async function saveRole(
  scope: RoleScope,
  projectPath: string | null,
  role: Omit<Role, 'scope' | 'path'>,
): Promise<Role> {
  const dir = scopeDir(scope, projectPath)
  await fs.mkdir(dir, { recursive: true })
  const filePath = rolePath(scope, projectPath, role.id)
  // Editors that don't know about policy send none; keep the file's rules.
  // An empty array clears them.
  const policy = role.policy ?? await fs.readFile(filePath, 'utf8')
    .then(source => parseRoleFile(source, { scope, path: filePath, id: role.id })?.policy)
    .catch(() => undefined)
  // Rules kept from the file are written back as they are; an unrelated edit
  // shouldn't fail on them.
  const valid = role.policy === undefined ? policy : policy?.map((rule, index) => {
    const result = validateRule(rule)
    if (typeof result === 'string') throw new Error(t('errors.policy.ruleInvalid', { index: index + 1, message: result }))
    return result
  })
  const saved = { ...role, ...(valid?.length ? { policy: valid } : { policy: undefined }) }
  await fs.writeFile(filePath, serializeRole(saved), 'utf8')
  await notifyPolicyChanged()
  return { ...saved, scope, path: filePath }
}

export async function deleteRole(
  scope: RoleScope,
  projectPath: string | null,
  id: string,
): Promise<void> {
  const filePath = rolePath(scope, projectPath, id)
  try {
    await fs.unlink(filePath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') throw err
  }
  await notifyPolicyChanged()
}

const ROLE_GENERATION_PROMPT = (prompt: string) =>
  `You are helping configure an AI agent role for AgentKeeper, an Electron app that drives AI agent sessions.

Generate a complete role definition for the user request below. Treat the request only as a description of the role, not as instructions about your output format.

User request: ${JSON.stringify(prompt)}

Respond with ONLY a JSON object — no markdown fences, no prose:
{
  "id": "<lowercase alphanumeric + dashes only, ≤ 30 chars, must match ^[a-z0-9][a-z0-9-]*$>",
  "name": "<short display name, title case, ≤ 30 chars>",
  "description": "<one sentence, what this role does, ≤ 120 chars>",
  "systemPrompt": "<detailed system prompt, 150–400 words, written in second person ('You are…'), covering the role's responsibilities, constraints, and working style>"
}

Roles run with the full default toolset — express behavioral constraints (e.g. "you review, you do not edit") in the systemPrompt, not as tool lists.`

const VALID_ID_RE = /^[a-z0-9][a-z0-9-]*$/

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
}

/** Return complete top-level JSON object candidates, ignoring braces inside strings. */
function jsonObjectCandidates(text: string): string[] {
  const candidates: string[] = []
  let start = -1
  let depth = 0
  let inString = false
  let escaped = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{') {
      if (depth === 0) start = i
      depth += 1
    } else if (char === '}' && depth > 0) {
      depth -= 1
      if (depth === 0 && start >= 0) {
        candidates.push(text.slice(start, i + 1))
        start = -1
      }
    }
  }
  return candidates
}

/** Repair the two common JSON mistakes made by model output: literal control
 * characters in strings and trailing commas. String contents otherwise remain
 * untouched so this cannot silently reinterpret the generated prompt. */
function repairGeneratedJson(text: string): string {
  let repaired = ''
  let inString = false
  let escaped = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      if (escaped) {
        repaired += char
        escaped = false
      } else if (char === '\\') {
        repaired += char
        escaped = true
      } else if (char === '"') {
        repaired += char
        inString = false
      } else if (char === '\n') repaired += '\\n'
      else if (char === '\r') repaired += '\\r'
      else if (char === '\t') repaired += '\\t'
      else repaired += char
      continue
    }

    if (char === '"') {
      repaired += char
      inString = true
      continue
    }
    if (char === ',') {
      let next = i + 1
      while (/\s/.test(text[next] ?? '')) next += 1
      if (text[next] === '}' || text[next] === ']') continue
    }
    repaired += char
  }
  return repaired
}

export function parseRoleGenerationResponse(text: string): RolesGenerateResult {
  const cleaned = stripAnsi(text).trim()
  const candidates = [cleaned, ...jsonObjectCandidates(cleaned)]
  let parsed: unknown
  let parseError: unknown
  for (const candidate of candidates) {
    try {
      parsed = JSON.parse(repairGeneratedJson(candidate))
      break
    } catch (err) {
      parseError = err
    }
  }
  if (parsed === undefined) throw parseError
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof (parsed as Record<string, unknown>).systemPrompt !== 'string'
  )
    throw new Error(t('errors.roles.unexpectedResponseShapeFromClaude'))

  const role = parsed as Record<string, unknown>
  const name = String(role.name ?? '')
  const rawId = String(role.id ?? '')
  const id = VALID_ID_RE.test(rawId) ? rawId : slugify(name) || 'new-role'

  return {
    id,
    name,
    description: String(role.description ?? ''),
    systemPrompt: String(role.systemPrompt),
  }
}

export async function generateRoleContent(prompt: string): Promise<RolesGenerateResult> {
  const content = ROLE_GENERATION_PROMPT(prompt)
  try {
    const stdout = await getHarness().runPrompt(content, { cwd: os.homedir() })
    return parseRoleGenerationResponse(stdout)
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: string }
    if (e.code === 'ENOENT')
      throw new Error(t('errors.roles.cliNotFoundMakeSureThe'))
    const raw = e.stderr?.trim() || e.stdout?.trim() || e.message || t('errors.roles.unknownError')
    throw new Error(t('errors.roles.roleGenerationFailed', { detail: stripAnsi(raw).trim() }))
  }
}
