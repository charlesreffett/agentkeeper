import type { InjectionKey, Ref } from 'vue'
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
  pause() {
    speechSynthesis.pause()
  }
  resume() {
    speechSynthesis.resume()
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
  pause() {
    void this.context.suspend()
  }
  resume() {
    void this.context.resume()
  }
  stop() {
    void this.context.close()
  }
}
export class TtsPlayer {
  private adapter?: BrowserSpeechAdapter | MainProcessAdapter
  private job?: AbortController
  pause() {
    this.adapter?.pause()
  }
  resume() {
    this.adapter?.resume()
  }
  stop() {
    this.job?.abort()
    this.job = undefined
    this.adapter?.stop()
    this.adapter = undefined
  }
  /** `language` is a speech locale such as `es-MX`; omitted means the app's. */
  async speak(chunks: string[], language?: string) {
    this.stop()
    if (!chunks.length) return
    const job = (this.job = new AbortController())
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
      let pending = prepare(chunks[0]!)
      for (let i = 0; i < chunks.length; i++) {
        const play = await pending
        if (job.signal.aborted) return
        if (i + 1 < chunks.length) pending = prepare(chunks[i + 1]!)
        await play()
      }
    } catch (e) {
      if (!job.signal.aborted) toast.error(String(e))
    } finally {
      if (this.job === job) this.stop()
    }
  }
}
export const player = new TtsPlayer()
