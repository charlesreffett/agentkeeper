import { randomUUID } from 'node:crypto'
import type { AudioChunk } from '../../shared/voice'
import { clientSettings } from '../client-settings'
import { t } from '../translate'
import { registry, transcribe } from '.'
import { kokoroEndpoint, kokoroService } from './kokoro-service'
import { VoiceError } from './registry'

const MAX_TEXT = 4_000
const IDLE_MS = 120_000

interface Speech {
  chunks: AsyncIterator<AudioChunk>
  controller: AbortController
  timer: ReturnType<typeof setTimeout>
}

const active = new Map<string, Speech>()

function finish(id: string): void {
  const speech = active.get(id)
  if (!speech) return
  active.delete(id)
  clearTimeout(speech.timer)
  speech.controller.abort()
}

function idleTimer(id: string): ReturnType<typeof setTimeout> {
  return setTimeout(() => finish(id), IDLE_MS)
}

// Only VoiceError text is written for users; anything else can carry a URL
// or a provider's response.
async function guarded<T>(fallback: 'errors.voice.synthesisFailed' | 'errors.voice.transcriptionFailed', run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw error instanceof VoiceError ? error : new VoiceError(t(fallback))
  }
}

const operations = {
  kokoroStatus: () => kokoroService.status(),
  async kokoroAction(action: unknown) {
    if (action === 'use') {
      const status = await kokoroService.status()
      if (status.busy || status.state !== 'running' || status.message) throw new VoiceError(t('settings.voice.kokoro.notReady'))
      const { voice } = clientSettings.get()
      clientSettings.set({ voice: { ...voice, ttsEngineId: 'kokoro', engines: {
        ...voice.engines, kokoro: { ...voice.engines.kokoro, endpoint: kokoroEndpoint, model: 'kokoro' },
      } } })
      return status
    }
    if (action !== 'setup' && action !== 'start' && action !== 'stop') throw new VoiceError('Invalid Kokoro action') // i18n-ignore: wire protocol
    // Setup can take minutes; the phone polls for progress.
    void kokoroService.action(action)
    return kokoroService.status()
  },
  transcribe: (audio: unknown, signal: AbortSignal) => guarded('errors.voice.transcriptionFailed', () => {
    if (!(audio instanceof Uint8Array)) throw new VoiceError(t('errors.voice.audioTooLong'))
    return transcribe(new Uint8Array(audio).buffer, signal)
  }),
  synthesizeStart: (text: unknown) => guarded('errors.voice.synthesisFailed', async () => {
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) throw new VoiceError(t('errors.voice.synthesisFailed'))
    const { engine, cfg } = await registry.resolve('tts', clientSettings.get().voice)
    if (engine.descriptor.runsIn === 'renderer') throw new VoiceError('Choose a server speech engine on the desktop.') // i18n-ignore: wire protocol
    const id = randomUUID()
    const controller = new AbortController()
    active.set(id, { chunks: engine.synthesize(text, { ...cfg, signal: controller.signal })[Symbol.asyncIterator](), controller, timer: idleTimer(id) })
    return id
  }),
  synthesizeNext: (id: unknown) => guarded('errors.voice.synthesisFailed', async () => {
    const speech = active.get(String(id))
    if (!speech) throw new VoiceError(t('errors.voice.synthesisFailed'))
    clearTimeout(speech.timer)
    try {
      const { done, value } = await speech.chunks.next()
      if (done) { finish(String(id)); return null }
      speech.timer = idleTimer(String(id))
      return { mime: value.mime, bytes: new Uint8Array(value.bytes) }
    } catch (error) {
      finish(String(id))
      throw error
    }
  }),
  synthesizeCancel: (id: unknown) => finish(String(id)),
}

/** Speech for phones paired with the local runtime; the engines live here. */
export function handleVoiceRequest(params: unknown, signal: AbortSignal): unknown {
  const [op, arg] = params as [string, unknown]
  if (!Object.hasOwn(operations, op)) throw new Error(`Unsupported voice operation: ${op}`) // i18n-ignore: programming error
  return operations[op as keyof typeof operations](arg as never, signal)
}
