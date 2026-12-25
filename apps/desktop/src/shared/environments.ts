import { z } from 'zod'
import type { ActionPlatform } from './project-config'

export const ENVIRONMENT_ID = /^ak-[0-9a-f]{12}$/

/** Commands a recipe can declare. `list` finds resources AgentKeeper has no record of. */
export const ENVIRONMENT_COMMANDS = ['create', 'status', 'suspend', 'resume', 'destroy', 'list'] as const
export type EnvironmentCommand = (typeof ENVIRONMENT_COMMANDS)[number]

const SUSPEND_PAIR = 'projectActions.validation.suspendPair' // i18n-ignore: catalog key
const ENV_NAME = 'projectActions.validation.envName' // i18n-ignore: catalog key
const RESERVED_ENV = 'projectActions.validation.reservedEnv' // i18n-ignore: catalog key
export const ENVIRONMENT_ISSUE_KEYS = [SUSPEND_PAIR, RESERVED_ENV]

const commandSchema = z.union([
  z.string().min(1),
  z.strictObject({
    run: z.string().min(1),
    windows: z.string().min(1).optional(),
    macos: z.string().min(1).optional(),
    linux: z.string().min(1).optional(),
    timeoutSec: z.number().positive().max(24 * 60 * 60).optional(),
  }),
])

export const environmentRecipeSchema = z.strictObject({
  label: z.string().min(1).max(80).optional(),
  create: commandSchema,
  status: commandSchema,
  suspend: commandSchema.optional(),
  resume: commandSchema.optional(),
  destroy: commandSchema,
  list: commandSchema.optional(),
  env: z.record(
    z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, ENV_NAME).refine((name) => !name.startsWith('AGENTKEEPER_'), { message: RESERVED_ENV }),
    z.string(),
  ).optional(),
  idleSuspendMinutes: z.number().int().min(5).max(7 * 24 * 60).optional(),
}).refine((recipe) => Boolean(recipe.suspend) === Boolean(recipe.resume), { message: SUSPEND_PAIR })
export type EnvironmentRecipeInput = z.infer<typeof environmentRecipeSchema>

export interface ResolvedEnvironmentCommand {
  /** The command exactly as it will run on this OS. */
  command: string
  timeoutSec: number
}

export interface ResolvedEnvironmentRecipe {
  id: string
  label: string | null
  commands: Partial<Record<EnvironmentCommand, ResolvedEnvironmentCommand>>
  env: Record<string, string>
  /** Null: never suspended automatically. */
  idleSuspendMinutes: number | null
  source: 'project' | 'local'
}

const DEFAULT_TIMEOUT_SEC: Record<EnvironmentCommand, number> = {
  create: 15 * 60,
  status: 60,
  suspend: 5 * 60,
  resume: 5 * 60,
  destroy: 10 * 60,
  list: 60,
}

export function resolveRecipe(id: string, input: EnvironmentRecipeInput, source: 'project' | 'local', platform: ActionPlatform): ResolvedEnvironmentRecipe {
  const commands: ResolvedEnvironmentRecipe['commands'] = {}
  for (const name of ENVIRONMENT_COMMANDS) {
    const value = input[name]
    if (!value) continue
    const full = typeof value === 'string' ? { run: value } : value
    commands[name] = { command: full[platform] ?? full.run, timeoutSec: full.timeoutSec ?? DEFAULT_TIMEOUT_SEC[name] }
  }
  return { id, label: input.label ?? null, commands, env: { ...input.env }, idleSuspendMinutes: input.idleSuspendMinutes ?? null, source }
}

export function mergeRecipes(
  project: Record<string, EnvironmentRecipeInput>,
  local: Record<string, EnvironmentRecipeInput>,
  platform: ActionPlatform,
): ResolvedEnvironmentRecipe[] {
  const merged = new Map<string, ResolvedEnvironmentRecipe>()
  for (const [id, input] of Object.entries(project)) merged.set(id, resolveRecipe(id, input, 'project', platform))
  for (const [id, input] of Object.entries(local)) merged.set(id, resolveRecipe(id, input, 'local', platform))
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** Every field that changes what runs, in a fixed order, for trust hashing. */
export function canonicalRecipes(recipes: ResolvedEnvironmentRecipe[]): unknown[] {
  return recipes.map((recipe) => ({
    id: recipe.id,
    commands: ENVIRONMENT_COMMANDS.map((name) => recipe.commands[name] ? [name, recipe.commands[name].command, recipe.commands[name].timeoutSec] : [name]),
    env: Object.entries(recipe.env).sort(([a], [b]) => a.localeCompare(b)),
    idleSuspendMinutes: recipe.idleSuspendMinutes,
    source: recipe.source,
  }))
}

// ─── What recipe commands report ─────────────────────────────────────────────

const HOST_KEY_TYPES = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa']

/** Drops the comment of a public host key line and checks that the blob is the type it claims. */
export function normalizeHostKey(value: string): string | null {
  if (/[\r\n\0]/.test(value.trim())) return null
  const [type, blob] = value.trim().split(/[ \t]+/)
  if (!type || !blob || !HOST_KEY_TYPES.includes(type) || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob) || blob.length % 4) return null
  let bytes: string
  try { bytes = atob(blob) } catch { return null }
  const length = [0, 1, 2, 3].reduce((sum, index) => sum * 256 + bytes.charCodeAt(index), 0)
  if (length !== type.length || bytes.slice(4, 4 + length) !== type || bytes.length <= 4 + length + 4) return null
  return `${type} ${blob}`
}

