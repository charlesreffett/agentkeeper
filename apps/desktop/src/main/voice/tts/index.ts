import { VoiceError, type TextToSpeechEngine } from '../registry'
import { deadline, ready, request } from '../network'
import type { EngineConfig, Voice } from '../../../shared/voice'
import { InternalError, t } from '../../translate'
export const systemSpeech: TextToSpeechEngine = {
  descriptor: {
    id: 'os-speech',
    get label() { return t('errors.voice.systemSpeech') },
    kind: 'os',
    runsIn: 'renderer',
    direction: 'tts',
    capabilities: { needsApiKey: false, needsEndpoint: false, needsModelDownload: false },
    configFields: ['voiceId', 'rate'],
  },
  isAvailable: () => ({ ok: true }),
  async listVoices() {
    return []
  },
  async *synthesize() {
    throw new InternalError('System speech requires the desktop renderer')
  },
}
export function remoteSpeech(id: string, label: string, endpoint?: string): TextToSpeechEngine {
  const eleven = id === 'elevenlabs'
  const kokoro = id === 'kokoro'
  const url = (c: EngineConfig) => (endpoint || c.endpoint!).replace(/\/(v1\/?)?$/, '') + '/v1'
  return {
    descriptor: {
      id,
      label,
      direction: 'tts',
      kind: endpoint ? 'cloud' : 'self-hosted',
      runsIn: 'main',
      capabilities: {
        streamingAudio: true,
        ...(kokoro ? { languages: ['en-US', 'en-GB', 'es', 'fr', 'hi', 'it', 'ja', 'pt-BR', 'zh'] } : {}),
        needsApiKey: !!endpoint,
        needsEndpoint: !endpoint,
        needsModelDownload: false,
      },
      configFields: endpoint ? ['model', 'voiceId', 'rate'] : ['endpoint', 'model', 'voiceId', 'rate'],
    },
    isAvailable: async (c) =>
      eleven && !c.voiceId ? { ok: false, reason: t('errors.voice.selectElevenVoice') } : ready(id, c, !!endpoint),
    async testConnection(c) {
      if (endpoint && !eleven) return ready(id, c, true)
      const status = await ready(id, c, !!endpoint)
      if (!status.ok) return status
      try {
        const response = await request(
          id, url(c) + (eleven ? '/voices' : '/audio/voices'),
          null, AbortSignal.timeout(8000), undefined, eleven ? 'xi' : 'Bearer',
        )
        const data = await response.json()
        const items = data.voices ?? data.data ?? data
        if (!Array.isArray(items) || !items.length)
          return { ok: false, reason: t('errors.voice.invalidResponse') }
        return { ok: true }
      } catch (error) {
        return { ok: false, reason: error instanceof VoiceError ? error.message : t('errors.voice.invalidResponse') }
      }
    },
    async listVoices(c) {
      if ((endpoint && !eleven) || !(await ready(id, c, !!endpoint)).ok) return []
      try {
        const response = await request(
          id,
          url(c) + (eleven ? '/voices' : '/audio/voices'),
          null,
          AbortSignal.timeout(8000),
          undefined,
          eleven ? 'xi' : 'Bearer',
        )
        const data = await response.json()
        const items = data.voices ?? data.data ?? data
        if (!Array.isArray(items)) return []
        return items.flatMap((v): Voice[] => {
          const key = v?.voice_id ?? v?.id ?? v
          return typeof key === 'string' ? [{ id: key, label: v.name ?? key }] : []
        })
      } catch {
        return []
      }
    },
    async *synthesize(text, c) {
      const route = eleven ? '/text-to-speech/' + encodeURIComponent(c.voiceId!) + '/stream' : '/audio/speech'
      const body = eleven
        ? {
            text,
            model_id: c.model || 'eleven_multilingual_v2',
            voice_settings: { speed: Math.min(1.2, Math.max(0.7, c.rate ?? 1)) },
          }
        : {
            input: text,
            model: c.model || (kokoro ? 'kokoro' : 'tts-1'),
            voice: c.voiceId || (kokoro ? 'af_bella' : 'alloy'),
            speed: c.rate ?? 1,
            response_format: 'mp3',
          }
      const res = await request(
        id,
        url(c) + route,
        JSON.stringify(body),
        deadline(c.signal),
        'application/json',
        eleven ? 'xi' : 'Bearer',
      )
      if (!res.body) throw new VoiceError(t('errors.voice.emptyResponse'))
      const reader = res.body.getReader()
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) return
          c.signal.throwIfAborted()
          yield { bytes: new Uint8Array(value).buffer, mime: res.headers.get('content-type') || 'audio/mpeg' }
        }
      } finally {
        await reader.cancel()
      }
    },
  }
}
