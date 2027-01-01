import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import type { Socket } from 'node:net'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { PeerCapabilities, PeerIdentity, PeerLink, PeerProject, PeerRequest, PeerResponse, PeerState } from '../../shared/machine-links'
import type { RemoteContext, RemoteGitReply, RemoteGitRequest, RemoteReply, RemoteRequest, RemoteTarget } from '../../shared/remote-assignment'
import { writeFileAtomic } from '../atomic-file'
import { certificateFingerprint, createSelfSignedIdentity, identityMatches, type TlsIdentity } from '../remote/certificate'
import { registerSecret } from '../remote/redact'
import { InternalError, t } from '../translate'
import { FileSecretsBackend } from '../secrets-file'
import { fingerprint, grant, listen, operations, origin, PeerError, send, VERSION, type Message, type Reply } from './transport'

const invitation = z.strictObject({
  grant, endpoint: z.string(), code: fingerprint, expires: z.number(),
})
const executable = (scope: Reply['grant']) => scope.operations.some(method => method === 'assignment')
const idleLimit = 30 * 24 * 60 * 60_000
const lifetime = 5 * 60_000
const secret = () => randomBytes(32).toString('hex')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const matches = (value: string, hash: string) => timingSafeEqual(Buffer.from(digest(value)), Buffer.from(hash))

interface RecordBase {
  grant: Reply['grant']
  peer: PeerIdentity
  status: PeerLink['status']
  lastContactAt: number | null
  idleUntil?: number
  expires: number | null
}
interface Inbound extends RecordBase {
  direction: 'inbound'
  codeHash?: string
  credentialHash?: string
}
interface Outbound extends RecordBase {
  direction: 'outbound'
  endpoint: string
  credentialRef: string
}
type Link = Inbound | Outbound

interface Data {
  peerId: string
  endpoint: string
  links: Link[]
}

export interface PeerOptions {
  dir: string
  host: Omit<PeerIdentity, 'peerId'>
  activeWorkers?: () => Promise<number>
  addresses?: string[]
  suggestedEndpoint: string
  projects: () => PeerProject[]
  executionEnabled?: () => boolean
  handleRemote?: (context: RemoteContext, request: RemoteRequest) => Promise<RemoteReply>
  handleGit?: (context: RemoteContext, request: RemoteGitRequest) => Promise<RemoteGitReply>
  harnesses: () => Promise<PeerCapabilities['harnesses']>
}

export class PeerEngine {
  private readonly file: string
  private readonly vault: FileSecretsBackend
  private readonly identity: PeerIdentity
  private close?: () => Promise<void>
  private timer?: NodeJS.Timeout
  private readonly active = new Map<Socket, Inbound>()
  private queue = Promise.resolve()

  private constructor(private options: PeerOptions, private tls: TlsIdentity, private data: Data) {
    this.file = path.join(options.dir, 'links.json')
    this.vault = new FileSecretsBackend({ dir: options.dir })
    this.identity = { ...options.host, peerId: data.peerId }
  }

  static async open(options: PeerOptions): Promise<PeerEngine> {
    const vault = new FileSecretsBackend({ dir: options.dir })
    const file = path.join(options.dir, 'links.json')
    const stored = await vault.get('identity')
    if (!stored && fs.existsSync(file)) throw new Error(t('errors.machineLinks.changed'))
    const tls: TlsIdentity = stored ? JSON.parse(stored) : createSelfSignedIdentity(['localhost'])
    if (!identityMatches(tls)) throw new Error(t('errors.machineLinks.changed'))
    registerSecret(tls.key)
    if (!stored) await vault.set('identity', JSON.stringify(tls))
    const peerId = certificateFingerprint(tls.cert)
    const data: Data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : { peerId, endpoint: options.suggestedEndpoint, links: [] }
    if (peerId !== data.peerId) throw new Error(t('errors.machineLinks.changed'))
    for (const link of data.links) {
      if (!link.expires && link.lastContactAt && link.status !== 'revoked') link.idleUntil ??= link.lastContactAt + idleLimit
      if (link.status === 'online') link.status = 'offline'
    }
    const engine = new PeerEngine(options, tls, data)
    engine.expire()
    engine.scheduleExpiry()
    // A missing network interface must not prevent owner access or revocation.
    if (engine.hasInbound()) await engine.enable().catch(() => {})
    return engine
  }

