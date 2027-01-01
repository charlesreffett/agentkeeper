import { RPC_ERRORS, RpcError } from '@agentkeeper/runtime'
import type { DeviceScope, PermissionMode, RoleEffort } from '../../shared/ipc-contract'
import { IPC_CHANNELS } from '../../shared/ipc-contract'
import { RUNTIME_CHANNEL_KEYS } from '../../shared/runtime-protocol'
import { RUNTIME_SETTINGS_METHODS } from '../../shared/settings-ownership'
import type { RuntimeEvent, RuntimeTopic } from '../runtime/events'
import { noteUse } from '../environments/last-use'
import { withRequestSignal } from '../runtime/request-context'
import type { DeviceCaller } from './caller'
import { isSubagentProse, liveExtras } from '../mobile-timeline'
import { t } from '../translate'
import { desktopVoice } from './desktop-port'
import { RemoteError } from './errors'
import { parseAttachments } from './protocol'
import { REDACTED, redactValue } from './redact'
import * as service from './service'

type Params = Record<string, unknown>
type Method = { scope: DeviceScope; run: (params: Params, signal: AbortSignal) => unknown }

const optional = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

function id(params: Params, key = 'id'): string {
  const value = optional(params[key])
  if (!value) throw new RemoteError(400, `${key} required`) // i18n-ignore: wire protocol
  return value
}

const done = (work: Promise<unknown>) => work.then(() => ({ ok: true }))

