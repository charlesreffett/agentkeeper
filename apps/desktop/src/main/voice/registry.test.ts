import { expect, it } from 'vitest'
import { Registry, VoiceError } from './registry'
import type { VoiceSettings } from '../../shared/voice'
const s = { sttEngineId: 'a', engines: {} } as VoiceSettings
const r = new Registry()
for (const id of ['b', 'a'])
  r.register({
    descriptor: {
      id,
      label: id,
      direction: 'stt',
      kind: 'os',
      runsIn: 'main',
      configFields: [],
      capabilities: { needsApiKey: false, needsEndpoint: false, needsModelDownload: false },
    },
    isAvailable: (cfg) => ({ ok: !cfg.model, reason: 'missing' }),
    transcribe: async () => ({ text: '' }),
  })
it('prefers selected', async () => expect((await r.resolve('stt', s)).engine.descriptor.id).toBe('a'))
it('reports fallback', async () =>
  expect(await r.resolve('stt', { ...s, engines: { a: { model: 'x' } } })).toMatchObject({
    reason: 'a: missing',
    engine: { descriptor: { id: 'b' } },
  }))
it('explains failure', async () =>
  expect(r.resolve('stt', { ...s, engines: { a: { model: 'x' }, b: { model: 'x' } } })).rejects.toThrow(
    'b: missing',
  ))
it('marks failure as user-readable', async () =>
  expect(r.resolve('stt', { ...s, engines: { a: { model: 'x' }, b: { model: 'x' } } })).rejects.toBeInstanceOf(
    VoiceError,
  ))