  private hasInbound(): boolean {
    return this.data.links.some(link => link.direction === 'inbound')
  }

  private async enable(): Promise<void> {
    this.close ??= await listen(this.data.endpoint, this.tls, (req, source, socket) => this.receive(req, source, socket))
  }

  async stop(): Promise<void> {
    await this.queue
    clearTimeout(this.timer)
    await this.close?.()
    this.close = undefined
  }

  private save(): void {
    writeFileAtomic(this.file, JSON.stringify(this.data))
    this.scheduleExpiry()
  }

  private scheduleExpiry(): void {
    clearTimeout(this.timer)
    const next = Math.min(...this.data.links.map(link => link.expires ?? link.idleUntil ?? Infinity))
    if (Number.isFinite(next)) {
      this.timer = setTimeout(() => {
        try { this.expire() } catch { console.error('[peers] failed to persist expiry') }
      }, Math.min(2_147_483_647, Math.max(0, next - Date.now()))).unref()
    }
  }

  private expire(): void {
    for (const link of this.data.links) {
      if (link.idleUntil && link.idleUntil <= Date.now()) {
        this.revoke(link)
        if (link.direction === 'outbound') void this.vault.delete(link.credentialRef).catch(() => {})
      }
    }
    const expired = this.data.links.filter(link => link.expires !== null && link.expires <= Date.now())
    if (!expired.length) return this.scheduleExpiry()
    this.data.links = this.data.links.filter(link => !expired.includes(link))
    this.save()
    for (const link of expired) {
      if (link.direction === 'outbound') void this.vault.delete(link.credentialRef).catch(() => {})
    }
    if (!this.hasInbound()) {
      void this.close?.()
      this.close = undefined
    }
  }

  private state(): PeerState {
    return {
      identity: this.identity,
      projects: this.options.projects(),
      endpoint: this.data.endpoint,
      listening: !!this.close,
      workerPolicy: true,
      workerAccess: true,
      grantUpdates: true,
      addresses: this.options.addresses,
      executionEnabled: this.executionEnabled(),
      links: this.data.links.map(({ grant, peer, direction, status, lastContactAt }) => ({
        id: grant.id, peer, direction, status, lastContactAt, ...(grant.policy && { policy: grant.policy }), projects: grant.projects, execution: executable(grant),
      })),
    }
  }

  // Serialize owner mutations across disk and network awaits. Incoming calls
  // do not use this queue, including simultaneous pairing in both directions.
  request(request: PeerRequest): Promise<PeerResponse> {
    // An owner revoking an inbound grant must not wait for an unrelated
    // outbound network timeout. This path is entirely synchronous.
    if (request.kind === 'revoke' && this.data.links.some(link =>
      link.direction === 'inbound' && link.grant.id === request.linkId)) return this.dispatch(request)
    const run = this.queue.then(() => this.dispatch(request))
    this.queue = run.then(() => {}, () => {})
    return run
  }

