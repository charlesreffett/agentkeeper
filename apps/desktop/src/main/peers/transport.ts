import { sign, verify, X509Certificate } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import type { Socket } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { z } from 'zod'
import { certificateFingerprint, type TlsIdentity } from '../remote/certificate'
import { RateLimiter } from '../remote/rate-limit'
import { MAX_BUNDLE_BYTES } from '../../shared/remote-assignment'

export const VERSION = 1
export const operations = ['health', 'discover', 'unlink'] as const
export const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
const project = z.strictObject({ repositoryId: fingerprint.optional(), id: fingerprint, name: z.string().max(1024) })
const basic = [z.literal('health'), z.literal('discover'), z.literal('unlink')] as const
export const grant = z.strictObject({
  version: z.literal(VERSION),
  id: z.uuid(),
  source: fingerprint,
  destination: fingerprint,
  projects: z.array(project).max(128),
  policy: z.strictObject({ access: z.enum(['read', 'edit', 'full']).optional(), shared: z.boolean(), delegate: z.boolean() })
  .refine(policy => !policy.delegate || !policy.access || policy.access === 'full').optional(),
  operations: z.union([z.tuple(basic), z.tuple([...basic, z.literal('assignment')])]),
}).refine(value => value.operations.length === operations.length || value.projects.length > 0)

const revision = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
const size = z.number().int().min(0)
const identifier = z.string().min(1).max(1024)
const assignment = { id: z.uuid(), workerSessionId: identifier, attemptId: z.uuid().optional() }
const remoteRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('dispatch'),
    dispatch: z.strictObject({
      ...assignment, parentSessionId: identifier, followUp: z.boolean(),
      title: z.string(), assignment: z.string().min(1), projectId: fingerprint,
      revision,
      harnessId: identifier, model: identifier.optional(), permissionMode: identifier.nullable(),
      isolation: z.enum(['shared', 'worktree']), allowDelegation: z.boolean(),
      route: z.array(fingerprint).min(1).max(2),
    }),
  }),
  z.strictObject({ kind: z.enum(['status', 'cancel', 'ack']), ...assignment }),
])
const remoteReply = z.strictObject({
  ...assignment,
  status: z.enum(['queued', 'running', 'completed', 'blocked', 'failed', 'interrupted', 'not_started', 'unknown']),
  result: z.string().nullable(),
  code: z.union([z.enum(['pending', 'failed']), z.strictObject({
    base: revision, head: revision, commits: size, dirty: z.boolean(), size: size.max(MAX_BUNDLE_BYTES),
    sha256: z.union([fingerprint, z.literal('')]),
  })]).optional(),
})
const gitRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('offer'), id: z.uuid(), projectId: fingerprint, commits: z.array(revision).min(1).max(1100) }),
  z.strictObject({
    kind: z.literal('upload'), id: z.uuid(), projectId: fingerprint, revision, offset: size,
    size: size.min(1).max(MAX_BUNDLE_BYTES), sha256: fingerprint, data: z.string(),
  }),
  z.strictObject({ kind: z.literal('download'), ...assignment, offset: size }),
])
const gitReply = z.strictObject({
  id: z.uuid(), error: z.string().max(1024).optional(), have: z.array(revision).max(1100).optional(),
  done: z.boolean().optional(), data: z.string().optional(),
})
export const message = z.strictObject({
  version: z.number(),
  id: z.uuid(),
  method: z.enum(['handshake', ...operations, 'assignment', 'git']),
  request: remoteRequest.optional(),
  git: gitRequest.optional(),
  credential: fingerprint,
  code: fingerprint.optional(),
})
export type Message = z.infer<typeof message>
const envelope = z.strictObject({ cert: z.string().max(2048), signature: z.string().max(128), body: z.string() })
export const reply = z.strictObject({
  grant,
  response: remoteReply.optional(),
  git: gitReply.optional(),
  capabilities: z.strictObject({
    activeWorkers: z.number().int().nonnegative().optional(),
    executionEnabled: z.boolean().optional(),
    projects: z.array(project).max(128),
    harnesses: z.array(z.strictObject({ id: z.string(), models: z.array(z.string()) })),
  }).optional(),
})
export type Reply = z.infer<typeof reply>

export class PeerError extends Error {
  constructor(readonly status: 'offline' | 'incompatible' | 'revoked') {
    super(`Machine link ${status}`) // i18n-ignore: wire protocol
  }
}

export function origin(endpoint: string): URL {
  const url = URL.parse(endpoint)
  if (!url || url.protocol !== 'https:' || url.origin !== endpoint.replace(/\/$/, '') ||
      !url.port || url.port === '0' || ['0.0.0.0', '[::]'].includes(url.hostname)) {
    throw new Error('Invalid peer HTTPS endpoint') // i18n-ignore: wire protocol
  }
  return url
}

