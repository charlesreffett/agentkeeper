import { z } from 'zod'
import {
  canonicalRecipes,
  ENVIRONMENT_ISSUE_KEYS,
  environmentRecipeSchema,
  type EnvironmentRecipeInput,
  type ResolvedEnvironmentRecipe,
} from './environments'

export const PROJECT_CONFIG_DIR = '.agentkeeper'
export const PROJECT_CONFIG_FILE = '.agentkeeper/project.json'
export const PROJECT_LOCAL_CONFIG_FILE = '.agentkeeper/project.local.json'
export const PROJECT_CONFIG_SCHEMA_URL = 'https://raw.githubusercontent.com/charlesreffett/agentkeeper/main/docs/schema/project.json'

export const RESERVED_ACTION_IDS = ['setup', 'dev', 'check', 'cleanup'] as const
export type ReservedActionId = (typeof RESERVED_ACTION_IDS)[number]

export const ACTION_LIFECYCLE_EVENTS = ['worktree.created', 'worktree.removing'] as const
export type ActionLifecycleEvent = (typeof ACTION_LIFECYCLE_EVENTS)[number]

export const ACTION_PLATFORMS = ['windows', 'macos', 'linux'] as const
export type ActionPlatform = (typeof ACTION_PLATFORMS)[number]

export type ActionKind = 'task' | 'server'

export const ACTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

// Pure string check so the renderer can validate without `node:path`. The
// runner repeats the check against the real filesystem to catch symlinks.
export function isContainedRelativePath(value: string): boolean {
  if (!value.trim()) return false
  if (/^[\\/]/.test(value) || /^[A-Za-z]:/.test(value) || value.includes('\0')) return false
  let depth = 0
  for (const part of value.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      depth -= 1
      if (depth < 0) return false
    } else {
      depth += 1
    }
  }
  return true
}

// Messages are catalog keys; the renderer translates them (see ProjectConfigIssue.key).
const PATH_ESCAPES = 'projectActions.validation.pathEscapes' // i18n-ignore: catalog key
const ENV_NAME = 'projectActions.validation.envName' // i18n-ignore: catalog key
const ACTION_ID = 'projectActions.validation.actionId' // i18n-ignore: catalog key
const INVALID_JSON = 'projectActions.validation.invalidJson' // i18n-ignore: catalog key
const ISSUE_KEYS = new Set([PATH_ESCAPES, ENV_NAME, ACTION_ID, ...ENVIRONMENT_ISSUE_KEYS])

const containedPath = () => z.string().refine(isContainedRelativePath, { message: PATH_ESCAPES })

export const projectActionSchema = z.strictObject({
  label: z.string().min(1).max(80).optional(),
  run: z.string().min(1),
  windows: z.string().min(1).optional(),
  macos: z.string().min(1).optional(),
  linux: z.string().min(1).optional(),
  cwd: containedPath().optional(),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, ENV_NAME), z.string()).optional(),
  kind: z.enum(['task', 'server']).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  on: z.array(z.enum(ACTION_LIFECYCLE_EVENTS)).optional(),
  copy: z.array(containedPath()).optional(),
  timeoutSec: z.number().positive().max(24 * 60 * 60).optional(),
})
export type ProjectActionInput = z.infer<typeof projectActionSchema>

const actionsSchema = z.record(
  z.string().regex(ACTION_ID_PATTERN, ACTION_ID),
  projectActionSchema,
)

const environmentsSchema = z.record(
  z.string().regex(ACTION_ID_PATTERN, ACTION_ID),
  environmentRecipeSchema,
)

export const projectConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  actions: actionsSchema,
  environments: environmentsSchema.optional(),
})

// The local override may override a single action, so `actions` is optional.
export const projectLocalConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  actions: actionsSchema.optional(),
  environments: environmentsSchema.optional(),
})

export interface ProjectConfigIssue {
  file: 'project' | 'local'
  /** Dotted JSON path, e.g. `actions.dev.cwd`. Empty for file-level errors. */
  path: string
  /** English detail from the validator; shown when `key` is absent. */
  message: string
  /** Catalog key for issues AgentKeeper words itself. */
  key?: string
}

export type ProjectConfigParse =
  | { ok: true; actions: Record<string, ProjectActionInput>; environments: Record<string, EnvironmentRecipeInput> }
  | { ok: false; issues: ProjectConfigIssue[] }

