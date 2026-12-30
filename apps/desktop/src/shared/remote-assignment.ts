import type { PeerIdentity, PeerProject, PeerCapabilities } from './machine-links'

export interface RemoteTarget extends PeerCapabilities {
  linkId: string
  peer: PeerIdentity
  sourceId: string // local peer ID
}

export interface RemoteContext {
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
}

export interface RemoteOutbound {
  linkId: string
  peer: PeerIdentity
  dispatch: RemoteDispatch
}
