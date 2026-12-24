import { kokoroService, kokoroEndpoint } from './voice/kokoro-service'
import { once } from 'node:events'
import type http from 'node:http'
import type { Duplex } from 'node:stream'
import { runtimeInfo } from './runtime/environment'
import { WebSocketServer, type WebSocket } from 'ws'
import type { PermissionMode, RemoteAuditResult, RemoteScope, RemoteToken, RoleEffort } from '../shared/ipc-contract'
import { speakable } from '../shared/speakable'
import { isSubagentProse, liveActivityLabel } from './mobile-timeline'
import { RemoteEndpoint } from './remote/endpoint'
import { RemoteError } from './remote/errors'
import type { ListenerHandlers, RequestContext } from './remote/listener'
import { acceptsProtocol, connectionCapabilities, parseAttachments } from './remote/protocol'
import { remoteService as service } from './remote/service-client'
import { onTokenRevoked, remoteTokens } from './remote/tokens-client'
import { onLocalRuntimeEvent, runtimeModule } from './runtime-link'
import { LOCAL_RUNTIME_ID } from '../shared/runtime-identity'
import type * as ClientFacade from './runtime/client-facade'
import { clientSettings } from './client-settings'
import { t } from './translate'
import { VoiceError } from './voice/registry'

const clientFacade = runtimeModule<typeof ClientFacade>('clientFacade', LOCAL_RUNTIME_ID)
const subscribers = new Map<string, Set<WebSocket>>()

// Reserved subscription topic for clients watching the whole session list
// (e.g. the mobile sessions screen) rather than one conversation's events.
const SESSIONS_TOPIC = '__sessions__'
// Pushes carry the whole snapshot: it is small, and the phone renders it as is.
const HARNESS_UPDATES_TOPIC = '__harness_updates__'

function parseBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      try {
        const body: unknown = JSON.parse(Buffer.concat(chunks).toString())
        resolve(typeof body === 'object' && body !== null ? body as Record<string, unknown> : {})
      } catch { resolve({}) }
    })
    req.on('error', reject)
  })
}

