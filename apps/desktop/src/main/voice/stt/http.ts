import type { SpeechToTextEngine } from '../registry'
import { ready, request, deadline } from '../network'
export function wav(pcm: ArrayBuffer) {
  const header = Buffer.alloc(44)
  header.write('RIFF') // i18n-ignore: WAV header
  header.writeUInt32LE(pcm.byteLength + 36, 4)
  header.write('WAVEfmt ', 8) // i18n-ignore: WAV header
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(16000, 24)
  header.writeUInt32LE(32000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.byteLength, 40)
  return Buffer.concat([header, Buffer.from(pcm)])
}
export function httpStt(id: string, label: string, endpoint?: string): SpeechToTextEngine {
  const deep = id === 'deepgram'
  return {
    descriptor: {
      id,
      label,
      direction: 'stt',
      runsIn: 'main',
      kind: endpoint ? 'cloud' : 'self-hosted',
      configFields: endpoint ? ['model', 'language'] : ['endpoint', 'model', 'language'],
      capabilities: { needsApiKey: !!endpoint, needsModelDownload: false, needsEndpoint: !endpoint },
    },
    isAvailable: (c) => ready(id, c, !!endpoint),
    async transcribe(pcm, c) {
      const signal = deadline(c.signal)
      const base = (endpoint || c.endpoint!).replace(/\/(v1\/?)?$/, '')
      if (deep) {
        const query = new URLSearchParams({
          model: c.model || 'nova-3',
          language: c.language?.split('-')[0] || 'en',
          smart_format: 'true',
          encoding: 'linear16',
          sample_rate: '16000',
          channels: '1',
        })
        const res = await request(id, base + '/v1/listen?' + query, pcm, signal, 'audio/raw', 'Token') // i18n-ignore: auth scheme
        return { text: (await res.json()).results.channels[0].alternatives[0].transcript }
      }
      const form = new FormData()
      form.set('file', new Blob([new Uint8Array(wav(pcm))], { type: 'audio/wav' }), 'speech.wav')
      form.set('model', c.model || 'whisper-1')
      if (c.language) form.set('language', c.language.split('-')[0]!)
      const res = await request(id, base + '/v1/audio/transcriptions', form, signal)
      return { text: (await res.json()).text }
    },
  }
}
