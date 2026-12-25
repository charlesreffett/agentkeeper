import type {
  AudioChunk,
  Direction,
  EngineDescriptor,
  EngineConfig,
  VoiceSettings,
  Voice,
  Status,
  Model,
} from '../../shared/voice'
import { InternalError, t } from '../translate'
// Messages written for users. Only these may leave the process, e.g. to the
// mobile companion; anything else can carry URLs or provider response text.
export class VoiceError extends Error {
  override name = 'VoiceError'
}
// Built-ins only. A future SDK contributes.voiceEngines adapter can implement these contracts.
interface Base<D extends Direction> {
  descriptor: EngineDescriptor & { direction: D }
  testConnection?(cfg: EngineConfig): Promise<Status>
  isAvailable(cfg: EngineConfig): Promise<Status> | Status
}
export interface SpeechToTextEngine extends Base<'stt'> {
  listModels?(cfg: EngineConfig): Promise<Model[]>
  transcribe(
    pcm16leMono16k: ArrayBuffer,
    opts: EngineConfig & { signal: AbortSignal; localOnly?: boolean },
  ): Promise<{ text: string }>
}
export interface TextToSpeechEngine extends Base<'tts'> {
  listVoices(cfg: EngineConfig): Promise<Voice[]>
  synthesize(text: string, opts: EngineConfig & { signal: AbortSignal }): AsyncIterable<AudioChunk>
}
type Engines = { stt: SpeechToTextEngine; tts: TextToSpeechEngine }
export class Registry {
  private entries = new Map<string, Engines[Direction]>()
  register(engine: Engines[Direction]) {
    const { id } = engine.descriptor
    if (this.entries.has(id)) throw new InternalError('Duplicate engine ' + id)
    this.entries.set(id, engine)
  }
  get(id: string) {
    const engine = this.entries.get(id)
    if (!engine) throw new InternalError('Unknown voice engine')
    return engine
  }
  list(direction: Direction) {
    return [...this.entries.values()].map((e) => e.descriptor).filter((d) => d.direction === direction)
  }
  async resolve<D extends Direction>(direction: D, s: VoiceSettings) {
    const id = s[direction === 'stt' ? 'sttEngineId' : 'ttsEngineId']
    const reasons: string[] = []
    const choices = this.list(direction).sort((a, b) => Number(b.id === id) - Number(a.id === id))
    if (!choices.some((d) => d.id === id)) reasons.push(t('errors.voice.unknownEngine', { id }))
    for (const d of choices) {
      // Never silently disclose audio or text to another network provider.
      if (d.id !== id && d.kind !== 'os' && !d.capabilities.needsModelDownload) continue
      const engine = this.get(d.id) as Engines[D]
      const cfg = s.engines[d.id] ?? {}
      const status = await engine.isAvailable(cfg)
      if (status.ok) return { engine, cfg, reason: reasons.join('. ') || undefined }
      reasons.push(d.label + ': ' + (status.reason ?? t('errors.voice.unavailable')))
    }
    throw new VoiceError(reasons.join('. ') || t('errors.voice.noEngine'))
  }
}
