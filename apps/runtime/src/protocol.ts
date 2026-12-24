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
}

/** Who and where this runtime is; shown by `agentkeeperd status` and the desktop. */
export interface RuntimeInstanceInfo {
  owner: string
  uid: number | null
  host: string
  profile: string
  dataDir: string
  socketPath: string
}

export interface RuntimeStatusInfo extends RuntimeInstanceInfo {
  pid: number
  version: string
  protocol: number
  startedAt: number
  seq: number
  clients: Array<{ id: number; name: string }>
}

export interface BridgeReady {
  protocol: number
  version: string
  pid: number
  instance: RuntimeInstanceInfo
}

export interface BridgeError {
  code: 'protocol-mismatch' | 'not-running' | 'start-failed' | 'auth-failed' | 'unreachable'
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
  return `This client speaks runtime protocol ${String(clientProtocol)}, but agentkeeperd ${runtimeVersion} speaks protocol ${runtimeProtocol}. Install matching versions of AgentKeeper and agentkeeperd.`
}
