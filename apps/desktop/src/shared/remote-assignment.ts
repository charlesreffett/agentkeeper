import type { WorkerPolicy, PeerIdentity, PeerProject, PeerCapabilities } from './machine-links'

export interface RemoteTarget extends PeerCapabilities {
  activeWorkers?: number
  policy?: WorkerPolicy
  linkId: string
  peer: PeerIdentity
  sourceId: string // local peer ID
}

export interface RemoteContext {
  access?: WorkerPolicy['access']
  linkId: string
  source: PeerIdentity
  destination: PeerIdentity
  projects: PeerProject[]
  authorized: () => boolean
}

export interface RemoteDispatch {
  id: string // assignment UUID
  attemptId?: string // distinguishes explicit retries in an existing chat
  parentSessionId: string
  workerSessionId: string
  followUp: boolean
  title: string
  assignment: string
  projectId: string
  revision: string // full git commit hash
  harnessId: string
  model?: string
  permissionMode: string | null
  isolation: 'shared' | 'worktree'
  allowDelegation: boolean
  route: string[] // ordered peer IDs, including origin through immediate SOURCE; max 2, destination never in route
}

export type RemoteRequest =
  | { kind: 'dispatch'; dispatch: RemoteDispatch }
  | { kind: 'status' | 'cancel' | 'ack'; id: string; workerSessionId: string; attemptId?: string }

export interface RemoteReply {
  id: string
  workerSessionId: string
  status: 'queued' | 'running' | 'completed' | 'blocked' | 'failed' | 'interrupted' | 'not_started' | 'unknown'
  result: string | null
  /** Only for finished work in an isolated worktree. A report can precede its code. */
  code?: RemoteCode | 'pending' | 'failed'
}

export const MAX_BUNDLE_BYTES = 256 * 1024 * 1024

/** The commits a worker added to `base`, as a Git bundle on its machine. */
export interface RemoteCode {
  base: string
  head: string
  commits: number
  dirty: boolean
  size: number
  sha256: string
}

export type RemoteGitRequest =
  | { kind: 'offer'; id: string; projectId: string; commits: string[] }
  | { kind: 'upload'; id: string; projectId: string; revision: string; offset: number; size: number; sha256: string; data: string }
  | { kind: 'download'; id: string; workerSessionId: string; attemptId?: string; offset: number }

export interface RemoteGitReply {
  id: string
  error?: string
  have?: string[]
  done?: boolean
  data?: string
}

/** Where returned commits stand on the parent's machine. */
export interface ReturnedCode {
  state: 'transferring' | 'ready' | 'none' | 'failed'
  ref?: string
  base?: string
  head?: string
  commits?: number
  /** The worker left uncommitted files behind. They are not transferred. */
  dirty?: boolean
}

export interface RemoteOutbound {
  linkId: string
  peer: PeerIdentity
  /** The parent's project here, which receives returned commits. */
  projectPath: string
  dispatch: RemoteDispatch
}