// These values become ssh arguments, so nothing here may look like an option
// or carry shell or ssh_config syntax.
const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?|(?=[^:]*:[^:]*:)[0-9A-Fa-f:]{2,39})$/
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/
const PROFILE = /^[a-z0-9][a-z0-9_-]{0,31}$/
const REMOTE_COMMAND = /^[A-Za-z0-9._/~][A-Za-z0-9._/~-]{0,511}$/
const REMOTE_PATH = /^\/[A-Za-z0-9._/-]{1,511}$/

export const environmentSshSchema = z.strictObject({
  host: z.string().regex(HOST),
  user: z.string().regex(USER),
  port: z.number().int().min(1).max(65535).default(22),
  hostKey: z.string().max(4096).transform((value, context) => {
    const key = normalizeHostKey(value)
    if (key) return key
    context.addIssue({ code: 'custom', message: 'must be one public host key: "<type> <base64>"' }) // i18n-ignore: recipe author detail
    return z.NEVER
  }),
  /** agentkeeperd profile to use there. */
  profile: z.string().regex(PROFILE).optional(),
  /** Path of agentkeeperd there; AgentKeeper installs its own copy when it does not answer. */
  command: z.string().regex(REMOTE_COMMAND).optional(),
  /** `agentkeeper`: log in with the key passed to `create`. `user`: with the user's own ssh keys and agent. */
  identity: z.enum(['agentkeeper', 'user']).default('agentkeeper'),
})
export type EnvironmentSsh = z.infer<typeof environmentSshSchema>

export const createOutputSchema = z.strictObject({
  ssh: environmentSshSchema,
  /** The provider's own id, handed back to later commands as AGENTKEEPER_ENV_RESOURCE. */
  resource: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,255}$/).optional(),
  /** Folders outside the home folder to search for unsaved work before destroying. */
  workspaces: z.array(z.string().regex(REMOTE_PATH)).max(20).optional(),
})
export type EnvironmentCreateOutput = z.infer<typeof createOutputSchema>

export const PROVIDER_STATES = ['pending', 'running', 'suspended', 'destroyed'] as const
export type EnvironmentProviderState = (typeof PROVIDER_STATES)[number]

/** `ssh` is for providers whose address changes; the host key may not. */
export const statusOutputSchema = z.strictObject({ state: z.enum(PROVIDER_STATES), ssh: environmentSshSchema.optional() })
export const resumeOutputSchema = z.strictObject({ ssh: environmentSshSchema.optional() })
export const listOutputSchema = z.strictObject({
  environments: z.array(z.strictObject({ id: z.string().regex(ENVIRONMENT_ID), state: z.enum(PROVIDER_STATES).optional() })).max(1000),
})

// ─── What clients see ────────────────────────────────────────────────────────

/**
 * `failed` means something may still exist and needs attention. `destroyed`
 * is only ever set after the recipe's status command said so.
 */
export type EnvironmentState = 'creating' | 'ready' | 'suspended' | 'failed' | 'destroyed'
export type EnvironmentOperation = 'create' | 'check' | 'suspend' | 'resume' | 'destroy'

export interface EnvironmentInfo {
  id: string
  name: string
  projectPath: string
  recipeId: string
  state: EnvironmentState
  operation: EnvironmentOperation | null
  createdAt: number
  updatedAt: number
  destination: { host: string; user: string; port: number; hostKey: string; profile: string | null } | null
  runtimeVersion: string | null
  /** The provider's last answer; null until a status command succeeded. */
  lastCheck: { state: EnvironmentProviderState; at: number } | null
  error: string | null
  outputTail: string
  canSuspend: boolean
  idleSuspendMinutes: number | null
  /** Found at the provider without a local record. */
  orphan: boolean
}

export interface EnvironmentRepository {
  path: string
  uncommitted: number
  unpushed: number
  stashes: number
  /** Git could not read it, so its state is unknown. */
  unreadable?: true
}

export interface EnvironmentDestroyPreview {
  id: string
  name: string
  /** Null when the environment was searched; otherwise why it could not be. */
  notInspected: 'suspended' | 'unreachable' | 'no-connection' | null
  /** Repositories with work that exists nowhere else. */
  repositories: EnvironmentRepository[]
  /** The search stopped early, so there may be more. */
  incomplete: boolean
  activeSessions: number | null
  /** Passed back to destroy; findings that changed since need a new confirmation. */
  confirmation: string
}

export type EnvironmentDestroyResult =
  | { status: 'changed'; preview: EnvironmentDestroyPreview }
  | { status: 'done'; environment: EnvironmentInfo }

export interface CreateEnvironmentInput {
  projectPath: string
  recipeId: string
  name?: string
}

/** What a client needs to open an ordinary SSH runtime connection to an environment. */
export interface EnvironmentConnectionTarget {
  id: string
  name: string
  ssh: EnvironmentSsh
  remoteCommand: string
}
