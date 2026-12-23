import { it, expect, vi } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { local } from './local'
const state = vi.hoisted(() => ({ path: '' }))
vi.mock('../../runtime/environment', () => ({ runtimePaths: () => ({ userData: tmpdir(), temp: tmpdir() }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))
vi.mock('../../secrets', () => ({ secrets: {} }))
vi.mock('nodejs-whisper', () => ({
  transcribeDetailed: async (path: string) => {
    state.path = path
    expect(readFileSync(path).readUInt32LE(24)).toBe(16000)
    return { text: 'Hello [BLANK_AUDIO]' }
  },
}))
it('removes temporary speech after inference', async () => {
  expect(await local.transcribe(new ArrayBuffer(200), { signal: new AbortController().signal })).toEqual({
    text: 'Hello',
  })
  expect(existsSync(state.path)).toBe(false)
})
it('does not start cancelled jobs', async () => {
  await expect(local.transcribe(new ArrayBuffer(4), { signal: AbortSignal.abort() })).rejects.toThrow()
})
