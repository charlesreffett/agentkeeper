import {once} from 'node:events'
import {speakable} from '../shared/speakable'
import http from 'node:http'
import { app } from 'electron'
import crypto from 'node:crypto'
import { WebSocketServer } from 'ws'
import type { WebSocket } from 'ws'
import * as sessionRegistry from './session-registry'
import { contextText } from '../shared/session-context'
import { composeHistory } from '../shared/transcript-history'
import { previewContext, setModel, sendInput, steerInput, interruptSession, listUsageLimitHolds, setUsageLimitAutoContinue, continueAfterUsageLimit, listQueued, removeQueued, updateQueued, sendQueuedNow, setMobileEventNotifier, setMobileSessionsNotifier, getActiveSessionsBySessionLocalId, startSession } from './agent'
import { readAgentEvents } from '../shared/transcript-history'
import { readSession } from './sessions'
import { buildMobileTimeline, liveActivityLabel } from './mobile-timeline'
import { t } from './i18n'
import { getUsageSummary } from './usage/summary'
import { getUsageLimits } from './usage/limits'
import { listCommands } from './commands'
import { listInvocables } from './invocables'
import { settingsStore } from './settings'
import { VoiceError } from './voice/registry'
import { startAgency, generateAndPersistSessionTitle } from './orchestrator'
import { listRoles } from './roles'
import { getPlan, removeSessionFromPlans } from './plans'
import { sessionActivity } from './plan-orchestration'
import { listAgencies } from './agencies'
import { createWorktree } from './worktrees'
import { recentProjectsStore } from './store'
import { getAvailableModels, getDefaultModel } from './models'
import { getPermissionModes } from './permission-modes'
import { getCapabilities } from './capabilities'
import { approvalBroker } from './approvals'
import { harnessRegistry, getHarness } from './harness/index'
import { checkHarnessUpdates, getHarnessUpdatesState, subscribeHarnessUpdates, updateHarness } from './harness-updates'
import { isOfferedPermissionMode, type AvailableModel } from '../shared/ipc-contract'
import type { UsageGroupBy, UsageRangeDays, UsageLimitHold, AppSettings, Attachment, StartSessionParams, AgencyScope, RoleEffort, PermissionMode } from '../shared/ipc-contract'

const USAGE_RANGES: UsageRangeDays[] = [1, 7, 30, 90, 365]
const USAGE_GROUPS: UsageGroupBy[] = ['model', 'harness', 'project', 'source', 'role', 'agency']

/** Validate a client-supplied attachments array down to well-formed entries. */
function parseAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return []
  const out: Attachment[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const a = item as Record<string, unknown>
    if (typeof a.name !== 'string' || typeof a.mimeType !== 'string' || typeof a.content !== 'string') continue
    out.push({ name: a.name, mimeType: a.mimeType, content: a.content })
  }
  return out
}

function pendingApprovalCounts(): Map<string, number> {
  const counts = new Map<string, number>()
  for (const approval of approvalBroker.listPending()) {
    counts.set(approval.sessionLocalId, (counts.get(approval.sessionLocalId) ?? 0) + 1)
  }
  return counts
}

function holdsBySession(): Map<string, UsageLimitHold[]> {
  const out = new Map<string, UsageLimitHold[]>()
  for (const hold of listUsageLimitHolds()) {
    const list = out.get(hold.sessionId) ?? []
    list.push(hold)
    out.set(hold.sessionId, list)
  }
  return out
}

function mobileModel(m: AvailableModel) {
  return { value: m.value, label: m.label, effortLevels: m.effortLevels ?? [], defaultEffort: m.defaultEffort ?? null }
}

// Every harness ships with its own models and capabilities so the phone can
// switch harness from cached options without another round trip.
async function listHarnessOptions(lastUsedModels: Record<string, string> | undefined): Promise<unknown[]> {
  return Promise.all(harnessRegistry.list().map(async (adapter) => {
    const availability = await adapter.probeAvailability()
    const capabilities = await getCapabilities(adapter.id)
    const models = availability.available
      ? (await getAvailableModels(adapter.id)).models.map(mobileModel)
      : []
    return {
      id: adapter.id,
      name: adapter.name,
      available: availability.available,
      unavailableReason: availability.reason ?? null,
      effort: capabilities.effort,
      permissionModes: capabilities.permissionModes,
      permissionModeOptions: (await getPermissionModes(adapter.id)).filter(isOfferedPermissionMode).map((m) => ({ value: m.value, label: m.label, isDefault: m.isDefault ?? false })),
      agencies: capabilities.agencies,
      models,
      defaultModel: lastUsedModels?.[adapter.id] ?? (availability.available ? await getDefaultModel(adapter.id) : 'default'),
    }
  }))
}