  private async dispatch(request: PeerRequest): Promise<PeerResponse> {
    this.expire()
    if (request.kind === 'list') {
      if (this.hasInbound() && !this.close) await this.enable().catch(() => {})
      return { state: this.state() }
    }
    if (request.kind === 'invite') return this.invite(request)
    if (request.kind === 'accept') return this.accept(request)
    const link = this.data.links.find(item => item.grant.id === request.linkId)
    if (!link) throw new Error(t('errors.machineLinks.changed'))
    if (request.kind === 'test') {
      if (link.direction !== 'outbound') throw new InternalError('Inbound grants cannot initiate calls')
      if (link.status === 'revoked') return { state: this.state() }
      try {
        if (link.expires) await this.pair(link, true)
        const { capabilities } = await this.call(link, 'discover')
        if (!capabilities || capabilities.projects.some(p => !link.grant.projects.some(allowed => p.id === allowed.id))) {
          throw new PeerError('incompatible')
        }
        this.contact(link)
        return { state: this.state(), capabilities }
      } catch (error) {
        this.failed(link, error)
        if (error instanceof PeerError && error.status === 'revoked') await this.vault.delete(link.credentialRef)
        return { state: this.state() }
      }
    }
    if (request.kind === 'update') return this.update(link, request)
    if (request.kind !== 'forget' && request.kind !== 'revoke') throw new InternalError('Unknown peer action')
    let revocationUnconfirmed = false
    if (link.direction === 'outbound') {
      if (link.status !== 'revoked') {
        if (request.kind === 'forget') revocationUnconfirmed = true
        else {
          try { await this.call(link, 'unlink') } catch (error) {
            revocationUnconfirmed = !(error instanceof PeerError && error.status === 'revoked')
          }
        }
      }
      await this.vault.delete(link.credentialRef)
    }
    this.revoke(link)
    if (request.kind === 'forget') {
      this.data.links = this.data.links.filter(item => item !== link)
      this.save()
      if (!this.hasInbound()) {
        await this.close?.()
        this.close = undefined
      }
    }
    return { state: this.state(), revocationUnconfirmed }
  }

  // The owner applies the same terms to both ends. Until the second end has them,
  // call() and receive() see different grants and refuse to work.
  private update(link: Link, request: Extract<PeerRequest, { kind: 'update' }>): PeerResponse {
    if (link.status === 'revoked' || link.expires || !executable(link.grant)) throw new Error(t('errors.machineLinks.changed'))
    const known = link.direction === 'inbound' ? this.options.projects() : request.projects
    const projects = known.filter(project => request.projects.some(wanted => wanted.id === project.id)).map(({ id, name }) => ({ id, name }))
    if (projects.length !== request.projects.length) throw new Error(t('errors.machineLinks.projects'))
    link.grant = grant.parse({ ...link.grant, projects, policy: request.policy })
    for (const [socket, owner] of this.active) if (owner === link) socket.destroy()
    this.save()
    return { state: this.state() }
  }