function send(res: http.ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(body)
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

// ─── Routes ─────────────────────────────────────────────────────────────────

interface RouteCall {
  req: http.IncomingMessage
  res: http.ServerResponse
  query: URLSearchParams
  /** Path parameter, as sent. */
  id: string
  body: () => Promise<Record<string, unknown>>
}

interface Route {
  method: string
  path: RegExp
  /** Answers with the returned value as JSON unless it already responded. */
  run: (call: RouteCall) => unknown
  status?: number
}

const ok = { ok: true }

const ROUTES: Route[] = [
  { method: 'GET', path: /^\/api\/voice\/kokoro$/, run: () => kokoroService.status() },
  {
    method: 'POST', path: /^\/api\/voice\/kokoro$/, status: 202,
    run: async ({ body, res }) => {
      const { action } = await body()
      if (action === 'use') {
        const status = await kokoroService.status()
        if (status.busy || status.state !== 'running' || status.message) {
          send(res, 409, { error: t('settings.voice.kokoro.notReady') }); return
        }
        const voice = clientSettings.get().voice
        clientSettings.set({ voice: { ...voice, ttsEngineId: 'kokoro', engines: {
          ...voice.engines, kokoro: { ...voice.engines.kokoro, endpoint: kokoroEndpoint, model: 'kokoro' },
        } } })
        return status
      }
      if (action !== 'setup' && action !== 'start' && action !== 'stop') {
        send(res, 400, { error: 'Invalid Kokoro action' }); return
      }
      // Setup can take minutes; return immediately and let the client poll.
      void kokoroService.action(action)
      return kokoroService.status()
    },
  },
  { method: 'POST', path: /^\/api\/voice\/synthesize$/, run: ({ req, res }) => synthesize(req, res) },
  { method: 'POST', path: /^\/api\/voice\/transcribe$/, run: ({ req, res }) => transcribeUpload(req, res) },
  { method: 'GET', path: /^\/api\/health$/, run: () => ({ ok: true, version: runtimeInfo().version, ...connectionCapabilities() }) },
  { method: 'GET', path: /^\/api\/approvals$/, run: ({ query }) => service.listApprovals(query.get('sessionId')) },
  {
    method: 'POST',
    path: /^\/api\/approvals\/([^/]+)$/,
    run: async ({ id, body }) => service.decideApproval(decodeURIComponent(id), await body(), 'mobile'),
  },
  { method: 'GET', path: /^\/api\/usage\/limits$/, run: ({ query }) => service.getLimits(query.get('refresh')) },
  {
    method: 'GET',
    path: /^\/api\/usage\/summary$/,
    run: ({ query }) => service.getUsage(Number(query.get('rangeDays')), query.get('groupBy')),
  },
  { method: 'GET', path: /^\/api\/harness-updates$/, run: () => service.getHarnessUpdatesState() },
  { method: 'POST', path: /^\/api\/harness-updates\/check$/, run: () => service.checkHarnessUpdates() },
  {
    method: 'POST',
    path: /^\/api\/harness-updates\/([^/]+)\/update$/,
    status: 202,
    run: ({ id }) => service.beginHarnessUpdate(decodeURIComponent(id)),
  },
  { method: 'GET', path: /^\/api\/settings$/, run: () => service.publicSettings() },
  {
    method: 'GET',
    path: /^\/api\/new-session\/options$/,
    run: ({ query }) => service.getNewSessionOptions(query.get('projectPath')),
  },
  {
    method: 'GET',
    path: /^\/api\/invocables$/,
    run: ({ query }) => service.listProjectInvocables(query.get('projectPath') || null, query.get('harnessId')),
  },
  { method: 'GET', path: /^\/api\/sessions$/, run: () => service.listSessions() },
  {
    method: 'POST',
    path: /^\/api\/sessions$/,
    run: async ({ body: read }) => {
      const body = await read()
      return service.createSession({
        projectPath: text(body.projectPath) ?? '',
        prompt: text(body.prompt) ?? '',
        useWorktree: body.useWorktree === true,
        branch: text(body.branch),
        model: text(body.model),
        harnessId: text(body.harnessId),
        effort: text(body.effort) as RoleEffort | undefined,
        permissionMode: text(body.permissionMode) as PermissionMode | undefined,
        roleId: text(body.roleId),
        agencyKey: text(body.agencyKey),
        attachments: parseAttachments(body.attachments),
      })
    },
  },
  { method: 'GET', path: /^\/api\/sessions\/([^/]+)$/, run: ({ id }) => service.getSessionDetail(id) },
  { method: 'DELETE', path: /^\/api\/sessions\/([^/]+)$/, run: async ({ id }) => { await service.deleteSession(id); return ok } },
  {
    method: 'GET',
    path: /^\/api\/sessions\/([^/]+)\/events$/,
    run: ({ id, query }) => service.readTranscriptPage(id, { limit: Number(query.get('limit')), before: query.get('before') }),
  },
  { method: 'GET', path: /^\/api\/sessions\/([^/]+)\/plan$/, run: ({ id }) => service.getSessionPlan(id) },
  { method: 'GET', path: /^\/api\/sessions\/([^/]+)\/commands$/, run: ({ id }) => service.listSessionCommands(id) },
  { method: 'GET', path: /^\/api\/sessions\/([^/]+)\/invocables$/, run: ({ id }) => service.listSessionInvocables(id) },
  {
    method: 'POST',
    path: /^\/api\/sessions\/([^/]+)\/target$/,
    run: async ({ id, body }) => service.switchSessionTarget(id, await body()),
  },
  {
    method: 'POST',
    path: /^\/api\/sessions\/([^/]+)\/input$/,
    run: async ({ id, body: read }) => {
      const body = await read()
      await service.sendSessionInput(id, {
        text: text(body.text) ?? '',
        attachments: parseAttachments(body.attachments),
        delivery: body.delivery,
      })
      return ok
    },
  },
  { method: 'POST', path: /^\/api\/sessions\/([^/]+)\/interrupt$/, run: async ({ id }) => { await service.stopSession(id); return ok } },
  { method: 'GET', path: /^\/api\/sessions\/([^/]+)\/queue$/, run: ({ id }) => service.listSessionQueue(id) },
  {
    method: 'POST',
    path: /^\/api\/sessions\/([^/]+)\/queue\/send-now$/,
    run: async ({ id }) => { await service.sendSessionQueueNow(id); return ok },
  },
  {
    method: 'DELETE',
    path: /^\/api\/queue\/([^/]+)$/,
    run: async ({ id }) => { await service.removeQueuedMessage(decodeURIComponent(id)); return ok },
  },
  {
    method: 'PATCH',
    path: /^\/api\/queue\/([^/]+)$/,
    run: async ({ id, body }) => { await service.updateQueuedMessage(decodeURIComponent(id), (await body()).text); return ok },
  },
  {
    method: 'POST',
    path: /^\/api\/agents\/([^/]+)\/usage-limit\/continue$/,
    run: async ({ id }) => { await service.continueUsageLimit(decodeURIComponent(id)); return ok },
  },
  {
    method: 'PUT',
    path: /^\/api\/agents\/([^/]+)\/usage-limit\/auto-continue$/,
    run: async ({ id, body }) => service.setAutoContinue(decodeURIComponent(id), (await body()).enabled),
  },
]

async function synthesize(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  try {
    const data: Buffer[] = []
    let length = 0
    for await (const part of req) {
      if ((length += part.length) > 16384) {
        send(res, 413, { error: 'Text too long' })
        return
      }
      data.push(part)
    }
    const { text: spoken } = JSON.parse(Buffer.concat(data).toString())
    if (typeof spoken !== 'string' || !spoken.trim() || spoken.length > 4000) throw Error()
    const { registry } = await import('./voice')
    const { engine, cfg } = await registry.resolve('tts', clientSettings.get().voice)
    if (engine.descriptor.runsIn === 'renderer') {
      send(res, 400, { error: 'Choose a server speech engine on the desktop.' })
      return
    }
    for await (const chunk of engine.synthesize(spoken, { ...cfg, signal: controller.signal })) {
      if (!res.headersSent) res.setHeader('Content-Type', chunk.mime)
      if (!res.write(Buffer.from(chunk.bytes))) await once(res, 'drain', { signal: controller.signal })
    }
    res.end()
  } catch (err) {
    if (res.headersSent) res.destroy()
    else if (!res.destroyed)
      send(res, 400, { error: err instanceof VoiceError ? err.message : t('errors.voice.synthesisFailed') })
  }
}

async function transcribeUpload(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 9600000) {
        send(res, 413, { error: 'Recording too long' })
        return
      }
      chunks.push(chunk)
    }
    const { transcribe } = await import('./voice')
    send(res, 200, await transcribe(new Uint8Array(Buffer.concat(chunks)).buffer, controller.signal))
  } catch (err) {
    if (!res.destroyed)
      send(res, 400, {
        error: err instanceof VoiceError ? err.message : t('errors.voice.transcriptionFailed'),
      })
  }
}

