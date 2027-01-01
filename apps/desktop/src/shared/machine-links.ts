import type { RuntimeId } from './runtime-identity'

export interface PeerIdentity {
  peerId: string
  owner: string
  host: string
  profile: string
}

export interface PeerProject {
  repositoryId?: string
  id: string
  name: string
}

export interface WorkerPolicy { access?: 'read' | 'edit' | 'full'; shared: boolean; delegate: boolean }

export interface PeerLink {
  id: string
  peer: PeerIdentity
  direction: 'inbound' | 'outbound'
  status: 'online' | 'offline' | 'incompatible' | 'revoked' | 'pending'
  projects: PeerProject[]
  policy?: WorkerPolicy
  execution?: boolean
  lastContactAt: number | null
}

export interface PeerState {
  identity: PeerIdentity
  projects: PeerProject[]
  links: PeerLink[]
  /** Suggested reachable HTTPS origin, including port. */
  endpoint: string
  listening: boolean
  workerAccess?: boolean
  workerPolicy?: boolean
  /** This runtime can change a saved grant in place. */
  grantUpdates?: boolean
  addresses?: string[]
  executionEnabled?: boolean
}

export interface PeerCapabilities {
  projects: PeerProject[]
  harnesses: { id: string; models: string[] }[]
}

export type PeerAction =
  | { kind: 'list' }
  | { kind: 'test' | 'revoke' | 'forget'; linkId: string }

export interface LinkTarget {
  runtimeId: RuntimeId
  peerId: string
  /** Explicit owner opt-in to listening at this address. */
  endpoint: string
  projectIds: string[]
  policy?: WorkerPolicy
  execution?: boolean
}

export type LinkEnd = Pick<LinkTarget, 'runtimeId' | 'peerId'>

export interface LinkUpdate {
  linkId: string
  projectIds: string[]
  policy: WorkerPolicy & { access: 'read' | 'edit' | 'full' }
}

export type MachineLinkRequest =
  | ({ runtimeId: RuntimeId } & PeerAction)
  | { kind: 'link'; source: LinkTarget; destination: LinkTarget; reverse: boolean }
  | ({ kind: 'update'; source: LinkEnd; destination: LinkEnd } & LinkUpdate)

export interface MachineLinkResponse {
  state: PeerState
  capabilities?: PeerCapabilities
  /** A forward link succeeded but the requested reverse link failed. */
  reverseFailed?: boolean
  revocationUnconfirmed?: boolean
}

// Owner RPC only. The desktop brokers one direction at a time, verifies both
// peer IDs against the selected runtimes, and returns source state to the UI.
export type PeerRequest = PeerAction
  | { kind: 'update'; linkId: string; projects: PeerProject[]; policy: WorkerPolicy }
  | { kind: 'invite'; source: PeerIdentity; destinationId: string; endpoint: string; projectIds: string[]; execution?: boolean; policy?: WorkerPolicy }
  | { kind: 'accept'; sourceId: string; destination: PeerIdentity; invitation: string; execution?: boolean; policy?: WorkerPolicy }

export interface PeerResponse extends MachineLinkResponse {
  invitation?: string
}