const subscribers = new Map<string, Set<WebSocket>>()

// Reserved subscription topic for clients watching the whole session list
// (e.g. the mobile sessions screen) rather than one conversation's events.
const SESSIONS_TOPIC = '__sessions__'
// Pushes carry the whole snapshot: it is small, and the phone renders it as is.
const HARNESS_UPDATES_TOPIC = '__harness_updates__'

function checkAuth(req: http.IncomingMessage, secretKey: string): boolean {
  const header = req.headers['authorization'] ?? ''
  const provided = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!provided || !secretKey) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(secretKey))
  } catch {
    return false
  }
}

function parseBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', chunk => { body += String(chunk) })
    req.on('end', () => {
      try { resolve(JSON.parse(body) as Record<string, unknown>) } catch { resolve({}) }
    })
    req.on('error', reject)
  })
}

function send(res: http.ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(body)
}

/**
 * Resolve a mobile-supplied id to a registry Session. The id may be a session
 * localId, an sdkSessionId, or an agent localId (agency agents differ from the
 * session localId) — try each in turn.
 */
function resolveSession(id: string): ReturnType<typeof sessionRegistry.getSession> {
  const direct = sessionRegistry.getSession(id)
  if (direct) return direct
  const bySdk = sessionRegistry.getSessionBySdkId(id)
  if (bySdk) return bySdk
  const agent = sessionRegistry.getAgent(id)
  if (agent) return sessionRegistry.getSession(agent.sessionLocalId)
  return null
}

