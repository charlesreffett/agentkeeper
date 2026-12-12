import { ipcMain } from 'electron'
import type { VoiceApi } from '../../shared/voice'
import { settingsStore } from '../settings'
import { secrets } from '../secrets'
import { Registry } from './registry'
import { local, downloadModel, deleteModel } from './stt/local'
import { httpStt } from './stt/http'
import { macSpeech } from './stt/os-macos'
export const registry = new Registry()
for (const engine of [
  local,
  macSpeech,
  httpStt('openai-compatible-http', 'OpenAI-compatible'),
  httpStt('openai-transcription', 'OpenAI', 'https://api.openai.com'),
  httpStt('deepgram', 'Deepgram', 'https://api.deepgram.com'),
])
  registry.register(engine)
const settings = () => settingsStore.get().voice
const cfg = (id: string) => settings().engines[id] ?? {}
export async function transcribe(audio: ArrayBuffer, signal: AbortSignal, language?: string) {
  if (
    !(audio instanceof ArrayBuffer) ||
    !audio.byteLength ||
    audio.byteLength % 2 ||
    audio.byteLength > 9600000
  )
    throw Error('Expected up to five minutes of mono PCM16')
  const { engine, cfg, reason } = await registry.resolve('stt', settings())
  const { text } = await engine.transcribe(audio, { ...cfg, language: language || cfg.language, signal })
  signal.throwIfAborted()
  if (typeof text !== 'string') throw Error('Invalid speech response')
  return { text: text.trim(), reason }
}
export function registerVoice(check: (event: Electron.IpcMainInvokeEvent) => void, wc: Electron.WebContents) {
  const jobs = new Map<string, AbortController>()
  wc.once('destroyed', () => {
    for (const job of jobs.values()) job.abort()
    jobs.clear()
  })
  async function run<T>(id: string, fn: (signal: AbortSignal) => Promise<T>) {
    if (jobs.has(id)) throw Error('Duplicate voice request')
    const job = new AbortController()
    jobs.set(id, job)
    try {
      return await fn(job.signal)
    } finally {
      jobs.delete(id)
    }
  }
  const status = async (id: string) => registry.get(id).isAvailable(cfg(id))
  const api: Omit<VoiceApi, 'onModelProgress'> = {
    listEngines: async (d) => registry.list(d),
    getEngineStatus: status,
    testEngine: status,
    listModels: async (id) => {
      const e = registry.get(id)
      return 'listModels' in e ? ((await e.listModels?.(cfg(id))) ?? []) : []
    },
    listVoices: async (id) => {
      const e = registry.get(id)
      return 'listVoices' in e ? e.listVoices(cfg(id)) : []
    },
    downloadModel: async (id, m) => {
      if (registry.get(id) !== local) throw Error('Unsupported engine')
      await downloadModel(m, (p) => {
        if (!wc.isDestroyed()) wc.send('voice:progress', p)
      })
    },
    deleteModel: async (id, m) => {
      if (registry.get(id) !== local) throw Error('Unsupported engine')
      await deleteModel(m)
    },
    setEngineSecret: async (id, key) => {
      registry.get(id)
      await secrets.set(`voice:${id}`, key)
    },
    clearEngineSecret: async (id) => {
      registry.get(id)
      await secrets.delete(`voice:${id}`)
    },
    transcribe: (audio, o) => run(o.requestId, (signal) => transcribe(audio, signal, o.language)),
    cancel: async (id) => jobs.get(id)?.abort(),
  }
  for (const [name, handler] of Object.entries(api))
    ipcMain.handle('voice:' + name, (event, ...args) => {
      check(event)
      return Reflect.apply(handler, undefined, args)
    })
}
