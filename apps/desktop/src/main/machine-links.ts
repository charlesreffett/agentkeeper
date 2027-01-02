import { z } from 'zod'
import type { LinkEnd, LinkTarget, MachineLinkRequest, MachineLinkResponse, PeerIdentity, PeerRequest } from '../shared/machine-links'
import { isRuntimeId, type RuntimeId } from '../shared/runtime-identity'
import { PEER_REQUEST_METHOD } from '../shared/runtime-protocol'
import { callRuntime } from './runtime-link'
import { requireRuntimeId, runtimeLabel, runtimeState, RuntimeOfflineError } from './runtime-router'
import { t } from './translate'

const id = z.string().min(1)
const runtimeId = z.string().refine(isRuntimeId)
const policy = z.strictObject({ access: z.enum(['read', 'edit', 'full']).optional(), shared: z.boolean(), delegate: z.boolean() })
  .refine(policy => !policy.delegate || !policy.access || policy.access === 'full').optional()
const target = z.strictObject({ policy, runtimeId, peerId: id, endpoint: z.string(), projectIds: z.array(id), execution: z.boolean().optional() })
const end = z.strictObject({ runtimeId, peerId: id })
const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list'), runtimeId }),
  z.strictObject({ kind: z.enum(['test', 'forget', 'revoke']), runtimeId, linkId: id }),
  z.strictObject({
    kind: z.literal('update'), linkId: id, source: end, destination: end, projectIds: z.array(id).min(1).max(128),
    policy: z.strictObject({ access: z.enum(['read', 'edit', 'full']), shared: z.boolean(), delegate: z.boolean() })
      .refine(policy => !policy.delegate || policy.access === 'full'),
  }),
  z.strictObject({ kind: z.literal('link'), source: target, destination: target, reverse: z.boolean() }),
])

// Keep only public fields at every level, even when a newer runtime sends more.
const identity = z.object({ peerId: id, owner: z.string(), host: z.string(), profile: z.string() })
const projects = z.array(z.object({ id, name: z.string() }))
const publicResponse = z.object({
  state: z.object({
    identity, projects, workerAccess: z.boolean().optional(), workerPolicy: z.boolean().optional(), grantUpdates: z.boolean().optional(), addresses: z.array(z.string()).optional(), endpoint: z.string(), listening: z.boolean(), executionEnabled: z.boolean().optional(),
    links: z.array(z.object({
      id, peer: identity, projects, policy, execution: z.boolean().optional(), lastContactAt: z.number().nullable(),
      direction: z.enum(['inbound', 'outbound']),
      status: z.enum(['online', 'offline', 'incompatible', 'revoked', 'pending']),
    })),
  }),
  capabilities: z.object({
    projects, harnesses: z.array(z.object({ id, models: z.array(z.string()) })),
  }).optional(),
  revocationUnconfirmed: z.boolean().optional(),
})
const offer = z.object({ invitation: id, state: z.object({ identity }) })

async function ownerCall(runtimeId: RuntimeId, request: PeerRequest): Promise<unknown> {
  requireRuntimeId(runtimeId)
  if (runtimeState(runtimeId) !== 'connected') throw new RuntimeOfflineError(t('errors.runtime.offline', { label: runtimeLabel(runtimeId) }))
  return callRuntime(runtimeId, PEER_REQUEST_METHOD, [request])
}

async function peerState(target: LinkEnd) {
  const { state } = publicResponse.parse(await ownerCall(target.runtimeId, { kind: 'list' }))
  if (state.identity.peerId !== target.peerId) throw new Error(t('errors.machineLinks.changed'))
  return state
}

async function inspect(target: LinkTarget, requireSupport: boolean): Promise<PeerIdentity> {
  const state = await peerState(target)
  if ((target.policy?.access && !state.workerAccess) || (target.policy && !state.workerPolicy) || (requireSupport && state.executionEnabled === undefined) ||
      (target.execution && (!state.executionEnabled || !target.projectIds.length))) {
    throw new Error(t('errors.machineLinks.incompatible'))
  }
  return state.identity
}

