import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { SpeechToTextEngine } from '../registry'
const helper = () =>
  join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'out/native'), 'speech-helper')
export const macSpeech: SpeechToTextEngine = {
  descriptor: {
    id: 'mac-speech',
    label: 'Apple Speech',
    direction: 'stt',
    kind: 'os',
    runsIn: 'main',
    capabilities: {
      streamingPartials: true,
      needsApiKey: false,
      needsEndpoint: false,
      needsModelDownload: false,
    },
    configFields: ['language'],
  },
  isAvailable: () =>
    process.platform !== 'darwin'
      ? { ok: false, reason: 'Requires macOS' }
      : existsSync(helper())
        ? { ok: true }
        : { ok: false, reason: 'Build the macOS speech helper first' },
  transcribe(pcm, c) {
    return new Promise((resolve, reject) => {
      const child = execFile(
        helper(),
        [c.language || '', c.localOnly ? 'local' : 'default'],
        { signal: c.signal, timeout: 60000 },
        (error, out) => {
          if (error)
            return reject(Error('Apple Speech failed. Check Speech Recognition permissions and language.'))
          try {
            resolve({ text: JSON.parse(out.trim().split('\n').pop()!).text })
          } catch {
            reject(Error('Invalid speech result'))
          }
        },
      )
      child.stdin?.on('error', reject).end(Buffer.from(pcm))
    })
  },
}
