import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'vue-sonner'
import { playNotificationSound } from '@/lib/notificationSound'
import { ALERT_SETTLE_MS } from '@/lib/sessionAlerts'
import type { QueuedMessage, RuntimeInfo } from '@shared/ipc-contract'
import { useSessionStore } from './sessions'

vi.mock('../router', () => ({ default: { push: vi.fn() } }))
vi.mock('vue-sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock('@/lib/notificationSound', () => ({ playNotificationSound: vi.fn() }))
vi.mock('@/voice/player', () => ({ player: { stop: vi.fn() } }))

type Listener = (...args: unknown[]) => void
const listeners = new Map<string, Listener>()
const start = vi.fn(async () => 'started')
const drafts = { get: vi.fn(async () => ({ text: '', attachments: [] })), set: vi.fn(async () => {}), clear: vi.fn(async () => {}) }
const runtime = (id: string): RuntimeInfo => ({ id, label: id, state: 'connected' } as RuntimeInfo)

/** Every method answers with nothing and every `on…` keeps its listener. */
function bridge(namespace: string, known: Record<string, unknown> = {}) {
  return new Proxy(known, {
    get: (target, key: string) => target[key] ?? (key.startsWith('on')
      ? (listener: Listener) => { listeners.set(`${namespace}.${key}`, listener); return () => {} }
      : async () => []),
  })
}

const LOCAL = 'local'
const SERVER = 'rt-aaaaaaaa'
const defaults = { defaultModel: 'm', defaultEffort: 'medium' as const, defaultUseWorktree: false }

beforeEach(() => {
  listeners.clear()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  const known: Record<string, object> = { drafts, sessions: { start }, runtime: { list: async () => [runtime(LOCAL), runtime(SERVER)] } }
  vi.stubGlobal('window', { agentkeeper: new Proxy({}, { get: (_, name: string) => bridge(name, known[name] as Record<string, unknown>) }) })
  setActivePinia(createPinia())
})

describe('sessions of several machines', () => {
  it('starts a continuation in the prepared worktree and keeps unrelated drafts separate', async () => {
    const store = useSessionStore()
    const options = { ...defaults, runtimeId: SERVER, projectPath: SERVER + '~/work/app' }
    const preparedWorktree = { path: SERVER + '~/work/app--worktrees/moved', branch: 'moved' }
    const id = store.createOrFocusDraft({ ...options, forkPrompt: 'previous messages', preparedWorktree })
    expect(store.createOrFocusDraft(options)).not.toBe(id)
    await store.promoteDraft(id, 'continue', { roles: [], agencies: [] })
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ projectPath: options.projectPath, worktreePath: preparedWorktree.path }))
    expect(store.getSession(id)?.branch).toBe('moved')
  })

  it('keeps two sessions with the same raw id apart', () => {
    const store = useSessionStore()
    const queue = (sessionLocalId: string, text: string) => listeners.get('sessions.onQueue')!({
      sessionLocalId, agentLocalId: sessionLocalId, messages: [{ id: 'q', agentLocalId: sessionLocalId, text, createdAt: 1 } as QueuedMessage],
    })
    queue(`${LOCAL}~same`, 'here')
    queue(`${SERVER}~same`, 'there')
    expect(store.queuedFor(`${LOCAL}~same`).map(({ text }) => text)).toEqual(['here'])
    expect(store.queuedFor(`${SERVER}~same`).map(({ text }) => text)).toEqual(['there'])
    listeners.get('sessions.onDeleted')!(`${SERVER}~same`)
    expect(store.queuedFor(`${LOCAL}~same`)).toHaveLength(1)
    expect(store.queuedFor(`${SERVER}~same`)).toEqual([])
  })

  it('gives each machine its own draft for the same path', () => {
    const store = useSessionStore()
    const open = (runtimeId: string) => store.createOrFocusDraft({ ...defaults, runtimeId, projectPath: `${runtimeId}~/w/app` })
    const [here, there] = [open(LOCAL), open(SERVER)]
    expect(here.startsWith(`${LOCAL}~`) && there.startsWith(`${SERVER}~`)).toBe(true)
    expect(open(LOCAL)).toBe(here)
  })

  it('moves a draft with its text, and leaves the old one until the view has moved', () => {
    const store = useSessionStore()
    const from = store.createOrFocusDraft({ ...defaults, runtimeId: LOCAL, projectPath: null })
    store.setDraftProject(from, `${LOCAL}~/w/app`)
    store.setDraftMessage(from, 'fix it')
    const to = store.moveDraft(from, { runtimeId: SERVER, projectPath: `${SERVER}~/w/app` }, { model: 'server-model', effort: 'high', useWorktree: true })
    expect(store.getSession(to)).toMatchObject({ projectPath: `${SERVER}~/w/app`, draftMessage: 'fix it', model: 'server-model', effort: 'high', draftConfig: { useWorktree: true } })
    expect(drafts.set).toHaveBeenCalledWith(to, 'fix it', [])
    expect(store.getSession(from)).toBeTruthy()
    store.dismiss(from)
    expect(drafts.clear).toHaveBeenCalledWith(from)
    expect(store.currentLiveId).toBe(to)
  })

  it('clears a sent draft, but not one edited during the send or one of another session', () => {
    const store = useSessionStore()
    const [sent, other] = [LOCAL, SERVER].map((runtimeId) => store.createOrFocusDraft({ ...defaults, runtimeId, projectPath: null })) as [string, string]
    const file = { name: 'a.png', mimeType: 'image/png', content: 'AA' }
    store.setDraftMessage(sent, 'fix it\n', [file])
    store.setDraftMessage(other, 'fix it')
    store.clearSentDraft(sent, 'fix it', [{ ...file }])
    expect(store.getSession(sent)).toMatchObject({ draftMessage: '', draftAttachments: [] })
    expect(drafts.set).toHaveBeenLastCalledWith(sent, '', [])
    expect(store.getSession(other)!.draftMessage).toBe('fix it')

    store.setDraftMessage(sent, 'fix it and test it')
    store.clearSentDraft(sent, 'fix it')
    expect(store.getSession(sent)!.draftMessage).toBe('fix it and test it')
  })

  it('keeps the open session in focus while another one starts or a draft is made', async () => {
    const store = useSessionStore()
    const open = store.createOrFocusDraft({ ...defaults, runtimeId: LOCAL, projectPath: null })
    store.focus(open)
    await store.start({ projectPath: `${LOCAL}~/w/app`, initialPrompt: 'go' })
    store.createOrFocusDraft({ ...defaults, runtimeId: LOCAL, projectPath: `${LOCAL}~/w/other` })
    expect(store.currentLiveId).toBe(open)
  })

  it('forgets the sessions of a removed machine only', async () => {
    const store = useSessionStore()
    await vi.waitFor(() => expect(listeners.has('runtime.onChanged')).toBe(true))
    await nextTick()
    const [here, there] = [LOCAL, SERVER].map((runtimeId) => store.createOrFocusDraft({ ...defaults, runtimeId, projectPath: null }))
    listeners.get('runtime.onChanged')!([runtime(LOCAL)])
    await nextTick()
    expect(store.getSession(here!)).toBeTruthy()
    expect(store.getSession(there!)).toBeFalsy()
  })
})

