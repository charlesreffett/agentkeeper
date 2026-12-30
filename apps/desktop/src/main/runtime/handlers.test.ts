import os from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../shared/ipc-contract'
import { PEER_REQUEST_METHOD, RUNTIME_CHANNEL_KEYS, TRUSTED_RUNTIME_CHANNEL_KEYS } from '../../shared/runtime-protocol'
import { RUNTIME_SETTINGS_METHODS } from '../../shared/settings-ownership'
import { createRuntimeHandlers } from './handlers'

vi.mock('./environment', () => ({
  runtimePaths: () => ({ userData: os.tmpdir(), temp: os.tmpdir() }),
  runtimeInfo: () => ({ version: 'test', packaged: false }),
}))

describe('runtime handlers', () => {
  const handlers = createRuntimeHandlers()

  it('serve only forwarded channels and explicit owner methods', () => {
    const forwarded = [...RUNTIME_CHANNEL_KEYS.map((key) => IPC_CHANNELS[key]), ...Object.values(RUNTIME_SETTINGS_METHODS), PEER_REQUEST_METHOD].sort()
    expect([...handlers.keys()].sort()).toEqual(forwarded)
  })

  it('mark only forwarded channels as trusted', () => {
    for (const key of TRUSTED_RUNTIME_CHANNEL_KEYS) expect(RUNTIME_CHANNEL_KEYS).toContain(key)
  })
})