async function pair(source: LinkTarget, from: PeerIdentity, destination: LinkTarget, to: PeerIdentity): Promise<MachineLinkResponse> {
  let inviting = true
  const access = destination.execution ? { execution: true, ...(destination.policy && { policy: destination.policy }) } : {}
  try {
    const { state, invitation } = offer.parse(await ownerCall(destination.runtimeId, {
      kind: 'invite', source: from, destinationId: to.peerId,
      endpoint: destination.endpoint, projectIds: destination.projectIds, ...access,
    }))
    if (state.identity.peerId !== to.peerId) throw new Error()
    inviting = false
    const accepted = publicResponse.parse(await ownerCall(source.runtimeId, {
      kind: 'accept', sourceId: from.peerId, destination: to, invitation, ...access,
    }))
    if (accepted.state.identity.peerId !== from.peerId) throw new Error()
    return accepted
  } catch (error) {
    // Never forward an RPC error that may quote the invitation.
    const message = error instanceof Error ? error.message : ''
    // Older runtimes relay Node's listen message without its errno field.
    // Only display the port from the owner's input, never the RPC payload.
    if (inviting && /^listen (EADDRINUSE|EACCES|EADDRNOTAVAIL)\b/.test(message)) {
      const port = URL.parse(destination.endpoint)?.port
      if (port && message.startsWith('listen EADDRINUSE')) {
        throw new Error(t('errors.remote.portInUse', { port }))
      }
      if (message.startsWith('listen EACCES')) throw new Error(t('errors.machineLinks.denied'))
      throw new Error(t('errors.machineLinks.address'))
    }
    switch (message) {
      case 'Invalid peer HTTPS endpoint': throw new Error(t('errors.machineLinks.address'))
      case 'Peer endpoint already configured': throw new Error(t('errors.machineLinks.configured'))
      case 'Unknown project scope': throw new Error(t('errors.machineLinks.projects'))
      case 'Wrong machine invitation': throw new Error(t('errors.machineLinks.changed'))
      case 'Invalid or incompatible machine invitation': throw new Error(t('errors.machineLinks.incompatible'))
      case 'Machine link offline': throw new Error(t('errors.machineLinks.offline'))
      case 'Machine link incompatible': throw new Error(t('errors.machineLinks.incompatible'))
      case 'Duplicate machine link': throw new Error(t('errors.machineLinks.duplicate'))
      default: throw new Error(t('errors.machineLinks.pairing'))
    }
  }
}

/** The destination enforces the grant, so it changes first. A source left behind is refused, never over-trusted. */
async function update({ source, destination, linkId, projectIds, policy }: Extract<MachineLinkRequest, { kind: 'update' }>): Promise<MachineLinkResponse> {
  const [from, to] = await Promise.all([peerState(source), peerState(destination)])
  if (!from.grantUpdates || !to.grantUpdates) throw new Error(t('errors.machineLinks.incompatible'))
  if (!from.links.some(link => link.id === linkId && link.direction === 'outbound') ||
      !to.links.some(link => link.id === linkId && link.direction === 'inbound')) throw new Error(t('errors.machineLinks.changed'))
  const projects = to.projects.filter(project => projectIds.includes(project.id))
  if (projects.length !== new Set(projectIds).size) throw new Error(t('errors.machineLinks.projects'))
  const accepted = publicResponse.parse(await ownerCall(destination.runtimeId, { kind: 'update', linkId, projects, policy }))
  // Both ends must hold the identical grant, including the order the destination saved.
  const granted = accepted.state.links.find(link => link.id === linkId)?.projects ?? projects
  let changed: MachineLinkResponse
  try { changed = publicResponse.parse(await ownerCall(source.runtimeId, { kind: 'update', linkId, projects: granted, policy })) } catch {
    throw new Error(t('errors.machineLinks.unfinished'))
  }
  // The change is saved. A failed check only means the status refreshes later.
  return ownerCall(source.runtimeId, { kind: 'test', linkId }).then(result => publicResponse.parse(result)).catch(() => changed)
}

export async function requestMachineLink(input: MachineLinkRequest): Promise<MachineLinkResponse> {
  const request = requestSchema.parse(input)
  if (request.kind === 'update') return update(request)
  if (request.kind !== 'link') {
    const { runtimeId, ...action } = request
    return publicResponse.parse(await ownerCall(runtimeId, action))
  }

  const { source, destination, reverse } = request
  if (source.runtimeId === destination.runtimeId || source.peerId === destination.peerId) {
    throw new Error(t('errors.machineLinks.self'))
  }
  const requireSupport = !!(destination.execution || (reverse && source.execution))
  const [from, to] = await Promise.all([inspect(source, requireSupport), inspect(destination, requireSupport)])
  const forward = await pair(source, from, destination, to)
  if (!reverse) return forward
  try {
    await pair(destination, to, source, from)
  } catch {
    return { ...forward, reverseFailed: true }
  }
  // A failed refresh after both acknowledgements must not imply pairing failed.
  try {
    const refreshed = publicResponse.parse(await ownerCall(source.runtimeId, { kind: 'list' }))
    if (refreshed.state.identity.peerId === from.peerId) return refreshed
  } catch { /* Keep the acknowledged forward state until the next refresh. */ }
  return forward
}