export function startMobileServer(port: number, secretKey: string): http.Server {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://localhost:${port}`)
    console.log(`[mobile-server] ${req.method} ${reqUrl.pathname}`)
    if (!checkAuth(req, secretKey)) {
      console.warn(`[mobile-server] 401 unauthorized: ${req.method} ${reqUrl.pathname}`)
      send(res, 401, { error: 'unauthorized' })
      return
    }

    const url = reqUrl
    const pathname = url.pathname

    if (req.method === 'POST' && pathname === '/api/voice/synthesize') {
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
        const { text } = JSON.parse(Buffer.concat(data).toString())
        if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw Error()
        const { registry } = await import('./voice')
        const { engine, cfg } = await registry.resolve('tts', settingsStore.get().voice)
        if (engine.descriptor.runsIn === 'renderer') {
          send(res, 400, { error: 'Choose a server speech engine on the desktop.' })
          return
        }
        for await (const chunk of engine.synthesize(text, { ...cfg, signal: controller.signal })) {
          if (!res.headersSent) res.setHeader('Content-Type', chunk.mime)
          if (!res.write(Buffer.from(chunk.bytes))) await once(res, 'drain', { signal: controller.signal })
        }
        res.end()
      } catch (err) {
        if (res.headersSent) res.destroy()
        else if (!res.destroyed)
          send(res, 400, { error: err instanceof VoiceError ? err.message : t('errors.voice.synthesisFailed') })
      }
      return
    }
    if (req.method === 'POST' && pathname === '/api/voice/transcribe') {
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
      return
    }
    if (req.method === 'GET' && pathname === '/api/health') {
      send(res, 200, { ok: true, version: app.getVersion() })
      return
    }

    if (req.method === 'GET' && pathname === '/api/sessions') {
      const holds = holdsBySession()
      const approvals = pendingApprovalCounts()
      send(res, 200, sessionRegistry.listAllSessions().map((session) => ({
        ...session,
        usageLimitHolds: holds.get(session.localId) ?? [],
        pendingApprovals: approvals.get(session.localId) ?? 0,
      })))
      return
    }

    if (req.method === 'GET' && pathname === '/api/approvals') {
      const sessionId = url.searchParams.get('sessionId')
      const session = sessionId ? resolveSession(sessionId) : null
      if (sessionId && !session) { send(res, 404, { error: 'not found' }); return }
      send(res, 200, approvalBroker.listPending(session ? { sessionLocalId: session.localId } : {}))
      return
    }

    const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/)
    if (approvalMatch && req.method === 'POST') {
      const body = await parseBody(req)
      if (typeof body.optionId !== 'string') { send(res, 400, { error: 'optionId required' }); return }
      const message = typeof body.message === 'string' && body.message.trim() ? body.message.trim() : undefined
      try {
        const decided = approvalBroker.decide(decodeURIComponent(approvalMatch[1]!), body.optionId, 'mobile', message)
        // Someone else (desktop, a timeout) answered first.
        if (!decided) { send(res, 409, { error: 'approval is no longer pending' }); return }
        send(res, 200, decided)
      } catch (err) {
        send(res, 409, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    if (req.method === 'GET' && pathname === '/api/usage/limits') {
      const refresh = url.searchParams.get('refresh')
      send(res, 200, await getUsageLimits(refresh === 'force' || refresh === 'ifStale' ? refresh : 'cached'))
      return
    }

    // Chart series are dropped: the phone shows totals and ranked rows only.
    if (req.method === 'GET' && pathname === '/api/usage/summary') {
      const rangeDays = Number(url.searchParams.get('rangeDays')) as UsageRangeDays
      const groupBy = url.searchParams.get('groupBy') as UsageGroupBy
      if (!USAGE_RANGES.includes(rangeDays) || !USAGE_GROUPS.includes(groupBy)) {
        send(res, 400, { error: 'rangeDays and groupBy required' })
        return
      }
      const { series: _series, ...summary } = getUsageSummary({ rangeDays, groupBy, projectPath: null })
      send(res, 200, summary)
      return
    }

    if (req.method === 'GET' && pathname === '/api/harness-updates') {
      send(res, 200, getHarnessUpdatesState())
      return
    }

    if (req.method === 'POST' && pathname === '/api/harness-updates/check') {
      send(res, 200, await checkHarnessUpdates())
      return
    }

    // Updates can outlast any reasonable HTTP timeout, so the phone gets an
    // immediate answer and follows progress on the harness-updates topic.
    const harnessUpdateMatch = pathname.match(/^\/api\/harness-updates\/([^/]+)\/update$/)
    if (harnessUpdateMatch && req.method === 'POST') {
      const harnessId = decodeURIComponent(harnessUpdateMatch[1]!)
      const state = getHarnessUpdatesState().harnesses.find((h) => h.harnessId === harnessId)
      if (!state) { send(res, 400, { error: `Unknown harness: ${harnessId}` }); return }
      if (!state.canUpdate) {
        send(res, 400, { error: state.updateCommand
          ? `${state.harnessName} can't be updated from AgentKeeper. Run \`${state.updateCommand}\` on the desktop.`
          : `${state.harnessName} was installed by a tool AgentKeeper doesn't recognize.` })
        return
      }
      if (state.activity === 'updating') { send(res, 409, { error: `${state.harnessName} is already updating.` }); return }
      void updateHarness(harnessId).catch((error) => console.warn(`[mobile-server] ${harnessId} update failed:`, error))
      send(res, 202, { ...state, activity: 'updating' })
      return
    }

    if (req.method === 'GET' && pathname === '/api/settings') {
      const { mobileServer: _ms, ...safe } = settingsStore.get()
      send(res, 200, safe)
      return
    }

    // Options for the new-session form. Without ?projectPath the response omits
    // roles/agencies (those are per-project); with it they're included.
    if (req.method === 'GET' && pathname === '/api/new-session/options') {
      const settings = settingsStore.get()
      const projectPath = url.searchParams.get('projectPath')
      const availableModels = await getAvailableModels()
      const payload: Record<string, unknown> = {
        projects: recentProjectsStore.list(),
        focusedProjectPath: recentProjectsStore.getFocused(),
        models: availableModels.models.map(mobileModel),
        defaultModel: settings.lastUsedModels?.[settings.harnessId ?? ''] ?? settings.defaultModel,
        defaultEffort: settings.defaultEffort,
        defaultUseWorktree: settings.defaultUseWorktree,
        // Pre-per-model iOS builds read one list; give them the default model's.
        efforts: (availableModels.models.find((m) => m.isDefault) ?? availableModels.models[0])?.effortLevels ?? [],
        // Pre-per-harness iOS builds read one list; give them the default harness's.
        permissionModes: (await getPermissionModes()).filter(isOfferedPermissionMode).map((m) => m.value),
        harnesses: await listHarnessOptions(settings.lastUsedModels),
        defaultHarnessId: getHarness().id,
      }
      if (projectPath) {
        payload.roles = await listRoles(projectPath)
        payload.agencies = await listAgencies(projectPath)
        payload.commands = await listCommands(projectPath)
      }
      send(res, 200, payload)
      return
    }

    if (req.method === 'POST' && pathname === '/api/sessions') {
      const body = await parseBody(req)
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : ''
      // Slash commands and skills are resolved for the session's harness when
      // the prompt reaches the agent, exactly as on desktop.
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
      if (!projectPath) { send(res, 400, { error: 'projectPath required' }); return }
      if (!prompt) { send(res, 400, { error: 'prompt required' }); return }
      const useWorktree = body.useWorktree === true
      const branch = typeof body.branch === 'string' ? body.branch.trim() : ''
      const model = typeof body.model === 'string' && body.model ? body.model : undefined
      const attachments = parseAttachments(body.attachments)
      const harnessId = typeof body.harnessId === 'string' && body.harnessId ? body.harnessId : undefined
      if (harnessId) {
        const adapter = harnessRegistry.get(harnessId)
        if (!adapter) { send(res, 400, { error: `Unknown harness: ${harnessId}` }); return }
        const availability = await adapter.probeAvailability()
        if (!availability.available) {
          send(res, 400, { error: availability.reason ?? `${adapter.name} is not available on this computer.` })
          return
        }
      }

      try {
        const agencyKey = typeof body.agencyKey === 'string' ? body.agencyKey : ''
        if (agencyKey) {
          const sep = agencyKey.indexOf(':')
          const agencyScope = agencyKey.slice(0, sep) as AgencyScope
          const agencyId = agencyKey.slice(sep + 1)
          const instance = await startAgency({
            projectPath,
            agencyId,
            agencyScope,
            initialPrompt: prompt,
            useWorktree,
            ...(useWorktree && branch ? { branch } : {}),
            ...(model ? { model } : {}),
          })
          send(res, 200, { sessionId: instance.instanceId })
          return
        }

        const roleId = typeof body.roleId === 'string' ? body.roleId : ''
        const effort = typeof body.effort === 'string' ? (body.effort as RoleEffort) : undefined
        const permissionMode = typeof body.permissionMode === 'string'
          ? (body.permissionMode as PermissionMode)
          : undefined
        const role = roleId
          ? (await listRoles(projectPath)).find((r) => r.id === roleId) ?? null
          : null

        let worktreePath: string | undefined
        if (useWorktree && branch) {
          const wt = await createWorktree(projectPath, { branchRequest: branch })
          worktreePath = wt.path
        }

        const params: StartSessionParams = {
          projectPath,
          ...(worktreePath ? { worktreePath } : {}),
          ...(role?.systemPrompt ? { systemPromptAppend: role.systemPrompt } : {}),
          initialPrompt: prompt,
          ...(model ? { model } : {}),
          ...(harnessId ? { harnessId } : {}),
          ...(effort ? { effort } : {}),
          ...(permissionMode ? { permissionMode } : {}),
          ...(role?.name ? { roleName: role.name } : {}),
          ...(role?.id ? { roleId: role.id } : {}),
          ...(attachments.length ? { initialAttachments: attachments } : {}),
        }
        const agentLocalId = await startSession(params)
        void generateAndPersistSessionTitle(agentLocalId, prompt)
        send(res, 200, { sessionId: agentLocalId })
      } catch (err) {
        console.error('[mobile-server] create session failed:', err)
        send(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/)
    if (sessionMatch && req.method === 'GET') {
      const id = sessionMatch[1]!
      const session = resolveSession(id)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      const agents = sessionRegistry.listAgentsBySession(session.localId)
      const usageLimitHolds = holdsBySession().get(session.localId) ?? []
      send(res, 200, { ...session, agents, usageLimitHolds, supportsHandoff: true })
      return
    }

    if (sessionMatch && req.method === 'DELETE') {
      const session = resolveSession(sessionMatch[1]!)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      if (getActiveSessionsBySessionLocalId(session.localId).length > 0) {
        send(res, 409, { error: 'session is running — stop it before deleting' })
        return
      }
      await removeSessionFromPlans(session.projectPath, session.localId).catch(() => {})
      await sessionRegistry.deleteSession(session.localId)
      send(res, 200, { ok: true })
      return
    }

    const eventsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/events$/)
    if (eventsMatch && req.method === 'GET') {
      const id = eventsMatch[1]!
      const session = resolveSession(id)
      if (!session) {
        const all = sessionRegistry.listAllSessions()
        console.warn(`[mobile-server] events: session ${id} not resolved. registry has ${all.length} sessions: ${all.slice(0, 10).map(s => s.localId).join(', ')}`)
        send(res, 404, { error: 'not found' })
        return
      }
      const agents = sessionRegistry.listAgentsBySession(session.localId)
      const entry = agents.find(a => a.handoff?.solo) ?? agents.find(a => a.isEntryPoint) ?? agents[0]
      console.log(`[mobile-server] events: reqId=${id} resolved=${session.localId} agents=${agents.length} entry=${entry?.localId ?? 'none'} sdkSessionId=${entry?.sdkSessionId ?? 'none'} project=${session.projectPath} harness=${session.harnessId}`)
      if (!entry?.sdkSessionId && !entry?.transcriptHistory) {
        console.warn(`[mobile-server] events: no sdkSessionId for session ${id} — returning []`)
        send(res, 200, [])
        return
      }
      const timeline = await readAgentEvents({ ...entry, harnessId: entry.harnessId ?? session.harnessId }, session.worktreePath ?? session.projectPath, readSession)
      const rawCount = timeline.length
      // Prose plus one collapsed entry per run of tool calls, oldest first.
      // Pagination walks this list from the tail backwards: `before` is a uuid
      // cursor, `limit` the page size.
      const filtered = buildMobileTimeline(t, timeline, id, entry.localId)
      const limitParam = Number(url.searchParams.get('limit'))
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 25
      const before = url.searchParams.get('before')
      let endIdx = filtered.length
      if (before) {
        const idx = filtered.findIndex(e => e.uuid === before)
        if (idx >= 0) endIdx = idx // exclusive: page is the events strictly before the cursor
      }
      const startIdx = Math.max(0, endIdx - limit)
      const events = filtered.slice(startIdx, endIdx)
      console.log(`[mobile-server] events: rawEvents=${rawCount} filtered=${filtered.length} limit=${limit} before=${before ?? 'none'} window=[${startIdx},${endIdx}) returned=${events.length}`)
      send(res, 200, events)
      return
    }

    // The agent's own todo list plus, when the session is a job of a plan, that
    // plan's steps and the job's latest progress and push review.
    const planMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/plan$/)
    if (planMatch && req.method === 'GET') {
      const session = resolveSession(planMatch[1]!)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      const activity = sessionActivity(session.localId)
      const plan = activity.planId && session.projectPath
        ? await getPlan(session.projectPath, activity.planId)
        : null
      const latestReview = activity.reviews[0] ?? null
      send(res, 200, {
        todos: session.planState ?? [],
        plan: plan
          ? {
              id: plan.id,
              planRef: plan.planRef ?? null,
              title: plan.title,
              status: plan.status,
              steps: plan.steps.map((step) => ({ id: step.id, title: step.title, status: step.status })),
            }
          : null,
        progress: activity.progress.slice(0, 10).map((p) => ({
          id: p.id, state: p.state, note: p.note, stepId: p.stepId, createdAt: p.createdAt,
        })),
        latestReview: latestReview
          ? {
              verdict: latestReview.verdict,
              summary: latestReview.summary,
              findings: latestReview.findings.length,
              createdAt: latestReview.createdAt,
            }
          : null,
      })
      return
    }

    const commandsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/commands$/)
    if (commandsMatch && req.method === 'GET') {
      const id = commandsMatch[1]!
      const session = resolveSession(id)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      send(res, 200, await listCommands(session.projectPath))
      return
    }

    // The composer's `/` menu for one harness: commands plus skills, named the
    // way prepareInput expects when the prompt reaches the agent.
    const invocablesMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/invocables$/)
    if (invocablesMatch && req.method === 'GET') {
      const session = resolveSession(invocablesMatch[1]!)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      send(res, 200, await listInvocables(session.projectPath, session.harnessId ?? getHarness().id))
      return
    }

    if (req.method === 'GET' && pathname === '/api/invocables') {
      const projectPath = url.searchParams.get('projectPath') || null
      const harnessId = url.searchParams.get('harnessId') || getHarness().id
      if (!harnessRegistry.get(harnessId)) { send(res, 400, { error: `Unknown harness: ${harnessId}` }); return }
      send(res, 200, await listInvocables(projectPath, harnessId))
      return
    }

    const targetMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/target$/)
    if (targetMatch && req.method === 'POST') {
      const session = resolveSession(targetMatch[1]!)
      if (!session) { send(res, 404, { error: 'Session not found' }); return }
      const { harnessId, model, revision } = await parseBody(req)
      if (typeof harnessId !== 'string' || !harnessRegistry.get(harnessId) || typeof model !== 'string' || !model) {
        send(res, 400, { error: 'Choose an available harness and model.' })
        return
      }
      const id = targetMatch[1]!
      const agent = sessionRegistry.getAgent(id)
      if (!agent || agent.sessionLocalId !== session.localId) { send(res, 400, { error: 'Select a session agent.' }); return }
      const p = await previewContext(id, harnessId, model)
      if (revision === undefined) {
        send(res, 200, { revision: p.revision, agencyMode: p.agencyMode, role: p.role, harnessId, model, permission: p.permission, held: p.held,
          history: composeHistory(p.objective, p.recent, contextText(p.notes)), missing: p.missing, search: p.notes.search,
          images: p.images.filter(i => p.notes.images.includes(i.digest)).map(i => i.name),
          imageInput: p.imageInput, pendingImages: p.pendingImages.length })
        return
      }
      if (revision !== p.revision) { send(res, 409, { error: 'Session changed. Review the target again.' }); return }
      try {
        const result = await setModel(id, model, harnessId, { ...p.notes, revision })
        send(res, result.ok ? 200 : 409, result.ok ? result : { error: result.message })
      } catch (error) {
        send(res, 409, { error: error instanceof Error ? error.message : String(error) })
      }
      return
    }

    const inputMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/input$/)
    if (inputMatch && req.method === 'POST') {
      const id = inputMatch[1]!
      const body = await parseBody(req)
      const text = typeof body.text === 'string' ? body.text : ''
      const attachments = parseAttachments(body.attachments)
      const delivery = body.delivery === undefined ? 'queue' : body.delivery
      if (!text && attachments.length === 0) { send(res, 400, { error: 'text or attachments required' }); return }
      if (delivery !== 'queue' && delivery !== 'steer') { send(res, 400, { error: 'delivery must be queue or steer' }); return }
      const session = resolveSession(id)
      const agents = session ? sessionRegistry.listAgentsBySession(session.localId) : []
      const entry = agents.find(a => a.handoff?.solo) ?? agents.find(a => a.isEntryPoint) ?? agents[0]
      if (!entry) { send(res, 404, { error: 'entry-point agent not found' }); return }
      if (delivery === 'steer') {
        await steerInput(entry.localId, text, attachments)
      } else {
        await sendInput(entry.localId, text, attachments)
      }
      send(res, 200, { ok: true })
      return
    }

    const queueMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue$/)
    if (queueMatch && req.method === 'GET') {
      const session = resolveSession(queueMatch[1]!)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      send(res, 200, listQueued(session.localId))
      return
    }

    const sendNowMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/queue\/send-now$/)
    if (sendNowMatch && req.method === 'POST') {
      const session = resolveSession(sendNowMatch[1]!)
      if (!session) { send(res, 404, { error: 'not found' }); return }
      try {
        await sendQueuedNow(session.localId)
        sessionRegistry.touchSessionUserMessage(session.localId)
        send(res, 200, { ok: true })
      } catch (err) {
        send(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    // Removing or editing races delivery: once the agent has taken the message
    // these throw, and the phone shows that as a conflict, not a failure.
    const queuedItemMatch = pathname.match(/^\/api\/queue\/([^/]+)$/)
    if (queuedItemMatch && (req.method === 'DELETE' || req.method === 'PATCH')) {
      const id = decodeURIComponent(queuedItemMatch[1]!)
      try {
        if (req.method === 'DELETE') {
          await removeQueued(id)
        } else {
          const body = await parseBody(req)
          if (typeof body.text !== 'string') { send(res, 400, { error: 'text required' }); return }
          await updateQueued(id, body.text.trim())
        }
        send(res, 200, { ok: true })
      } catch (err) {
        send(res, 409, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const continueMatch = pathname.match(/^\/api\/agents\/([^/]+)\/usage-limit\/continue$/)
    if (continueMatch && req.method === 'POST') {
      try {
        await continueAfterUsageLimit(decodeURIComponent(continueMatch[1]!))
        send(res, 200, { ok: true })
      } catch (err) {
        send(res, 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const autoContinueMatch = pathname.match(/^\/api\/agents\/([^/]+)\/usage-limit\/auto-continue$/)
    if (autoContinueMatch && req.method === 'PUT') {
      const body = await parseBody(req)
      if (typeof body.enabled !== 'boolean') { send(res, 400, { error: 'enabled required' }); return }
      const hold = setUsageLimitAutoContinue(decodeURIComponent(autoContinueMatch[1]!), body.enabled)
      if (!hold) { send(res, 409, { error: 'The session is no longer waiting on a usage limit.' }); return }
      send(res, 200, hold)
      return
    }

    const interruptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/interrupt$/)
    if (interruptMatch && req.method === 'POST') {
      const id = interruptMatch[1]!
      await interruptSession(id)
      send(res, 200, { ok: true })
      return
    }

    send(res, 404, { error: 'not found' })
  })

  const wss = new WebSocketServer({ noServer: true })

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    console.log(`[mobile-server] ws upgrade ${url.pathname}`)
    if (url.pathname !== '/ws') {
      socket.destroy()
      return
    }
    if (!checkAuth(req, secretKey)) {
      console.warn('[mobile-server] ws upgrade 401 unauthorized')
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n') // i18n-ignore: protocol
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, ws => {
      wss.emit('connection', ws, req)
    })
  })

  wss.on('connection', ws => {
    console.log('[mobile-server] ws client connected')
    ws.on('message', data => {
      try {
        const msg = JSON.parse(String(data)) as { type?: string; sessionId?: string }
        console.log(`[mobile-server] ws message type=${msg.type} sessionId=${msg.sessionId ?? 'none'}`)
        if (msg.type === 'subscribe' && msg.sessionId) {
          let set = subscribers.get(msg.sessionId)
          if (!set) {
            set = new Set()
            subscribers.set(msg.sessionId, set)
          }
          set.add(ws)
          if (msg.sessionId === SESSIONS_TOPIC) {
            console.log('[mobile-server] ws subscribe sessions-list topic')
            return
          }
          if (msg.sessionId === HARNESS_UPDATES_TOPIC) {
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'harness-updates', ...getHarnessUpdatesState() }))
            return
          }
          // Replay buffered events for any currently-active agents in this session
          const activeSessions = getActiveSessionsBySessionLocalId(msg.sessionId)
          let replayed = 0
          for (const as_ of activeSessions) {
            for (const evt of as_.events) {
              if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({
                  sessionId: as_.sessionLocalId,
                  agentLocalId: as_.agentLocalId,
                  message: evt,
                }))
                replayed++
              }
            }
          }
          console.log(`[mobile-server] ws subscribe session=${msg.sessionId} activeAgents=${activeSessions.length} replayedEvents=${replayed}`)
        }
      } catch (err) {
        console.warn('[mobile-server] ws malformed message:', err)
      }
    })

    ws.on('close', () => {
      console.log('[mobile-server] ws client disconnected')
      for (const [sid, set] of subscribers) {
        set.delete(ws)
        if (set.size === 0) subscribers.delete(sid)
      }
    })
  })

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      ws.ping()
    }
  }, 30_000)

  server.on('close', () => clearInterval(heartbeat))

  // A listen failure (e.g. another AgentKeeper instance holds the port) must not
  // surface as an uncaught exception — that pops Electron's fatal error dialog.
  server.on('error', (error) => {
    console.error(`[mobile-server] failed on port ${port}:`, error)
    if (_server === server) { _server = null; _serverPort = 0 }
  })
  server.listen(port, () => console.log(`[mobile-server] listening on port ${port}`))
  return server
}