  private async invite(request: Extract<PeerRequest, { kind: 'invite' }>): Promise<PeerResponse> {
    const { source, destinationId, projectIds } = request
    if (destinationId !== this.identity.peerId || source.peerId === destinationId) throw new Error(t('errors.machineLinks.changed'))
    let endpoint = origin(request.endpoint).origin
    if (this.hasInbound() && this.data.endpoint !== endpoint) throw new Error('Peer endpoint already configured') // i18n-ignore: pairing protocol error translated by desktop
    if (this.duplicate(source, 'inbound')) throw new Error('Duplicate machine link') // i18n-ignore: pairing protocol error translated by desktop
    const scope = z.array(fingerprint).max(128).parse(projectIds)
    const projects = this.options.projects().filter(project => scope.includes(project.id)).map(({ id, name }) => ({ id, name }))
    if (projects.length !== scope.length) throw new Error('Unknown project scope') // i18n-ignore: pairing protocol error translated by desktop
    const execute = request.execution === true
    if (execute && (!projects.length || !this.executionEnabled())) throw new PeerError('incompatible')
    const approved = grant.parse({
      version: VERSION, id: randomUUID(), source: source.peerId, destination: destinationId, projects,
      ...(execute && request.policy && { policy: request.policy }),
      operations: execute ? [...operations, 'assignment'] : operations,
    })
    const code = secret()
    const expires = Date.now() + lifetime
    // Only the suggested port on a new listener may move. Explicit ports
    // and any address already issued to another runtime stay fixed.
    const address = origin(endpoint)
    const automatic = !this.hasInbound() && address.port === '48736'
    const previous = this.data.endpoint
    for (let offset = 0; ; offset++) {
      this.data.endpoint = endpoint
      try { await this.enable(); break }
      catch (error) {
        this.data.endpoint = previous
        if (!automatic || offset >= 15 || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
        address.port = String(Number(address.port) + 1)
        endpoint = address.origin
      }
    }
    this.data.links.push({
      direction: 'inbound', peer: source, status: 'pending', grant: approved,
      lastContactAt: null, codeHash: digest(code), expires,
    })
    this.save()
    const value = 'akp_' + Buffer.from(JSON.stringify({ grant: approved, endpoint, code, expires })).toString('base64url')
    registerSecret(value)
    return { state: this.state(), invitation: value }
  }

  private duplicate(peer: PeerIdentity, direction: Link['direction']): boolean {
    return this.data.links.some(link => link.direction === direction && link.peer.peerId === peer.peerId && link.status !== 'revoked')
  }

  private async accept(request: Extract<PeerRequest, { kind: 'accept' }>): Promise<PeerResponse> {
    const { sourceId, destination, invitation: value } = request
    registerSecret(value)
    let offer: z.infer<typeof invitation>
    try {
      if (!value.startsWith('akp_')) throw new Error()
      offer = invitation.parse(JSON.parse(Buffer.from(value.slice(4), 'base64url').toString()))
      origin(offer.endpoint)
    } catch { throw new Error('Invalid or incompatible machine invitation') } // i18n-ignore: pairing protocol error translated by desktop
    if (sourceId !== this.identity.peerId || sourceId !== offer.grant.source ||
        destination.peerId !== offer.grant.destination || sourceId === destination.peerId) throw new Error('Wrong machine invitation') // i18n-ignore: pairing protocol error translated by desktop
    if (!isDeepStrictEqual(offer.grant.policy, request.policy) || executable(offer.grant) !== (request.execution === true)) throw new PeerError('incompatible')
    let link = this.data.links.find(item => item.grant.id === offer.grant.id)
    const retry = !!link
    if (link) {
      if (link.direction !== 'outbound' || !link.expires || !isDeepStrictEqual(link.grant, offer.grant)) {
        throw new Error('Machine invitation already used') // i18n-ignore: pairing protocol error translated by desktop
      }
    } else {
      if (this.duplicate(destination, 'outbound')) throw new Error('Duplicate machine link') // i18n-ignore: pairing protocol error translated by desktop
      const credentialRef = randomUUID()
      await this.vault.set(credentialRef, JSON.stringify({ credential: secret(), code: offer.code }))
      link = {
        direction: 'outbound', peer: destination, status: 'pending', grant: offer.grant,
        // Only the issuer can compare its invitation deadline with its clock.
        // This local deadline bounds retries and cannot extend the inbound grant.
        lastContactAt: null, expires: Date.now() + lifetime, endpoint: offer.endpoint, credentialRef,
      }
      this.data.links.push(link)
      this.save()
    }
    try {
      await this.pair(link, retry)
      return { state: this.state() }
    } catch (error) {
      this.failed(link, error)
      if (error instanceof PeerError && error.status === 'revoked') await this.vault.delete(link.credentialRef)
      throw new PeerError(link.status === 'offline' ? 'offline' : 'incompatible')
    }
  }

  private async pair(link: Outbound, retry: boolean): Promise<void> {
    // After a lost acknowledgement the destination already knows this key.
    // Check that exact pairing ID before trying to redeem the code again.
    if (retry) {
      try {
        await this.call(link, 'health')
        this.contact(link)
        return
      } catch (error) {
        if (!(error instanceof PeerError && error.status === 'incompatible')) throw error
      }
    }
    await this.call(link, 'handshake')
    await this.call(link, 'health')
    this.contact(link)
  }

  private executionEnabled(): boolean {
    return !!this.options.handleRemote && this.options.executionEnabled?.() === true
  }

  private canExecute(link: Link): link is Outbound {
    return link.direction === 'outbound' && !link.expires && link.status !== 'revoked' &&
      executable(link.grant) && this.data.links.includes(link)
  }

  async remoteTargets(): Promise<RemoteTarget[]> {
    const targets = await Promise.all(this.data.links.filter(link => this.canExecute(link)).map(async link => {
      try {
        const { capabilities } = await this.call(link, 'discover')
        if (!this.canExecute(link)) return []
        if (!capabilities || capabilities.projects.some(p => !link.grant.projects.some(allowed => p.id === allowed.id))) {
          throw new PeerError('incompatible')
        }
        this.contact(link)
        if (!capabilities.executionEnabled || !capabilities.projects.length) return []
        return [{
          linkId: link.grant.id, sourceId: this.identity.peerId, peer: link.peer,
          ...(link.grant.policy && { policy: link.grant.policy, activeWorkers: capabilities.activeWorkers }),
          projects: capabilities.projects, harnesses: capabilities.harnesses,
        }]
      } catch (error) {
        if (this.canExecute(link)) this.failed(link, error)
        return []
      }
    }))
    return targets.flat()
  }

  async exchangeRemote(linkId: string, request: RemoteRequest): Promise<RemoteReply> {
    const link = this.data.links.find(item => item.grant.id === linkId)
    if (!link || link.status === 'revoked') throw new PeerError('revoked')
    if (!this.canExecute(link)) throw new PeerError('incompatible')
    const expected = request.kind === 'dispatch' ? request.dispatch : request
    try {
      const { response } = await this.call(link, 'assignment', { request })
      if (!this.canExecute(link)) throw new PeerError('revoked')
      if (!response || response.id !== expected.id || response.workerSessionId !== expected.workerSessionId) {
        throw new PeerError('incompatible')
      }
      this.contact(link, true)
      return response
    } catch (error) {
      if (this.canExecute(link)) this.failed(link, error)
      throw error instanceof PeerError ? error : new PeerError('offline')
    }
  }

  /** Moves commits for assignments. An execution grant already covers it. */
  async exchangeGit(linkId: string, request: RemoteGitRequest): Promise<RemoteGitReply> {
    const link = this.data.links.find(item => item.grant.id === linkId)
    if (!link || link.status === 'revoked') throw new PeerError('revoked')
    if (!this.canExecute(link)) throw new PeerError('incompatible')
    try {
      const { git } = await this.call(link, 'git', { git: request })
      if (!this.canExecute(link)) throw new PeerError('revoked')
      if (!git || git.id !== request.id) throw new PeerError('incompatible')
      this.contact(link, true)
      return git
    } catch (error) {
      if (this.canExecute(link)) this.failed(link, error)
      throw error instanceof PeerError ? error : new PeerError('offline')
    }
  }

  private async call(link: Outbound, method: Message['method'], payload: Pick<Message, 'request' | 'git'> = {}): Promise<Reply> {
    this.expire()
    const stored = await this.vault.get(link.credentialRef)
    if (!stored) throw new PeerError('incompatible')
    if (link.status === 'revoked' || !this.data.links.includes(link)) throw new PeerError('revoked')
    const { credential, code } = JSON.parse(stored)
    registerSecret(credential)
    const result = await send(link.endpoint, link.peer.peerId, this.tls, {
      version: VERSION, id: link.grant.id, method, ...payload, credential, code: method === 'handshake' ? code : undefined,
    })
    if (!isDeepStrictEqual(result.grant, link.grant)) throw new PeerError('incompatible')
    return result
  }

  private failed(link: Link, error: unknown): void {
    if (link.status === 'revoked') return
    if (error instanceof PeerError && error.status === 'revoked') return this.revoke(link)
    link.status = error instanceof PeerError ? error.status : 'offline'
    this.save()
  }

  private contact(link: Link, used = false): void {
    if (link.status === 'revoked') throw new PeerError('revoked')
    link.status = 'online'
    link.lastContactAt = Date.now()
    if (used || !link.idleUntil) link.idleUntil = link.lastContactAt + idleLimit
    link.expires = null
    this.save()
  }

  private revoke(link: Link, except?: Socket): void {
    delete link.idleUntil
    link.status = 'revoked'
    link.expires = null
    if (link.direction === 'inbound') delete link.codeHash
    for (const [socket, owner] of this.active) if (owner === link && socket !== except) socket.destroy()
    this.save()
  }

  private async receive(req: Message, source: string, socket: Socket): Promise<Reply> {
    this.expire()
    const link = this.data.links.find(item => item.direction === 'inbound' && item.grant.id === req.id)
    if (!link || link.direction !== 'inbound' || link.grant.source !== source ||
        link.grant.destination !== this.identity.peerId || link.grant.version !== VERSION) throw new PeerError('incompatible')
    if (req.method === 'handshake') {
      if (!link.codeHash || !req.code || !matches(req.code, link.codeHash)) throw new PeerError('incompatible')
      if (executable(link.grant) && !this.executionEnabled()) throw new PeerError('incompatible')
      // No await between validation and durable consumption. Until the first
      // authenticated health check this grant still expires with its invitation.
      delete link.codeHash
      link.credentialHash = digest(req.credential)
      this.save()
      return { grant: link.grant }
    }
    if (!link.credentialHash || !matches(req.credential, link.credentialHash) ||
        !link.grant.operations.some(method => method === (req.method === 'git' ? 'assignment' : req.method))) throw new PeerError('incompatible')
    if (link.status === 'revoked') throw new PeerError('revoked')
    const accepted = link.grant
    const current = () => link.status !== 'revoked' && link.grant === accepted && this.data.links.includes(link) && this.executionEnabled()
    this.active.set(socket, link)
    socket.once('close', () => this.active.delete(socket))
    if (req.method === 'unlink') this.revoke(link, socket)
    else if (req.method === 'health') this.contact(link)
    else {
      if (link.expires) throw new PeerError('incompatible')
      const scopedProjects = () => this.options.projects().filter(project => link.grant.projects.some(p => p.id === project.id))
      if (req.method === 'git') {
        const { git } = req
        const authorized = () => current() &&
          (!git || git.kind === 'download' || scopedProjects().some(p => p.id === git.projectId))
        if (!git || !this.options.handleGit || !authorized()) throw new PeerError('incompatible')
        const response = await this.options.handleGit({
          linkId: link.grant.id, source: link.peer, destination: this.identity, projects: scopedProjects(), authorized,
        }, git)
        if (!authorized() || socket.destroyed) throw new PeerError('incompatible')
        this.contact(link, true)
        return { grant: link.grant, git: response }
      }
      if (req.method === 'assignment') {
        const { request } = req
        const dispatch = request?.kind === 'dispatch' ? request.dispatch : undefined
        const authorized = () => current() &&
          (!dispatch || scopedProjects().some(p => p.id === dispatch.projectId))
        if (!request || !this.options.handleRemote || !authorized()) throw new PeerError('incompatible')
        if (dispatch && link.grant.policy && ((!link.grant.policy.shared && dispatch.isolation === 'shared') ||
            (!link.grant.policy.delegate && dispatch.allowDelegation))) throw new PeerError('incompatible')
        if (dispatch && (dispatch.route.at(-1) !== source || dispatch.route.includes(this.identity.peerId) ||
            new Set(dispatch.route).size !== dispatch.route.length)) throw new PeerError('incompatible')
        const response = await this.options.handleRemote({
          access: link.grant.policy?.access,
          linkId: link.grant.id, source: link.peer, destination: this.identity, projects: scopedProjects(), authorized,
        }, request)
        if (!authorized() || socket.destroyed) throw new PeerError('incompatible')
        this.contact(link, true)
        return { grant: link.grant, response }
      }
      const harnesses = await this.options.harnesses()
      if (socket.destroyed || !this.data.links.includes(link) || !this.active.has(socket)) throw new PeerError('revoked')
      // Old clients use strict schemas. Only a negotiated worker policy
      // supports discovery of repository fingerprints and current load.
      const projects = scopedProjects().map(project => link.grant.policy ? project : { id: project.id, name: project.name })
      const load = link.grant.policy && this.options.activeWorkers ? { activeWorkers: await this.options.activeWorkers() } : {}
      if (socket.destroyed || !this.data.links.includes(link) || !this.active.has(socket)) throw new PeerError('revoked')
      const policy = executable(link.grant) ? { executionEnabled: this.executionEnabled() } : {}
      this.contact(link)
      return { grant: link.grant, capabilities: { projects, harnesses, ...policy, ...load } }
    }
    return { grant: link.grant }
  }
}