// ─── Requests ───────────────────────────────────────────────────────────────

function requiredScope(method: string | undefined): RemoteScope {
  return method === 'GET' ? 'read' : 'control'
}

function auditResult(status: number): RemoteAuditResult {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'denied'
  return status >= 400 ? 'error' : 'ok'
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse, context: RequestContext): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const action = `${req.method} ${url.pathname}`
  const token = await remoteTokens.authenticate(req.headers.authorization, 'mobile')
  res.once('close', () => void remoteTokens.recordAudit({
    tokenId: token?.id ?? null, client: 'mobile', action, result: auditResult(res.statusCode), address: context.clientAddress,
  }).catch((error: unknown) => console.warn('[mobile-server] audit failed:', error)))
  console.log(`[mobile-server] ${action}`)
  if (!token) {
    console.warn(`[mobile-server] 401 unauthorized: ${action}`)
    send(res, 401, { error: 'unauthorized' })
    return
  }
  if (!acceptsProtocol(typeof req.headers['x-agentkeeper-protocol'] === 'string' ? req.headers['x-agentkeeper-protocol'] : req.headers['x-agentkeeper-protocol'] ? '' : undefined)) {
    send(res, 426, { error: 'incompatible_protocol', ...connectionCapabilities() })
    return
  }
  if (!token.scopes.includes(requiredScope(req.method))) {
    send(res, 403, { error: 'This device has read-only access.' })
    return
  }
  for (const route of ROUTES) {
    const match = route.method === req.method ? route.path.exec(url.pathname) : null
    if (!match) continue
    const result = await route.run({ req, res, query: url.searchParams, id: match[1] ?? '', body: () => parseBody(req) })
    if (!res.headersSent && !res.destroyed) send(res, route.status ?? 200, result)
    return
  }
  send(res, 404, { error: 'not found' })
}

