import { runtimePaths } from '../../runtime/environment'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, promises as fs } from 'node:fs'
import type { SpeechToTextEngine } from '../registry'
import { deadline } from '../network'
import { wav } from './http'
import { InternalError, t } from '../../translate'
const root = () => join(runtimePaths().userData, 'voice', 'models')
function file(model = 'tiny') {
  if (model !== 'tiny') throw new InternalError('Unknown Whisper model')
  return join(root(), 'ggml-tiny.bin')
}
export async function deleteModel(model: string) {
  await fs.rm(file(model), { force: true })
}
export async function downloadModel(model: string, progress: (percent: number) => void) {
  const target = file(model)
  await fs.mkdir(root(), { recursive: true })
  const res = await fetch('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin', {
    signal: AbortSignal.timeout(600000),
  })
  if (!res.ok || !res.body) throw Error(t('errors.voice.downloadFailed'))
  const temp = target + randomUUID()
  const hash = createHash('sha256')
  let size = 0,
    last = -1
  try {
    const handle = await fs.open(temp, 'wx')
    try {
      const reader = res.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > 77691713) throw new InternalError('Unexpected download size')
        hash.update(value)
        await handle.writeFile(value)
        const percent = Math.floor((size * 99) / 77691713)
        if (percent !== last) progress((last = percent))
      }
    } finally {
      await handle.close()
    }
    if (hash.digest('hex') !== 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21')
      throw Error(t('errors.voice.integrityFailed'))
    await fs.rename(temp, target)
    progress(100)
  } finally {
    await fs.rm(temp, { force: true })
  }
}
export const local: SpeechToTextEngine = {
  descriptor: {
    id: 'local-whisper',
    get label() { return t('errors.voice.whisperLocal') },
    direction: 'stt',
    kind: 'self-hosted',
    runsIn: 'main',
    configFields: ['model', 'language'],
    capabilities: { needsApiKey: false, needsEndpoint: false, needsModelDownload: true },
  },
  isAvailable: (c) =>
    (!c.model || c.model === 'tiny') && existsSync(file())
      ? { ok: true }
      : { ok: false, reason: t('errors.voice.downloadModel') },
  async listModels() {
    return [{ id: 'tiny', label: t('errors.voice.tinyModel'), installed: existsSync(file()) }]
  },
  async transcribe(pcm, c) {
    const signal = deadline(c.signal)
    signal.throwIfAborted()
    const { transcribeDetailed } = await import('nodejs-whisper')
    const dir = await fs.mkdtemp(join(runtimePaths().temp, 'voice-'))
    try {
      const path = join(dir, 'input.wav')
      await fs.writeFile(path, wav(pcm), { mode: 0o600, signal })
      const { text } = await transcribeDetailed(path, {
        modelName: 'tiny',
        modelRootPath: root(),
        backend: 'native',
        signal,
        whisperOptions: { language: c.language?.split('-')[0] || 'auto' },
      })
      return { text: text.replace(/\[BLANK_AUDIO\]/g, '').trim() }
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  },
}
