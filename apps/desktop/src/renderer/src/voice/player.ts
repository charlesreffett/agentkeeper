import { reactive, type InjectionKey, type Ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { EngineConfig } from '@shared/voice'
import { i18nState, t } from '@/i18n'
import { speechLocale } from '@shared/i18n/locales'
import { toast } from 'vue-sonner'
export function systemVoices() {
  return speechSynthesis
    .getVoices()
    .filter((v) => v.localService)
    .map((v) => ({ id: v.voiceURI, label: v.name + ' · ' + v.lang }))
}
/** Speech locale of the session being viewed, for read-aloud inside it. */
export const SPEECH_LOCALE_KEY: InjectionKey<Ref<string>> = Symbol('speech-locale')
class BrowserSpeechAdapter {
  constructor(private cfg: EngineConfig, private language?: string) {}
  async prepare(text: string, signal: AbortSignal) {
    return () =>
      new Promise<void>((resolve, reject) => {
        signal.throwIfAborted()
        const u = new SpeechSynthesisUtterance(text)
        u.rate = this.cfg.rate ?? 1
        u.lang = this.language ?? speechLocale(i18nState.value?.locale ?? 'en')
        const voices = speechSynthesis.getVoices().filter((v) => v.localService)
        u.voice =
          voices.find((v) => v.voiceURI === this.cfg.voiceId) ??
          voices.find((v) => v.lang.toLowerCase() === u.lang.toLowerCase()) ??
          voices.find((v) => v.lang.startsWith(u.lang.slice(0, 2))) ??
          voices.find((v) => v.default) ??
          voices[0] ??
          null
        if (!u.voice) return reject(Error(t('sessions.voice.noSystemVoice')))
        const cancel = () => {
          speechSynthesis.cancel()
          resolve()
        }
        signal.addEventListener('abort', cancel, { once: true })
        u.onend = () => {
          signal.removeEventListener('abort', cancel)
          resolve()
        }
        u.onerror = (e) => {
          signal.removeEventListener('abort', cancel)
          reject(Error(e.error))
        }
        speechSynthesis.speak(u)
      })
  }
  stop() {
    speechSynthesis.cancel()
  }
}
class MainProcessAdapter {
  context = new AudioContext()
  constructor(private engineId: string) {}
  async prepare(text: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const id = crypto.randomUUID(),
      api = window.agentkeeper.voice
    const parts: ArrayBuffer[] = []
    const off = api.onAudio((data) => {
      if (data.id === id) parts.push(data.bytes)
    })
    const cancel = () => void api.cancel(id)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await api.synthesize(id, text, this.engineId)
      signal.throwIfAborted()
      const buffer = await this.context.decodeAudioData(await new Blob(parts).arrayBuffer())
      return () =>
        new Promise<void>((resolve, reject) => {
          if (signal.aborted) return reject(signal.reason)
          const source = this.context.createBufferSource()
          source.buffer = buffer
          source.connect(this.context.destination)
          source.onended = () => {
            signal.removeEventListener('abort', stop)
            resolve()
          }
          function stop() {
            source.stop()
            resolve()
          }
          signal.addEventListener('abort', stop, { once: true })
          source.start()
        })
    } finally {
      off()
      signal.removeEventListener('abort', cancel)
    }
  }
  stop() {
    void this.context.close()
  }
}
/** Where a reading came from, so a transcript showing it can follow along. */
export type ReaderSource = { event: string; word?: number }
type Track = { chunks: string[]; language?: string; source?: ReaderSource }
export const reader = reactive<{ status: 'idle' | 'playing' | 'paused'; track?: Track; index: number }>({
  status: 'idle',
  index: 0,
})
export const readerView = reactive({
  follow: useLocalStorage('agentkeeper.reader.follow', true),
  synced: true,
})
export class TtsPlayer {
  private adapter?: BrowserSpeechAdapter | MainProcessAdapter
  private job?: AbortController
  private queue: Track[] = []
  private settle?: () => void
  // Pausing ends the current sentence; resuming repeats it. Engines disagree on
  // native pause (system speech can drop it), so this behaves the same on all of them.
  pause() {
    if (reader.status !== 'playing') return
    this.halt()
    reader.status = 'paused'
  }
  resume() {
    if (reader.status === 'paused' && reader.track) void this.play(reader.track, reader.index)
  }
  stop() {
    this.halt()
    this.queue = []
    reader.status = 'idle'
    reader.track = undefined
    reader.index = 0
    const settle = this.settle
    this.settle = undefined
    settle?.()
  }
  /** Replaces anything playing. `language` is a speech locale such as `es-MX`; omitted means the app's. */
  speak(chunks: string[], language?: string, source?: ReaderSource): Promise<void> {
    this.stop()
    if (!chunks.length) return Promise.resolve()
    readerView.synced = true
    return new Promise((resolve) => {
      this.settle = resolve
      void this.play({ chunks, language, source }, 0)
    })
  }
  /** Plays after whatever is already playing, so a new reply never cuts off the current one. */
  enqueue(chunks: string[], language?: string, source?: ReaderSource) {
    if (!chunks.length) return
    if (reader.status === 'idle') void this.speak(chunks, language, source)
    else this.queue.push({ chunks, language, source })
  }
  private halt() {
    this.job?.abort()
    this.job = undefined
    this.adapter?.stop()
    this.adapter = undefined
  }
  private async play(track: Track, start: number): Promise<void> {
    this.halt()
    reader.track = track
    reader.index = start
    reader.status = 'playing'
    const job = (this.job = new AbortController())
    const { chunks, language } = track
    try {
      const { descriptor, cfg, reason } = await window.agentkeeper.voice.resolveOutput()
      if (job.signal.aborted) return
      if (reason) toast.warning(reason)
      const adapter = (this.adapter =
        descriptor.runsIn === 'renderer'
          ? new BrowserSpeechAdapter(cfg, language)
          : new MainProcessAdapter(descriptor.id))
      const prepare = (s: string) =>
        adapter.prepare(s, job.signal).catch((e: unknown) => () => Promise.reject(e))
      let pending = prepare(chunks[start]!)
      for (let i = start; i < chunks.length; i++) {
        const play = await pending
        if (job.signal.aborted) return
        reader.index = i
        if (i + 1 < chunks.length) pending = prepare(chunks[i + 1]!)
        await play()
        if (job.signal.aborted) return
      }
    } catch (e) {
      if (job.signal.aborted) return
      toast.error(String(e))
      return this.stop()
    }
    const next = this.queue.shift()
    if (next) return this.play(next, 0)
    this.stop()
  }
}
export const player = new TtsPlayer()