export function stopMobileServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close(err => { if (err) reject(err); else resolve() })
  })
}

export function broadcastSessionsChanged(): void {
  const set = subscribers.get(SESSIONS_TOPIC)
  if (!set) return
  const payload = JSON.stringify({ type: 'sessions-changed' })
  for (const ws of set) {
    if (ws.readyState === ws.OPEN) ws.send(payload)
  }
}

let sessionsChangedTimer: ReturnType<typeof setTimeout> | null = null

// Status updates fire many times per running turn; coalesce them into one
// list-refresh ping so the phone reloads at most ~5x/sec.
function scheduleSessionsChanged(): void {
  if (sessionsChangedTimer) return
  sessionsChangedTimer = setTimeout(() => {
    sessionsChangedTimer = null
    broadcastSessionsChanged()
  }, 200)
}

export function notifyMobileSubscribers(sessionId: string, event: unknown): void {
  const set = subscribers.get(sessionId)
  if (!set) return
  const message = (
    event as { message?: { type?: string; parent_tool_use_id?: string; message?: { content?: unknown } } }
  )?.message
  const content = message?.message?.content
  const speech =
    message?.type === 'assistant' && !message.parent_tool_use_id && Array.isArray(content)
      ? speakable({ kind: 'assistant', content })
      : []
  const payloads = [JSON.stringify(speech.length ? { ...(event as object), speakable: speech } : event)]
  // Live tool calls carry no prose, so the phone would show nothing while an
  // agent works; a one-line label stands in until the turn's history reloads.
  const live = event as { agentLocalId?: string; message?: unknown } | null
  const activity = live && 'message' in live ? liveActivityLabel(t, live.message) : null
  if (activity) payloads.push(JSON.stringify({ type: 'activity', sessionId, agentLocalId: live?.agentLocalId ?? null, label: activity }))
  let sent = 0
  for (const ws of set) {
    if (ws.readyState !== ws.OPEN) continue
    for (const payload of payloads) ws.send(payload)
    sent++
  }
  console.log(`[mobile-server] notify session=${sessionId} subscribers=${set.size} sent=${sent}`)
}

