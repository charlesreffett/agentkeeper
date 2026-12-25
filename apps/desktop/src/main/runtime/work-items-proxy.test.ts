import { describe, expect, it, vi } from 'vitest'
import type { WorkItem, WorkItemProvider } from '@agentkeeper/sdk'
import { WorkItemRegistryImpl } from '../plugins'
import { runtimeWorkItemRegistry } from './work-items-proxy'

const item = (source: string): WorkItem => ({ id: '1', source, externalRef: 'X-1', title: source, body: '', status: 'open', links: [] })
const provider = (id: string): WorkItemProvider => ({ id, label: id, list: async () => [item(id)], get: async () => item(id) })

function registry(available = true) {
  const local = new WorkItemRegistryImpl()
  local.register(provider('github'))
  const call = vi.fn(async (op: string) => op === 'list' ? [item('mail'), item('github')] : item('mail'))
  return { call, items: runtimeWorkItemRegistry(local, { available: () => available, call }) }
}

describe('work items in the runtime', () => {
  it('answers from a provider that runs here without asking a client', async () => {
    const { call, items } = registry()
    expect(await items.get({ sourceId: 'github', itemId: '1' })).toMatchObject({ source: 'github' })
    expect(await items.list('github')).toHaveLength(1)
    expect(call).not.toHaveBeenCalled()
  })

  it('asks the client for its own providers and lists a plugin placed in both once', async () => {
    const { call, items } = registry()
    expect(await items.get({ sourceId: 'mail', itemId: '1' })).toMatchObject({ source: 'mail' })
    expect(call).toHaveBeenCalledWith('get', [{ sourceId: 'mail', itemId: '1' }])
    expect((await items.list()).map((entry) => entry.source)).toEqual(['github', 'mail'])
  })

  it('still lists its own items with no client connected', async () => {
    const { call, items } = registry(false)
    expect((await items.list()).map((entry) => entry.source)).toEqual(['github'])
    expect(call).not.toHaveBeenCalled()
  })
})