// Everything a device can call. A method missing here does not exist for it.
const METHODS: Record<string, Method> = {
  'sessions.list': { scope: 'read', run: () => service.listSessions() },
  'sessions.get': { scope: 'read', run: (p) => service.getSessionDetail(id(p)) },
  'sessions.status': { scope: 'read', run: (p) => service.getSessionStatus(id(p)) },
  'sessions.transcript': { scope: 'read', run: (p) => service.readTranscriptPage(id(p), { limit: Number(p.limit), before: optional(p.before) }) },
  'sessions.plan': { scope: 'read', run: (p) => service.getSessionPlan(id(p)) },
  'sessions.commands': { scope: 'read', run: (p) => service.listSessionCommands(id(p)) },
  'sessions.invocables': { scope: 'read', run: (p) => service.listSessionInvocables(id(p)) },
  'sessions.create': {
    scope: 'control',
    run: (p) => service.createSession({
      projectPath: optional(p.projectPath) ?? '',
      prompt: optional(p.prompt) ?? '',
      useWorktree: p.useWorktree === true,
      branch: optional(p.branch),
      model: optional(p.model),
      harnessId: optional(p.harnessId),
      effort: optional(p.effort) as RoleEffort | undefined,
      permissionMode: optional(p.permissionMode) as PermissionMode | undefined,
      roleId: optional(p.roleId),
      agencyKey: optional(p.agencyKey),
      attachments: parseAttachments(p.attachments),
    }),
  },
  'sessions.input': {
    scope: 'control',
    run: (p) => done(service.sendSessionInput(id(p), { text: optional(p.text) ?? '', attachments: parseAttachments(p.attachments), delivery: p.delivery })),
  },
  'sessions.target': { scope: 'control', run: (p) => service.switchSessionTarget(id(p), p) },
  'sessions.stop': { scope: 'control', run: (p) => done(service.stopSession(id(p))) },
  'sessions.dismissError': { scope: 'control', run: (p) => done(service.dismissError(id(p))) },
  'sessions.delete': { scope: 'control', run: (p) => done(service.deleteSession(id(p))) },
  'queue.list': { scope: 'read', run: (p) => service.listSessionQueue(id(p, 'sessionId')) },
  'queue.sendNow': { scope: 'control', run: (p) => done(service.sendSessionQueueNow(id(p, 'sessionId'))) },
  'queue.update': { scope: 'control', run: (p) => done(service.updateQueuedMessage(id(p), p.text)) },
  'queue.remove': { scope: 'control', run: (p) => done(service.removeQueuedMessage(id(p))) },
  'approvals.list': { scope: 'read', run: (p) => service.listApprovals(optional(p.sessionId)) },
  'approvals.decide': { scope: 'control', run: (p) => service.decideApproval(id(p), p, 'mobile') },
  'workflows.gates': { scope: 'read', run: () => service.listWorkflowGates() },
  'workflows.decide': { scope: 'control', run: (p) => service.decideWorkflowGate(p) },
  'usage.limits': { scope: 'read', run: (p) => service.getLimits(optional(p.refresh)) },
  'usage.summary': { scope: 'read', run: (p) => service.getUsage(Number(p.rangeDays), optional(p.groupBy) ?? null) },
  'usage.continue': { scope: 'control', run: (p) => done(service.continueUsageLimit(id(p, 'agentId'))) },
  'usage.setAutoContinue': { scope: 'control', run: (p) => service.setAutoContinue(id(p, 'agentId'), p.enabled) },
  'options.newSession': { scope: 'read', run: (p) => service.getNewSessionOptions(optional(p.projectPath) ?? null) },
  'options.invocables': { scope: 'read', run: (p) => service.listProjectInvocables(optional(p.projectPath) ?? null, optional(p.harnessId) ?? null) },
  'settings.get': { scope: 'read', run: () => service.publicSettings() },
  'harnessUpdates.get': { scope: 'read', run: () => service.getHarnessUpdatesState() },
  'harnessUpdates.check': { scope: 'admin', run: () => service.checkHarnessUpdates() },
  'harnessUpdates.run': { scope: 'admin', run: (p) => service.beginHarnessUpdate(id(p, 'harnessId')) },
  'voice.status': { scope: 'read', run: () => desktopVoice.kokoroStatus() },
  // Can download and run a container on the desktop.
  'voice.manage': {
    scope: 'admin',
    run: (p) => {
      const { action } = p
      if (action !== 'setup' && action !== 'start' && action !== 'stop' && action !== 'use') throw new RemoteError(400, 'action must be setup, start, stop, or use') // i18n-ignore: wire protocol
      return desktopVoice.kokoroAction(action)
    },
  },
  'voice.transcribe': {
    scope: 'control',
    run: (p, signal) => {
      if (!(p.audio instanceof Uint8Array) || p.audio.length > 9_600_000) throw new RemoteError(400, 'audio must be tagged bytes up to 9.6 MB') // i18n-ignore: wire protocol
      return desktopVoice.transcribe(p.audio, signal)
    },
  },
  'voice.synthesize': {
    scope: 'control',
    run: async (p, signal) => {
      const spoken = optional(p.text)
      if (!spoken?.trim() || spoken.length > 4_000) throw new RemoteError(400, 'text must have 1 to 4000 characters') // i18n-ignore: wire protocol
      const chunks = []
      for await (const chunk of desktopVoice.synthesize(spoken, signal)) chunks.push(chunk)
      return { chunks }
    },
  },
  'runtime.call': { scope: 'admin', run: (p, signal) => callRuntime(p, signal) },
}

// ─── The whole runtime, for admin devices ───────────────────────────────────

type RuntimeHandlers = ReadonlyMap<string, (...args: never[]) => unknown>
let runtimeHandlers: RuntimeHandlers = new Map()

export function setDeviceRuntimeHandlers(handlers: RuntimeHandlers): void {
  runtimeHandlers = handlers
}

// Automatic runs act with nobody present, so only the owner's own desktop turns them on.
const NOT_CALLABLE: ReadonlySet<string> = new Set<(typeof RUNTIME_CHANNEL_KEYS)[number]>(['devRunMigrations', 'workflowsConfigure'])
const NEVER_OVER_NETWORK: ReadonlySet<string> = new Set([IPC_CHANNELS.devRunMigrations, IPC_CHANNELS.workflowsConfigure])

