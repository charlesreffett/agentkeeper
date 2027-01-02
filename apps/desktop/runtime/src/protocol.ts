import type { LoggedEvent } from './event-log'

// Control methods. Every other method name is an AgentKeeper IPC channel
// (`session:start`, `approvals:decide`, ...) whose params are the argument
// list of the matching `window.agentkeeper` call, so `AgentKeeperAPI` in
// apps/desktop/src/shared/ipc-contract.ts stays the only request contract.
export const RUNTIME_METHODS = {
  /** First message on a connection: proves the runtime knows the token. */
  challenge: 'runtime.challenge',
  /** Authenticates a connection without registering a client (the stdio bridge). */
  authenticate: 'runtime.authenticate',
  hello: 'runtime.hello',
  subscribe: 'runtime.subscribe',
  shutdown: 'runtime.shutdown',
  status: 'runtime.status',
  /** The desktop on this computer says whether the runtime it started should outlive it. */
  lifetime: 'runtime.lifetime',
  /** Server → client notification carrying one LoggedEvent. */
  event: 'runtime.event',
  /** First frame `agentkeeperd connect --stdio` writes once it reached the runtime. */
  bridgeReady: 'runtime.bridgeReady',
  /** Written instead of bridgeReady when the bridge cannot reach a usable runtime. */
  bridgeError: 'runtime.bridgeError',
} as const

// 2: challenge/response authentication replaced the bearer token in hello.
export const PROTOCOL_VERSION = 2

export interface ChallengeParams {
  nonce: string
}

export interface ChallengeResult {
  nonce: string
  /** HMAC-SHA256 over the client nonce, keyed by the runtime token. */
  proof: string
  protocol: number
  version: string
}

export interface ClientHello {
  /** Required unless the connection was already authenticated (see the bridge). */
  proof?: string
  protocol: number
  client: { name: string; capabilities: string[] }
}

export interface ServerHello {
  protocol: number
  pid: number
  version: string
  seq: number
  instance?: RuntimeInstanceInfo
  /** Every application method this runtime serves. Runtimes built before this field existed omit it. */
  methods?: string[]
}

/** Who and where this runtime is; shown by `agentkeeperd status` and the desktop. */
export interface RuntimeInstanceInfo {
  /** Persistent per data directory. Absent on older servers. */
  instanceId?: string
  owner: string
  uid: number | null
  host: string
  profile: string
  dataDir: string
  socketPath: string
}

export interface RuntimeWork {
  /** Sessions with an agent at work or waiting for an answer. */
  sessions: number
  /** Project actions, workflow runs, environment operations, and terminals. */
  tasks: number
}

export interface RuntimeStatusInfo extends RuntimeInstanceInfo {
  pid: number
  version: string
  protocol: number
  startedAt: number
  seq: number
  /** The packaged install the process was started from; absent for a source checkout. */
  install?: string
  clients: Array<{ id: number; name: string }>
  /** Set when a desktop started this runtime. */
  desktop?: { keepRunning: boolean }
  /** What stopping the runtime now would cut off. */
  work?: RuntimeWork
}

export interface BridgeReady {
  protocol: number
  version: string
  pid: number
  instance: RuntimeInstanceInfo
}

export interface BridgeError {
  code: 'protocol-mismatch' | 'not-running' | 'start-failed' | 'auth-failed' | 'unreachable' | 'upgrading'
  message: string
  runtimeProtocol?: number
}

export interface SubscribeParams {
  topics: string[]
  /** Last seq the client applied; 0 for a client with no state yet. */
  since: number
}

export type SubscribeResult<Snapshot = unknown> =
  | { status: 'replay'; seq: number; events: LoggedEvent[] }
  | { status: 'snapshot-required'; seq: number; reason: 'gap' | 'unknown-seq'; snapshot: Snapshot }

export function protocolMismatchMessage(clientProtocol: unknown, runtimeProtocol: number, runtimeVersion: string): string {
  const fix = typeof clientProtocol !== 'number' ? 'Install matching versions of AgentKeeper and agentkeeperd.'
    : runtimeProtocol < clientProtocol ? 'This runtime is older than the app: upgrade agentkeeperd.'
      : 'This runtime is newer than the app: update AgentKeeper.'
  return `This client speaks runtime protocol ${String(clientProtocol)}, but agentkeeperd ${runtimeVersion} speaks protocol ${runtimeProtocol}. ${fix}`
}

/** What a client may use on the runtime it reached. */
export interface RuntimeCompatibility {
  /** The runtime lacks methods this client needs, or is too old to list its methods. */
  outdated: boolean
  /** Methods the client needs and the runtime lacks; null when the runtime did not list its methods. */
  missing: string[] | null
}

export function checkCompatibility(hello: Pick<ServerHello, 'methods'>, required: readonly string[]): RuntimeCompatibility {
  if (!Array.isArray(hello.methods)) return { outdated: true, missing: null }
  const served = new Set(hello.methods)
  const missing = required.filter((method) => !served.has(method))
  return { outdated: missing.length > 0, missing }
}
