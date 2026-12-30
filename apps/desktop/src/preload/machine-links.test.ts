import { expect, it, vi } from 'vitest'
import { IPC_CHANNELS, type AgentKeeperApi } from '../shared/ipc-contract'

const { exposeInMainWorld, invoke } = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn<(name: string, value: Pick<AgentKeeperApi, 'machineLinks'>) => void>(),
  invoke: vi.fn(),
}))
vi.mock('electron', () => ({ contextBridge: { exposeInMainWorld }, ipcRenderer: { invoke } }))

it('exposes only the broker method on the machine links bridge', async () => {
  await import('./index')
  const bridges = Object.fromEntries(exposeInMainWorld.mock.calls)
  expect(Object.keys(bridges.agentkeeper!.machineLinks)).toEqual(['request'])
  const request = { kind: 'list', runtimeId: 'local' } as const
  await bridges.agentkeeper!.machineLinks.request(request)
  expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.machineLinksRequest, request)
})
