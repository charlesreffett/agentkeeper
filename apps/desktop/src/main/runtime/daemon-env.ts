import os from 'node:os'
import path from 'node:path'

// The desktop starts the runtime with these; a standalone agentkeeperd will
// read the same names.
export const RUNTIME_ENV = {
  userData: 'AGENTKEEPER_RUNTIME_USER_DATA',
  temp: 'AGENTKEEPER_RUNTIME_TEMP',
  version: 'AGENTKEEPER_RUNTIME_VERSION',
  packaged: 'AGENTKEEPER_RUNTIME_PACKAGED',
  /** Shut down when stdin closes, i.e. when the desktop that started it exits. */
  exitWithParent: 'AGENTKEEPER_RUNTIME_EXIT_WITH_PARENT',
  /** Whether the runtime outlives the desktop, until the desktop says otherwise. */
  keepRunning: 'AGENTKEEPER_RUNTIME_KEEP_RUNNING',
  /** Set only by the desktop app for the runtime it starts on this computer. */
  localDesktop: 'AGENTKEEPER_RUNTIME_LOCAL_DESKTOP',
  eventBuffer: 'AGENTKEEPER_RUNTIME_EVENT_BUFFER',
  /** Socket to listen on; defaults to the data folder's runtime directory. */
  socketPath: 'AGENTKEEPER_RUNTIME_SOCKET',
  profile: 'AGENTKEEPER_RUNTIME_PROFILE',
  /** Adds `lab.*` methods the smoke test uses to exercise cancellation. */
  labMethods: 'AGENTKEEPER_LAB_METHODS',
  /** Test only: speak another protocol version to provoke a mismatch. */
  protocolOverride: 'AGENTKEEPER_RUNTIME_PROTOCOL_OVERRIDE',
} as const

/** Lines on stdout the desktop's supervisor reads. */
export const RUNTIME_STDOUT = {
  ready: 'agentkeeperd:ready ',
  fatal: 'agentkeeperd:fatal ',
} as const

export interface RuntimeFatal {
  kind: 'locked' | 'database' | 'startup'
  title?: string
  detail: string
}

export interface DaemonConfig {
  userData: string
  temp: string
  version: string
  packaged: boolean
  exitWithParent: boolean
  keepRunning: boolean
  localDesktop: boolean
  eventBuffer: number | null
  socketPath: string | null
  profile: string
  /** Root of the packaged install this process runs from. */
  install: string | null
  labMethods: boolean
  protocolOverride: number | null
}

export function readDaemonConfig(env: NodeJS.ProcessEnv = process.env): DaemonConfig {
  const userData = env[RUNTIME_ENV.userData]
  if (!userData) throw new Error(`${RUNTIME_ENV.userData} is required`) // i18n-ignore: startup misconfiguration
  const buffer = Number(env[RUNTIME_ENV.eventBuffer])
  return {
    userData,
    temp: env[RUNTIME_ENV.temp] || os.tmpdir(),
    version: env[RUNTIME_ENV.version] || 'development',
    packaged: env[RUNTIME_ENV.packaged] === '1',
    exitWithParent: env[RUNTIME_ENV.exitWithParent] === '1',
    keepRunning: env[RUNTIME_ENV.keepRunning] === '1',
    localDesktop: env[RUNTIME_ENV.localDesktop] === '1',
    eventBuffer: Number.isInteger(buffer) && buffer > 0 ? buffer : null,
    socketPath: env[RUNTIME_ENV.socketPath] || null,
    profile: env[RUNTIME_ENV.profile] || 'default',
    install: env['AGENTKEEPERD_BIN'] ? path.dirname(path.dirname(env['AGENTKEEPERD_BIN'])) : null,
    labMethods: env[RUNTIME_ENV.labMethods] === '1',
    protocolOverride: Number.isInteger(Number(env[RUNTIME_ENV.protocolOverride])) && env[RUNTIME_ENV.protocolOverride] ? Number(env[RUNTIME_ENV.protocolOverride]) : null,
  }
}
