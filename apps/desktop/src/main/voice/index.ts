import { kokoroService } from './kokoro-service'
import { systemSpeech, remoteSpeech } from './tts'
import { Menu } from 'electron'
import type { VoiceApi } from '../../shared/voice'
import { clientSettings } from '../client-settings'
import { secrets } from '../secrets'
import { Registry, VoiceError } from './registry'
import { local, downloadModel, deleteModel } from './stt/local'
import { httpStt } from './stt/http'
import { macSpeech } from './stt/os-macos'
import { InternalError, t } from '../translate'
import { getI18nState } from '../i18n'
import { speechLocale } from '../../shared/i18n/locales'
export const registry = new Registry()
for (const engine of [
  systemSpeech,
  remoteSpeech('kokoro', t('settings.voice.kokoro.engine')),
  remoteSpeech('openai-compatible-speech', 'OpenAI-compatible'),
  remoteSpeech('openai-speech', 'OpenAI', 'https://api.openai.com'),
  remoteSpeech('elevenlabs', 'ElevenLabs', 'https://api.elevenlabs.io'),
  local,
  macSpeech,
  httpStt('openai-compatible-http', 'OpenAI-compatible'),
  httpStt('openai-transcription', 'OpenAI', 'https://api.openai.com'),
  httpStt('deepgram', 'Deepgram', 'https://api.deepgram.com'),
])
  registry.register(engine)
const settings = () => clientSettings.get().voice
const cfg = (id: string) => settings().engines[id] ?? {}
export async function transcribe(audio: ArrayBuffer, signal: AbortSignal, language?: string) {
  if (
    !(audio instanceof ArrayBuffer) ||
    !audio.byteLength ||
    audio.byteLength % 2 ||
    audio.byteLength > 9600000
  )
    throw new VoiceError(t('errors.voice.audioTooLong'))
  const { engine, cfg, reason } = await registry.resolve('stt', settings())
  const { text } = await engine.transcribe(audio, {
    ...cfg,
    language: language || cfg.language || speechLocale(getI18nState().locale),
    signal,
    localOnly: !!reason,
  })
  signal.throwIfAborted()
  if (typeof text !== 'string') throw new VoiceError(t('errors.voice.invalidResponse'))
  return { text: text.trim(), reason }
}
export function registerVoice(check: (event: Electron.IpcMainInvokeEvent) => void, wc: Electron.WebContents) {
  const jobs = new Map<string, AbortController>()
  function clearJobs() {
    const indicator = Menu.getApplicationMenu()?.getMenuItemById('voice-stop')
    if (indicator) indicator.visible = false
    for (const job of jobs.values()) job.abort()
    jobs.clear()
  }
  wc.once('destroyed', clearJobs)
  wc.on('render-process-gone', clearJobs)
  async function run<T>(id: string, fn: (signal: AbortSignal) => Promise<T>) {
    if (jobs.has(id)) throw new InternalError('Duplicate voice request')
    const job = new AbortController()
    jobs.set(id, job)
    try {
      return await fn(job.signal)
    } finally {
      jobs.delete(id)
    }
  }
  const status = async (id: string) => registry.get(id).isAvailable(cfg(id))
  const api: Omit<VoiceApi, 'onModelProgress' | 'onAudio' | 'onStop'> = {
    kokoroStatus: () => kokoroService.status(),
    kokoroAction: (action) => kokoroService.action(action),
    indicator: async (active) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('voice-stop')
      if (item) item.visible = active
    },
    resolveOutput: async () => {
      const { engine, cfg, reason } = await registry.resolve('tts', settings())
      return { descriptor: engine.descriptor, cfg, reason }
    },
    synthesize: (id, text, engineId) =>
      run(id, async (signal) => {
        const { engine, cfg } = await registry.resolve('tts', settings())
        if (engine.descriptor.id !== engineId || text.length > 4000)
          throw Error(t('errors.voice.configChanged'))
        for await (const chunk of engine.synthesize(text, { ...cfg, signal })) {
          signal.throwIfAborted()
          wc.send('voice:audio', { id, ...chunk })
        }
      }),
    listEngines: async (d) => registry.list(d),
    getEngineStatus: status,
    testEngine: async (id) => {
      const engine = registry.get(id)
      return engine.testConnection ? engine.testConnection(cfg(id)) : status(id)
    },
    listModels: async (id) => {
      const e = registry.get(id)
      return 'listModels' in e ? ((await e.listModels?.(cfg(id))) ?? []) : []
    },
    listVoices: async (id) => {
      const e = registry.get(id)
      return 'listVoices' in e ? e.listVoices(cfg(id)) : []
    },
    downloadModel: async (id, m) => {
      if (registry.get(id) !== local) throw new InternalError('Unsupported engine')
      await downloadModel(m, (p) => {
        if (!wc.isDestroyed()) wc.send('voice:progress', p)
      })
    },
    deleteModel: async (id, m) => {
      if (registry.get(id) !== local) throw new InternalError('Unsupported engine')
      await deleteModel(m)
    },
    setEngineSecret: async (id, key) => {
      const { needsEndpoint, needsApiKey } = registry.get(id).descriptor.capabilities
      if (!needsApiKey && !needsEndpoint) throw Error(t('errors.voice.noApiKeyNeeded'))
      if (typeof key !== 'string' || !key.trim()) throw Error(t('errors.voice.enterApiKey'))
      const endpoint = cfg(id).endpoint
      if (needsEndpoint && !endpoint) throw Error(t('errors.voice.setServerFirst'))
      const value = needsEndpoint ? JSON.stringify({ origin: new URL(endpoint!).origin, key }) : key
      await secrets.set(`voice:${id}`, value)
    },
    clearEngineSecret: async (id) => {
      registry.get(id)
      await secrets.delete(`voice:${id}`)
    },
    transcribe: (audio, o) => run(o.requestId, (signal) => transcribe(audio, signal, o.language)),
    cancel: async (id) => jobs.get(id)?.abort(),
  }
  for (const [name, handler] of Object.entries(api))
    wc.ipc.handle('voice:' + name, (event, ...args) => {
      check(event)
      return Reflect.apply(handler, undefined, args)
    })
}