/** Applies to another computer's desktop too, which can otherwise call everything. */
export function assertNetworkCallable(method: string): void {
  if (NEVER_OVER_NETWORK.has(method)) throw new RemoteError(403, t('errors.remote.ownerDesktopOnly'))
}
const CALLABLE: ReadonlySet<string> = new Set<string>([
  ...RUNTIME_CHANNEL_KEYS.filter((key) => !NOT_CALLABLE.has(key)).map((key) => IPC_CHANNELS[key]),
  RUNTIME_SETTINGS_METHODS.get,
  RUNTIME_SETTINGS_METHODS.update,
])
const SETTINGS_METHODS: ReadonlySet<string> = new Set(Object.values(RUNTIME_SETTINGS_METHODS))

export function deviceRuntimeMethods(): string[] {
  return [...runtimeHandlers.keys()].filter(method => CALLABLE.has(method))
}

async function callRuntime(params: Params, signal: AbortSignal): Promise<unknown> {
  const method = id(params, 'method')
  const handler = CALLABLE.has(method) ? runtimeHandlers.get(method) : undefined
  if (!handler) throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${method}`) // i18n-ignore: protocol error
  const args = params.params === undefined ? [] : params.params
  if (!Array.isArray(args)) throw new RemoteError(400, 'params must be a list') // i18n-ignore: wire protocol
  const settings = SETTINGS_METHODS.has(method)
  // Settings can hold credentials. A device may replace one but never sees
  // it, so writing back what it was shown would destroy the real value.
  if (settings && JSON.stringify(args).includes(REDACTED)) throw new RemoteError(400, 'Send only the settings you are changing.') // i18n-ignore: wire protocol
  const result = await withRequestSignal(signal, () => handler(...args as never[]))
  return settings ? redactValue(result) : result
}

export function methodScope(method: string): DeviceScope | null {
  return Object.hasOwn(METHODS, method) ? METHODS[method]!.scope : null
}

/** Call inside `runAsDevice`; the caller has already established who this is. */
export function callDeviceMethod(device: DeviceCaller, method: string, params: unknown, signal: AbortSignal): unknown {
  const scope = methodScope(method)
  if (!scope) throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${method}`) // i18n-ignore: protocol error
  if (!device.scopes.includes(scope)) throw new RemoteError(403, `This device needs the "${scope}" scope.`) // i18n-ignore: wire protocol
  // `runtime.call` can be a refetch; the handler it reaches counts it if it is not.
  if (scope !== 'read' && method !== 'runtime.call') noteUse()
  const given = params && typeof params === 'object' && !Array.isArray(params) ? params as Params : {}
  return METHODS[method]!.run(given, signal)
}

// ─── Events ─────────────────────────────────────────────────────────────────

const READABLE: ReadonlySet<RuntimeTopic> = new Set<RuntimeTopic>([
  'session.created', 'session.deleted', 'session.event', 'session.status', 'session.stats', 'session.queue', 'agency.scaling',
  'approvals.changed', 'models.changed', 'harnessUpdates.state', 'usage.limits', 'plans.updated', 'plans.progress', 'commands.changed', 'projects.changed',
])
const NEVER: ReadonlySet<RuntimeTopic> = new Set<RuntimeTopic>(['mobile.push', 'mobile.sessionsChanged'])

/** The event as this device may see it, or null. New topics are admin-only until listed. */
export function eventFor(device: DeviceCaller, event: RuntimeEvent): RuntimeEvent | null {
  if (NEVER.has(event.topic)) return null
  if (!device.scopes.includes(READABLE.has(event.topic) ? 'read' : 'admin')) return null
  if (event.topic === 'session.event') {
    const { message } = event.payload
    const { speakable, activity } = liveExtras(t, message)
    const extras = {
      ...(speakable.length ? { speakable } : {}),
      ...(activity ? { activityLabel: activity } : {}),
      ...(isSubagentProse(message) ? { subagentProse: true } : {}),
    }
    return { ...event, payload: { ...event.payload, ...extras } }
  }
  return event.topic === 'settings.changed' ? { ...event, payload: redactValue(event.payload) as typeof event.payload } : event
}
