import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { player } from '@/voice/player'
import { useVoiceConversation } from './useVoiceConversation'

const mic = vi.hoisted(() => ({ start: vi.fn(), cancel: vi.fn(), state: { value: 'idle' } }))
vi.mock('./useDictation', () => ({ useDictation: () => mic }))
vi.mock('./useSettingsQuery', () => ({
  useSettingsQuery: () => ({ settings: { value: { voice: { autoReadReplies: true } } } }),
}))
vi.mock('@/voice/player', () => ({ player: { speak: vi.fn(), enqueue: vi.fn(), stop: vi.fn() } }))
vi.mock('@/i18n', () => ({ t: (key: string) => key }))
vi.mock('vue', async (original) => {
  const vue = await original<typeof import('vue')>()
  return { ...vue, onUnmounted: vue.onScopeDispose }
})

const status = ref('idle')
function setup() {
  const voice = { indicator: vi.fn(), onStop: () => vi.fn() }
  vi.stubGlobal('window', Object.assign(new EventTarget(), { agentkeeper: { voice } }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hasFocus: () => true, hidden: false }))
  const scope = effectScope()
  afterCleanup = () => scope.stop()
  return scope.run(() =>
    useVoiceConversation(() => 'session', () => 'agent', () => status.value, () => null, async () => {}),
  )!
}
let afterCleanup: () => void
afterEach(() => {
  afterCleanup()
  vi.unstubAllGlobals()
})

function reply() {
  window.dispatchEvent(new CustomEvent('voice-reply', { detail: { session: 'session', event: 'reply-1', chunks: ['Hello'] } }))
}

it('keeps read-aloud playing across blur, hiding, typing, and leaving the session', () => {
  setup()
  reply()
  expect(player.enqueue).toHaveBeenCalledWith(['Hello'], undefined, { event: 'reply-1' })
  document.hasFocus = () => false
  window.dispatchEvent(new Event('blur'))
  Object.assign(document, { hidden: true })
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'a' }))
  afterCleanup()
  expect(player.stop).not.toHaveBeenCalled()
})

it('finishes a spoken conversation reply in the background and waits for focus to listen', async () => {
  status.value = 'running'
  const conversation = setup()
  conversation.toggle()
  reply()
  let finish!: () => void
  const playback = new Promise<void>((resolve) => { finish = resolve })
  vi.mocked(player.speak).mockReturnValueOnce(playback)
  status.value = 'idle'
  await nextTick()
  expect(conversation.label.value).toBe('speaking')
  vi.clearAllMocks()
  document.hasFocus = () => false
  window.dispatchEvent(new Event('blur'))
  expect(mic.cancel).toHaveBeenCalled()
  expect(player.stop).not.toHaveBeenCalled()
  finish()
  await playback
  expect(mic.start).not.toHaveBeenCalled()
  document.hasFocus = () => true
  window.dispatchEvent(new Event('focus'))
  expect(mic.start).toHaveBeenCalledOnce()
})
