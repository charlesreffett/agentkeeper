import { expect, it } from 'vitest'
import { normalizeVoice } from './voice-settings'

it('provides optional Kokoro defaults without selecting it', () => {
  const settings = normalizeVoice()
  expect(settings.ttsEngineId).toBe('os-speech')
  expect(settings.engines.kokoro).toEqual({
    endpoint: 'http://127.0.0.1:8880/v1', model: 'kokoro', voiceId: 'af_bella',
  })
})

it('preserves custom Kokoro settings through normalization', () => {
  const settings = normalizeVoice({
    ttsEngineId: 'kokoro',
    engines: { kokoro: { endpoint: 'https://voice.example/v1', voiceId: 'af_sky', rate: 1.2 } },
  })
  expect(settings.ttsEngineId).toBe('kokoro')
  expect(settings.engines.kokoro).toEqual({
    endpoint: 'https://voice.example/v1', model: 'kokoro', voiceId: 'af_sky', rate: 1.2,
  })
  expect(normalizeVoice(settings)).toEqual(settings)
})