const wss = new WebSocketServer({ noServer: true })
const tokenBySocket = new WeakMap<WebSocket, string>()

function acceptSocket(ws: WebSocket, token: RemoteToken): void {
  tokenBySocket.set(ws, token.id)
  ws.on('error', (error) => console.warn('[mobile-server] ws error:', error.message))
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(String(data)) as { type?: string; sessionId?: string }
      if (msg.type === 'subscribe' && msg.sessionId) {
        void subscribe(ws, msg.sessionId).catch((error: unknown) => console.warn('[mobile-server] subscribe failed:', error))
      }
    } catch (err) {
      console.warn('[mobile-server] ws malformed message:', err)
    }
  })
  ws.on('close', () => {
    for (const [topic, set] of subscribers) {
      set.delete(ws)
      if (set.size === 0) subscribers.delete(topic)
    }
  })
}

async function subscribe(ws: WebSocket, topic: string): Promise<void> {
  let set = subscribers.get(topic)
  if (!set) {
    set = new Set()
    subscribers.set(topic, set)
  }
  set.add(ws)
  if (topic === SESSIONS_TOPIC) return
  if (topic === HARNESS_UPDATES_TOPIC) {
    const snapshot = await service.getHarnessUpdatesState()
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'harness-updates', ...snapshot }))
    return
  }
  // Replay buffered events for any currently-active agents in this session
  for (const session of await clientFacade.activeSessionEvents(topic)) {
    for (const message of session.events) {
      if (ws.readyState !== ws.OPEN) return
      if (isSubagentProse(message)) continue
      ws.send(JSON.stringify({ sessionId: session.sessionLocalId, agentLocalId: session.agentLocalId, message }))
    }
  }
}

const handlers: ListenerHandlers = {
  request(req, res, context) {
    void handleRequest(req, res, context).catch((error: unknown) => {
      const refused = error instanceof RemoteError
      if (!refused) console.error(`[mobile-server] ${req.method} ${req.url?.split('?')[0]} failed:`, error)
      if (res.headersSent || res.destroyed) { res.destroy(); return }
      send(res, refused ? error.status : 500, { error: error instanceof Error ? error.message : String(error) })
    })
  },
  upgrade(req, socket, head, context) {
    // Not parsed with URL, which throws on paths like `//`.
    if (req.url?.split('?')[0] !== '/ws') { socket.destroy(); return }
    void upgradeSocket(req, socket, head, context).catch((error: unknown) => {
      console.error('[mobile-server] ws upgrade failed:', error)
      socket.destroy()
    })
  },
}