describe('session alerts', () => {
  const settings = { notifications: 'all', notificationAttentionOnly: false, notificationSound: 'bell', notificationMutes: { projects: [] as string[], runtimes: [] as string[] } }
  const trigger = vi.fn(async () => {})
  const known: Record<string, object> = {
    drafts, runtime: { list: async () => [runtime(LOCAL)] }, notifications: { trigger }, settings: { get: async () => settings },
  }

  beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(settings, { notifications: 'all', notificationAttentionOnly: false, notificationMutes: { projects: [], runtimes: [] } })
    vi.stubGlobal('window', { agentkeeper: new Proxy({}, { get: (_, name: string) => bridge(name, known[name] as Record<string, unknown>) }) })
  })
  afterEach(() => { vi.useRealTimers() })

  function running() {
    const store = useSessionStore()
    const id = store.createOrFocusDraft({ ...defaults, runtimeId: LOCAL, projectPath: `${LOCAL}~/w/app` })
    Object.assign(store.sessions[id]!, { isDraft: false, status: 'running', title: 'Fix it' })
    return { id, status: (update: object) => listeners.get('sessions.onStatus')!({ sessionId: id, ...update }) }
  }
  const settle = () => vi.advanceTimersByTimeAsync(ALERT_SETTLE_MS)

  it('passes the reason to the desktop with the session name', async () => {
    const { id, status } = running()
    status({ status: 'idle' })
    await settle()
    expect(trigger.mock.calls).toEqual([[id, 'Fix it', 'finished', true]])
    expect(playNotificationSound).toHaveBeenCalledWith('bell')
  })

  it('reads the usage limit that follows an error, and an approval from its event', async () => {
    const { id, status } = running()
    // Connecting loads the holds the runtime has: none here.
    await settle()
    status({ agentLocalId: id, status: 'error' })
    status({ status: 'error' })
    status({ agentLocalId: id, usageLimit: { sessionId: id, agentLocalId: id } })
    await settle()
    known.approvals = { list: async () => [{ id: 'a', request: { id: 'c', toolName: 'Bash' } }] }
    listeners.get('approvals.onChanged')!({ sessionLocalId: id, approvalId: 'a', status: 'pending' })
    await settle()
    delete known.approvals
    expect(trigger.mock.calls.map((call) => (call as unknown[])[2])).toEqual(['limit', 'approval'])
  })

  describe('question tools', () => {
    const reasons = () => trigger.mock.calls.map((call) => (call as unknown[])[2])
    const send = (id: string, message: object, more: object = {}) => listeners.get('sessions.onEvent')!({ sessionId: id, message, ...more })
    const say = (type: string, content: object[], more: object = {}) => ({ type, uuid: crypto.randomUUID(), message: { role: type, content }, ...more })
    const call = (name = 'question') => ({ type: 'tool_use', id: 'q', name, input: {} })
    const result = { type: 'tool_result', tool_use_id: 'q', content: '' }

    it('alerts while an OpenCode question waits, and marks the session until the answer', async () => {
      const { id, status } = running()
      const session = useSessionStore().sessions[id]!
      send(id, say('assistant', [call()], { uuid: 'part' }))
      send(id, say('assistant', [call()], { uuid: 'part' }))
      expect(session.awaitsAnswer).toBeFalsy()
      await settle()
      expect([reasons(), session.awaitsAnswer, session.status]).toEqual([['question'], true, 'running'])
      send(id, say('user', [result]))
      expect(session.awaitsAnswer).toBe(false)
      status({ status: 'idle' })
      await settle()
      expect(reasons()).toEqual(['question', 'finished'])
    })

    it('waits no more when a waiting turn is stopped', async () => {
      const { id, status } = running()
      send(id, say('assistant', [call()]))
      await settle()
      status({ status: 'idle' })
      expect(useSessionStore().sessions[id]!.awaitsAnswer).toBe(false)
    })

    it('names the end of a Claude turn whose question got no answer', async () => {
      const { id, status } = running()
      send(id, say('assistant', [call('AskUserQuestion')]))
      send(id, say('user', [{ ...result, is_error: true }]))
      send(id, say('assistant', [{ type: 'text', text: 'Which one?' }]))
      await settle()
      expect(reasons()).toEqual([])
      status({ status: 'idle' })
      await settle()
      expect(reasons()).toEqual(['question'])
    })

    it('names the end of a Codex turn that asked and went on, unless the user replied', async () => {
      const { id, status } = running()
      const item = (more: object) => ({ type: 'stream_event', provider: 'codex', event: { type: 'item.completed', item: more } })
      for (const reply of [false, true]) {
        status({ status: 'running' })
        send(id, item({ id: 'item_1', type: 'tool_call', tool: 'request_user_input_async' }))
        await settle()
        send(id, item({ id: 'item_2', type: 'command_execution', command: 'ls', exit_code: 0 }))
        if (reply) send(id, say('user', [{ type: 'text', text: 'B' }]))
        await settle()
        expect(reasons()).toEqual(reply ? ['question'] : [])
        status({ status: 'idle' })
        await settle()
        if (!reply) send(id, say('user', [{ type: 'text', text: 'next' }]))
      }
      expect(reasons()).toEqual(['question', 'finished'])
    })

    it('ignores subagents, other agents and history', async () => {
      const { id, status } = running()
      send(id, say('assistant', [call()], { parent_tool_use_id: 'task' }))
      send(id, say('assistant', [call()]), { agentLocalId: 'worker', isEntryPoint: false })
      await settle()
      status({ status: 'idle' })
      await settle()
      send(id, say('assistant', [call()]))
      await settle()
      expect(reasons()).toEqual(['finished'])
    })

    it('calls the approval behind AskUserQuestion a question, and a subagent\'s an approval', async () => {
      const { id } = running()
      await settle()
      const request = { id: 'q', toolName: 'AskUserQuestion' }
      for (const [approvalId, subagent] of [['a', undefined], ['b', 'explorer']]) {
        known.approvals = { list: async () => [{ id: approvalId, request: { ...request, subagent } }] }
        listeners.get('approvals.onChanged')!({ sessionLocalId: id, approvalId, status: 'pending' })
        await settle()
      }
      delete known.approvals
      expect(reasons()).toEqual(['question', 'approval'])
    })
  })

  it('does not call a reopened session finished', async () => {
    const { status } = running()
    status({ status: 'inactive' })
    status({ status: 'starting' })
    status({ status: 'idle' })
    await settle()
    expect(trigger).not.toHaveBeenCalled()
  })

  it('titles the toast with the reason', async () => {
    settings.notifications = 'toast'
    const { status } = running()
    status({ status: 'error' })
    await settle()
    expect(toast).toHaveBeenCalledWith('Session failed', expect.objectContaining({ description: 'Fix it' }))
    expect(trigger).not.toHaveBeenCalled()
  })

  it.each(['all', 'toast'])('stays silent for a muted project or machine (%s)', async (mode) => {
    settings.notifications = mode
    const { status } = running()
    for (const mutes of [{ projects: [`${LOCAL}~/w/app`], runtimes: [] }, { projects: [], runtimes: [LOCAL] }]) {
      settings.notificationMutes = mutes
      status({ status: 'running' })
      status({ status: 'error' })
      await settle()
    }
    for (const alert of [trigger, toast, playNotificationSound]) expect(alert).not.toHaveBeenCalled()
  })

  it('keeps everything but a completion when only attention matters', async () => {
    settings.notificationAttentionOnly = true
    const { status } = running()
    status({ status: 'idle' })
    await settle()
    status({ status: 'running' })
    status({ status: 'error' })
    await settle()
    expect(trigger.mock.calls.map((call) => (call as unknown[])[2])).toEqual(['failed'])
  })
})