let _server: http.Server | null = null
let _serverPort = 0

let unsubscribeHarnessUpdates: (() => void) | null = null

function pushHarnessUpdates(snapshot: ReturnType<typeof getHarnessUpdatesState>): void {
  const set = subscribers.get(HARNESS_UPDATES_TOPIC)
  if (!set) return
  const payload = JSON.stringify({ type: 'harness-updates', ...snapshot })
  for (const ws of set) {
    if (ws.readyState === ws.OPEN) ws.send(payload)
  }
}

export function syncMobileServer(settings: AppSettings): void {
  setMobileEventNotifier(notifyMobileSubscribers)
  setMobileSessionsNotifier(scheduleSessionsChanged)
  unsubscribeHarnessUpdates ??= subscribeHarnessUpdates(pushHarnessUpdates)
  const cfg = settings.mobileServer
  const shouldRun = !!(cfg?.enabled && cfg.secretKey)
  if (shouldRun) {
    if (_server && _serverPort === cfg!.port) return
    if (_server) { void stopMobileServer(_server); _server = null }
    _server = startMobileServer(cfg!.port, cfg!.secretKey)
    _serverPort = cfg!.port
  } else {
    if (_server) { void stopMobileServer(_server); _server = null; _serverPort = 0 }
  }
}

export function teardownMobileServer(): Promise<void> {
  if (!_server) return Promise.resolve()
  const s = _server
  _server = null
  _serverPort = 0
  return stopMobileServer(s)
}