// Large enough for one encoded Git chunk or a full assignment report.
const BULK_LIMIT = 1024 * 1024

async function read(stream: IncomingMessage, limit = 65536): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > limit) throw new Error('Peer message too large') // i18n-ignore: wire protocol
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

// One POST per TLS connection. Both ends derive the same unique challenge,
// so a recorded signature cannot authorize a request on another connection.
function challenge(socket: TLSSocket, body: string): Buffer {
  return Buffer.concat([socket.exportKeyingMaterial(32, 'EXPORTER-AgentKeeper-peer-v1', Buffer.alloc(0)), Buffer.from(body)])
}

export function send(endpoint: string, pin: string, identity: TlsIdentity, request: Message): Promise<Reply> {
  const url = origin(endpoint)
  return new Promise((resolve, reject) => {
    const req = https.request(new URL('/peer', url), {
      method: 'POST', agent: false, minVersion: 'TLSv1.3', // i18n-ignore: wire protocol
      // Self-signed. Authenticate the exact leaf before sending any data.
      rejectUnauthorized: false, signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', Connection: 'close' },
    }, response => {
      const status = response.statusCode
      if (status !== 200) {
        response.resume()
        reject(new PeerError(status === 410 ? 'revoked' : 'incompatible'))
        return
      }
      void read(response, request.method === 'assignment' || request.method === 'git' ? BULK_LIMIT : undefined).then(value => {
        const parsed = reply.safeParse(value)
        if (!parsed.success) throw new PeerError('incompatible')
        resolve(parsed.data)
      }).catch(reject)
    })
    req.on('error', reject)
    req.once('socket', connection => {
      const socket = connection as TLSSocket
      socket.once('secureConnect', () => {
        try {
          if (certificateFingerprint(socket.getPeerCertificate().raw) !== pin) throw new PeerError('incompatible')
          const body = JSON.stringify(request)
          const signature = sign('sha256', challenge(socket, body), identity.key).toString('base64')
          req.end(JSON.stringify({ cert: identity.cert, signature, body }))
        } catch {
          req.destroy(new PeerError('incompatible'))
        }
      })
    })
  })
}

type Handler = (request: Message, source: string, socket: Socket) => Promise<Reply>

export async function listen(endpoint: string, identity: TlsIdentity, handle: Handler): Promise<() => Promise<void>> {
  const url = origin(endpoint)
  const sockets = new Set<Socket>()
  const attempts = new RateLimiter(60, 60_000)
  const server = https.createServer({
    ...identity, minVersion: 'TLSv1.3', handshakeTimeout: 10_000, maxHeaderSize: 8192, // i18n-ignore: wire protocol
  }, async (req, res) => {
    res.setHeader('Connection', 'close') // i18n-ignore: wire protocol
    res.setHeader('Content-Type', 'application/json')
    try {
      if (req.method !== 'POST' || req.url !== '/peer' || req.headers.origin !== undefined ||
          req.headers.host !== url.host || req.headers['content-type'] !== 'application/json' ||
          !attempts.take(req.socket.remoteAddress ?? '')) {
        res.writeHead(403).end()
        return
      }
      const { body, signature, cert } = envelope.parse(await read(req, BULK_LIMIT))
      const source = certificateFingerprint(cert)
      const key = new X509Certificate(cert).publicKey
      if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
          !verify('sha256', challenge(req.socket as TLSSocket, body), key, Buffer.from(signature, 'base64'))) {
        res.writeHead(403).end()
        return
      }
      const request = message.parse(JSON.parse(body))
      if (request.version !== VERSION) {
        res.writeHead(426).end()
        return
      }
      const result = await handle(request, source, req.socket)
      // The limit is for strangers. A linked machine polls each worker and
      // sends one request per Git chunk.
      attempts.refund(req.socket.remoteAddress ?? '')
      if (!res.destroyed) res.end(JSON.stringify(result))
    } catch (error) {
      if (!res.destroyed) res.writeHead(error instanceof PeerError && error.status === 'revoked' ? 410 : 403).end()
    }
  })
  server.maxRequestsPerSocket = 1
  server.maxConnections = 64
  server.on('connection', connection => {
    const socket = connection as Socket
    if ([...sockets].filter(s => s.remoteAddress === socket.remoteAddress).length >= 8) {
      socket.destroy()
      return
    }
    sockets.add(socket)
    const timer = setTimeout(() => socket.destroy(), 20_000)
    socket.once('close', () => { clearTimeout(timer); sockets.delete(socket) })
  })
  await new Promise<void>((resolve, reject) => {
    server.on('error', reject)
    server.listen(Number(url.port), url.hostname.replace(/^\[|\]$/g, ''), resolve)
  })
  return () => new Promise(resolve => {
    server.close(() => resolve())
    for (const socket of sockets) socket.destroy()
  })
}