async function upgradeSocket(req: http.IncomingMessage, socket: Duplex, head: Buffer, context: RequestContext): Promise<void> {
  const token = await remoteTokens.authenticate(req.headers.authorization, 'mobile')
  const requestedProtocol = req.headers['x-agentkeeper-protocol']
  const compatible = acceptsProtocol(typeof requestedProtocol === 'string' ? requestedProtocol : requestedProtocol ? '' : undefined)
  const allowed = token?.scopes.includes('read') === true && compatible
  void remoteTokens.recordAudit({
    tokenId: token?.id ?? null,
    client: 'mobile',
    action: 'WS /ws', // i18n-ignore: wire protocol
    result: !token ? 'unauthorized' : allowed ? 'ok' : 'denied',
    address: context.clientAddress,
  }).catch((error: unknown) => console.warn('[mobile-server] audit failed:', error))
  if (!token || !allowed) {
    console.warn('[mobile-server] ws upgrade refused')
    socket.write(`HTTP/1.1 ${!token ? '401 Unauthorized' : !compatible ? '426 Upgrade Required' : '403 Forbidden'}\r\n\r\n`) // i18n-ignore: protocol
    socket.destroy()
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => acceptSocket(ws, token))
}

onTokenRevoked((tokenId) => {
  for (const ws of wss.clients) if (tokenBySocket.get(ws) === tokenId) ws.terminate()
})

let heartbeat: ReturnType<typeof setInterval> | null = null

export const mobileEndpoint = new RemoteEndpoint({
  client: 'mobile',
  handlers,
  // Plain HTTP stays available until every paired phone runs a build that can
  // pin certificates; settings show a warning while it is in use.
  listenerOptions: { allowInsecureLan: true, allowAnyHost: true },
  onStop: () => {
    for (const ws of wss.clients) ws.terminate()
  },
})

// ─── Pushes ─────────────────────────────────────────────────────────────────

function publish(topic: string, payload: string): void {
  for (const ws of subscribers.get(topic) ?? []) if (ws.readyState === ws.OPEN) ws.send(payload)
}

let sessionsChangedTimer: ReturnType<typeof setTimeout> | null = null

// Status updates fire many times per running turn; coalesce them into one
// list-refresh ping so the phone reloads at most ~5x/sec.
function scheduleSessionsChanged(): void {
  if (sessionsChangedTimer) return
  sessionsChangedTimer = setTimeout(() => {
    sessionsChangedTimer = null
    publish(SESSIONS_TOPIC, JSON.stringify({ type: 'sessions-changed' }))
  }, 200)
}

export function notifyMobileSubscribers(sessionId: string, event: unknown): void {
  if (!subscribers.has(sessionId) || isSubagentProse((event as { message?: unknown } | null)?.message)) return
  const message = (
    event as { message?: { type?: string; parent_tool_use_id?: string; message?: { content?: unknown } } }
  )?.message
  const content = message?.message?.content
  const speech =
    message?.type === 'assistant' && !message.parent_tool_use_id && Array.isArray(content)
      ? speakable({ kind: 'assistant', content })
      : []
  publish(sessionId, JSON.stringify(speech.length ? { ...(event as object), speakable: speech } : event))
  // Live tool calls carry no prose, so the phone would show nothing while an
  // agent works; a one-line label stands in until the turn's history reloads.
  const live = event as { agentLocalId?: string; message?: unknown } | null
  const activity = live && 'message' in live ? liveActivityLabel(t, live.message) : null
  if (activity) publish(sessionId, JSON.stringify({ type: 'activity', sessionId, agentLocalId: live?.agentLocalId ?? null, label: activity }))
}

/** Connects session events to the sockets; call once at startup. */
export function startMobilePushes(): void {
  if (heartbeat) return
  onLocalRuntimeEvent((event) => {
    if (event.topic === 'mobile.push') notifyMobileSubscribers(event.payload.sessionId, event.payload.event)
    else if (event.topic === 'mobile.sessionsChanged') scheduleSessionsChanged()
    else if (event.topic === 'harnessUpdates.state') publish(HARNESS_UPDATES_TOPIC, JSON.stringify({ type: 'harness-updates', ...event.payload }))
  })
  heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const tokenId = tokenBySocket.get(ws)
      // Revocation closes sockets at once; this catches tokens that expire.
      if (!tokenId) { ws.terminate(); continue }
      void remoteTokens.isTokenLive(tokenId).then((live) => { if (live) ws.ping(); else ws.terminate() }, () => ws.ping())
    }
  }, 30_000)
}
