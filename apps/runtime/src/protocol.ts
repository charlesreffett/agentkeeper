import type { LoggedEvent } from './event-log'

// Control methods. Every other method name is an AgentKeeper IPC channel
// (`session:start`, `approvals:decide`, ...) whose params are the argument
// list of the matching `window.agentkeeper` call, so `AgentKeeperAPI` in
// apps/desktop/src/shared/ipc-contract.ts stays the only request contract.
export const RUNTIME_METHODS = {
  hello: 'runtime.hello',
  subscribe: 'runtime.subscribe',
  shutdown: 'runtime.shutdown',
  /** Server → client notification carrying one LoggedEvent. */
  event: 'runtime.event',
} as const

export const PROTOCOL_VERSION = 1

export interface ClientHello {
  token: string
  protocol: number
  client: { name: string; capabilities: string[] }
}

export interface ServerHello {
  protocol: number
  pid: number
  version: string
  seq: number
}

export interface SubscribeParams {
  topics: string[]
  /** Last seq the client applied; 0 for a client with no state yet. */
  since: number
}

export type SubscribeResult<Snapshot = unknown> =
  | { status: 'replay'; seq: number; events: LoggedEvent[] }
  | { status: 'snapshot-required'; seq: number; reason: 'gap' | 'unknown-seq'; snapshot: Snapshot }
