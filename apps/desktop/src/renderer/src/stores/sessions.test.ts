import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueuedMessage, RuntimeInfo } from '@shared/ipc-contract'
import { useSessionStore } from './sessions'

vi.mock('../router', () => ({ default: { push: vi.fn() } }))
vi.mock('vue-sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock('@/lib/notificationSound', () => ({ playNotificationSound: vi.fn() }))
vi.mock('@/voice/player', () => ({ player: {} }))

type Listener = (...args: unknown[]) => void
const listeners = new Map<string, Listener>()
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
  const known: Record<string, object> = { drafts, runtime: { list: async () => [runtime(LOCAL), runtime(SERVER)] } }
  vi.stubGlobal('window', { agentkeeper: new Proxy({}, { get: (_, name: string) => bridge(name, known[name] as Record<string, unknown>) }) })
  setActivePinia(createPinia())
})

describe('sessions of several machines', () => {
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
