import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ACCESS_LEVELS, isGeneralProject, type AccessLevel } from '../shared/ipc-contract'
import { canonicalPath } from './canonical-path'
import { RemoteError } from './remote/errors'

// Every limited caller runs inside this context, so work it starts stays
// limited however deep it goes. Code without a context is the owner's own.
const ceilings = new AsyncLocalStorage<AccessLevel>()

export function withAccessCeiling<T>(level: AccessLevel, run: () => T): T {
  const outer = ceilings.getStore()
  return ceilings.run(outer ? lowerAccess(outer, level) : level, run)
}

/** The most access the current caller may use, or null for the owner. */
export function accessCeiling(): AccessLevel | null {
  const level = ceilings.getStore()
  return level && level !== 'full' ? level : null
}

export function accessAllows(max: AccessLevel, wanted: AccessLevel): boolean {
  return ACCESS_LEVELS.indexOf(wanted) <= ACCESS_LEVELS.indexOf(max)
}

export function lowerAccess(a: AccessLevel, b: AccessLevel): AccessLevel {
  return accessAllows(a, b) ? b : a
}

const CLAUDE: Record<string, AccessLevel> = {
  plan: 'read', manual: 'ask', default: 'ask', dontAsk: 'ask', acceptEdits: 'edit',
}
const CODEX: Record<string, AccessLevel> = { 'read-only': 'read', 'workspace-write': 'edit' }

/** What a harness mode lets an agent do. Anything not known to be limited is full access. */
export function modeAccess(harnessId: string, mode: string | null | undefined): AccessLevel {
  if (!mode) return 'full'
  switch (harnessId) {
    case 'claude-code': return Object.hasOwn(CLAUDE, mode) ? CLAUDE[mode]! : 'full'
    case 'codex': return Object.hasOwn(CODEX, mode) ? CODEX[mode]! : 'full'
    case 'stub': return mode === 'ask' ? 'ask' : 'full'
    default: return 'full'
  }
}

let runtimeData: string | null = null

export function setRuntimeDataFolder(folder: string): void {
  runtimeData = folder
}

function contains(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/** A workspace whose files decide what this account or the runtime does next. */
export function isBroadWorkspace(workspace: string | null | undefined): boolean {
  if (!workspace || isGeneralProject(workspace)) return true
  const root = canonicalPath(workspace)
  const home = canonicalPath(os.homedir())
  if (contains(root, home)) return true
  const sensitive = [runtimeData, ...['.agentkeeper', '.claude', '.codex', '.ssh', '.config'].map((name) => path.join(home, name))]
  return sensitive.some((folder) => {
    if (!folder) return false
    const real = canonicalPath(folder)
    return contains(root, real) || contains(real, root)
  })
}

export function sessionAccessLevel(harnessId: string, mode: string | null | undefined, workspace: string | null | undefined): AccessLevel {
  const level = modeAccess(harnessId, mode)
  return level === 'edit' && isBroadWorkspace(workspace) ? 'full' : level
}

export function assertAccess(wanted: AccessLevel): void {
  const ceiling = accessCeiling()
  if (ceiling && !accessAllows(ceiling, wanted)) {
    throw new RemoteError(403, `This device may use sessions up to "${ceiling}" access. This one needs "${wanted}".`) // i18n-ignore: wire protocol
  }
}

// Files that run or configure tools later, where an approved edit would act
// as more than an edit.
const PROTECTED_PARTS = new Set([
  '.git', '.claude', '.codex', '.agents', '.agentkeeper', '.cursor', '.opencode', '.grok', '.github',
  '.husky', '.vscode', '.idea', '.devcontainer', '.ssh', 'node_modules',
])
const PROTECTED_FILES = new Set([
  '.mcp.json', '.envrc', '.gitmodules', '.gitconfig', '.npmrc', 'opencode.json', 'opencode.jsonc',
  '.bashrc', '.zshrc', '.profile', '.bash_profile', '.zprofile', '.zshenv',
])

export function isApprovableEdit(workspace: string | null | undefined, files: readonly string[] | undefined): boolean {
  if (!files?.length || isBroadWorkspace(workspace)) return false
  const root = canonicalPath(workspace!)
  return files.every((file) => {
    // `link/../x` means something else to the kernel than to path.resolve.
    if (!path.isAbsolute(file) || file !== file.trim() || file.split(/[\\/]/).includes('..')) return false
    const real = resolveForWrite(file)
    if (!real || !contains(root, real) || real === root) return false
    const parts = path.relative(root, real).toLowerCase().split(path.sep)
    return !parts.some((part) => PROTECTED_PARTS.has(part)) && !PROTECTED_FILES.has(parts.at(-1)!)
  })
}

/** Where a write to `target` lands, or null when that cannot be known. */
function resolveForWrite(target: string): string | null {
  const missing: string[] = []
  let current = target
  while (true) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing)
    } catch { /* missing, or a link to nowhere */ }
    try {
      fs.lstatSync(current)
      return null
    } catch { /* missing */ }
    const parent = path.dirname(current)
    if (parent === current) return null
    missing.unshift(path.basename(current))
    current = parent
  }
}