export function parseProjectConfigText(text: string, file: 'project' | 'local'): ProjectConfigParse {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, issues: [{ file, path: '', key: INVALID_JSON, message: err instanceof Error ? err.message : String(err) }] }
  }
  const result = (file === 'project' ? projectConfigSchema : projectLocalConfigSchema).safeParse(raw)
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => ({
        file,
        path: issue.path.map(String).join('.'),
        message: issue.message,
        ...(ISSUE_KEYS.has(issue.message) ? { key: issue.message } : {}),
      })),
    }
  }
  return { ok: true, actions: result.data.actions ?? {}, environments: result.data.environments ?? {} }
}

export interface ResolvedProjectAction {
  id: string
  /** Null means the UI shows its own name for reserved ids, else the id. */
  label: string | null
  /** The command exactly as it will run on this OS. */
  command: string
  /** Set when a per-OS field replaced `run`. */
  platformOverride: ActionPlatform | null
  cwd: string | null
  env: Record<string, string>
  kind: ActionKind
  port: number | null
  on: ActionLifecycleEvent[]
  copy: string[]
  timeoutSec: number | null
  /** `local` when project.local.json defined this action. */
  source: 'project' | 'local'
  reserved: boolean
}

export function platformFor(nodePlatform: string): ActionPlatform {
  if (nodePlatform === 'win32') return 'windows'
  if (nodePlatform === 'darwin') return 'macos'
  return 'linux'
}

export function isReservedActionId(id: string): id is ReservedActionId {
  return (RESERVED_ACTION_IDS as readonly string[]).includes(id)
}

export function resolveAction(
  id: string,
  input: ProjectActionInput,
  source: 'project' | 'local',
  platform: ActionPlatform,
): ResolvedProjectAction {
  const override = input[platform]
  return {
    id,
    label: input.label ?? null,
    command: override ?? input.run,
    platformOverride: override ? platform : null,
    cwd: input.cwd ?? null,
    env: { ...(input.env ?? {}) },
    kind: input.kind ?? (id === 'dev' ? 'server' : 'task'),
    port: input.port ?? null,
    on: [...new Set(input.on ?? [])],
    copy: [...(input.copy ?? [])],
    timeoutSec: input.timeoutSec ?? null,
    source,
    reserved: isReservedActionId(id),
  }
}

// Reserved ids first in their canonical order, then the rest alphabetically,
// so the hash and the UI don't depend on JSON key order.
export function sortActions(actions: ResolvedProjectAction[]): ResolvedProjectAction[] {
  const rank = (id: string) => {
    const index = (RESERVED_ACTION_IDS as readonly string[]).indexOf(id)
    return index < 0 ? RESERVED_ACTION_IDS.length : index
  }
  return [...actions].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))
}

export function mergeProjectActions(
  project: Record<string, ProjectActionInput>,
  local: Record<string, ProjectActionInput>,
  platform: ActionPlatform,
): ResolvedProjectAction[] {
  const merged = new Map<string, ResolvedProjectAction>()
  for (const [id, input] of Object.entries(project)) merged.set(id, resolveAction(id, input, 'project', platform))
  for (const [id, input] of Object.entries(local)) merged.set(id, resolveAction(id, input, 'local', platform))
  return sortActions([...merged.values()])
}

/** Every field that changes what runs, in a fixed order, for trust hashing. */
export function canonicalConfigJson(actions: ResolvedProjectAction[], environments: ResolvedEnvironmentRecipe[] = []): string {
  const canonicalActions = sortActions(actions).map((a) => ({
    id: a.id,
    command: a.command,
    cwd: a.cwd,
    env: Object.fromEntries(Object.entries(a.env).sort(([x], [y]) => x.localeCompare(y))),
    kind: a.kind,
    port: a.port,
    on: [...a.on].sort(),
    copy: a.copy,
    timeoutSec: a.timeoutSec,
    source: a.source,
  }))
  // Configs without environments keep the hash they were trusted under.
  return JSON.stringify(environments.length ? { actions: canonicalActions, environments: canonicalRecipes(environments) } : canonicalActions)
}

// Server output comes from a PTY; history and agents want plain text.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '').replace(/\r(?!\n)/g, '\n')
}
