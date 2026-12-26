import os from 'node:os'
import path from 'node:path'
import { runtimeDirectory, runtimeSocketPath } from './socket'

export const DEFAULT_PROFILE = 'default'
const PROFILE = /^[a-z0-9][a-z0-9_-]{0,31}$/

/** Overrides the data folder, e.g. for tests or a second checkout. */
export const DATA_DIR_ENV = 'AGENTKEEPER_DATA_DIR'

export class InvalidProfileError extends Error {
  override name = 'InvalidProfileError'
}

export function normalizeProfile(name: string | null | undefined): string {
  if (name === undefined || name === null || name === '') return DEFAULT_PROFILE
  if (!PROFILE.test(name)) throw new InvalidProfileError(`Invalid profile "${name}": use 1-32 lowercase letters, digits, "-" or "_", starting with a letter or digit`)
  return name
}

export interface InstanceContext {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  home?: string
}

export interface InstancePaths {
  profile: string
  /** SQLite, settings, and the runtime folder (lock, token, fallback socket). */
  dataDir: string
  /** 0700: lock, token, encrypted secrets key, and logs. */
  runtimeDir: string
  socketPath: string
  logFile: string
}

/**
 * Where one account's runtime for one profile lives. The OS account is the
 * owner; there is no registry beyond these paths and the service manager.
 *
 * Linux follows XDG: data under $XDG_DATA_HOME/agentkeeper, the socket under
 * $XDG_RUNTIME_DIR/agentkeeper. macOS keeps the desktop's data folder so the
 * desktop and a headless runtime of the same account share one database.
 */
export function resolveInstance(profileName?: string | null, context: InstanceContext = {}): InstancePaths {
  const platform = context.platform ?? process.platform
  const env = context.env ?? process.env
  const home = context.home ?? os.homedir()
  const profile = normalizeProfile(profileName)
  const posix = platform === 'win32' ? path.win32 : path.posix
  let base: string
  if (env[DATA_DIR_ENV]) base = env[DATA_DIR_ENV]!
  else if (platform === 'darwin') base = posix.join(home, 'Library', 'Application Support', 'AgentKeeper')
  else if (platform === 'win32') base = posix.join(env['APPDATA'] || posix.join(home, 'AppData', 'Roaming'), 'AgentKeeper')
  else base = posix.join(env['XDG_DATA_HOME'] || posix.join(home, '.local', 'share'), 'agentkeeper')
  const dataDir = profile === DEFAULT_PROFILE ? base : posix.join(base, 'profiles', profile)
  const runtimeDir = runtimeDirectory(dataDir)
  const xdgRuntime = env['XDG_RUNTIME_DIR']
  const socketPath = platform === 'linux' && xdgRuntime && !env[DATA_DIR_ENV]
    ? posix.join(xdgRuntime, 'agentkeeper', `${profile}.sock`)
    : runtimeSocketPath(dataDir, platform)
  return { profile, dataDir, runtimeDir, socketPath, logFile: posix.join(runtimeDir, 'agentkeeperd.log') }
}
