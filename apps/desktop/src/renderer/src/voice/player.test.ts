import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('vue-sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/i18n', () => ({ t: (key: string) => key, i18nState: { value: { locale: 'en' } } }))
vi.mock('@vueuse/core', async () => {
  const { ref } = await import('vue')
  return { useLocalStorage: (_: string, value: unknown) => ref(value) }
})

const spoken: string[] = []
let finishers: Array<() => void> = []
beforeEach(() => {
  spoken.length = 0
  finishers = []
  class Utterance {
    onend?: () => void
    voice = null
    constructor(public text: string) {}
  }
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance)
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => [{ voiceURI: 'v', lang: 'en-US', localService: true, default: true }],
    speak: (u: Utterance) => {
      spoken.push(u.text)
      finishers.push(() => u.onend?.())
    },
    cancel: vi.fn(),
  })
  vi.stubGlobal('window', {
    agentkeeper: { voice: { resolveOutput: async () => ({ descriptor: { runsIn: 'renderer', id: 'system' }, cfg: {} }) } },
  })
})
afterEach(() => vi.unstubAllGlobals())

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

it('queues new replies behind the current reading instead of interrupting it', async () => {
  const { player, reader } = await import('./player')
  void player.speak(['One.', 'Two.'], undefined, { event: 'a' })
  await settle()
  player.enqueue(['Reply.'], undefined, { event: 'b' })
  expect(spoken).toEqual(['One.'])
  finishers.shift()!()
  await settle()
  finishers.shift()!()
  await settle()
  expect(spoken).toEqual(['One.', 'Two.', 'Reply.'])
  expect(reader.track?.source?.event).toBe('b')
  player.stop()
  expect(reader.status).toBe('idle')
})

it('pauses at the current sentence and resumes from it', async () => {
  const { player, reader } = await import('./player')
  void player.speak(['One.', 'Two.', 'Three.'])
  await settle()
  finishers.shift()!()
  await settle()
  expect(reader.index).toBe(1)
  player.pause()
  expect(reader.status).toBe('paused')
  player.resume()
  await settle()
  expect(spoken).toEqual(['One.', 'Two.', 'Two.'])
  expect(reader.status).toBe('playing')
  player.stop()
})
