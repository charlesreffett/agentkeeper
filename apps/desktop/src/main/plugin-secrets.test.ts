import { beforeEach, describe, expect, it, vi } from 'vitest'

const keychain = vi.hoisted(() => ({ entries: new Map<string, string>(), refuseWrites: false }))
const key = (service: string, account: string) => `${service}\u0000${account}`
vi.mock('keytar', () => ({
  default: {
    getPassword: async (service: string, account: string) => keychain.entries.get(key(service, account)) ?? null,
    setPassword: async (service: string, account: string, value: string) => { if (!keychain.refuseWrites) keychain.entries.set(key(service, account), value) },
    deletePassword: async (service: string, account: string) => keychain.entries.delete(key(service, account)),
    findCredentials: async (service: string) => [...keychain.entries]
      .filter(([entry]) => entry.startsWith(`${service}\u0000`))
      .map(([entry, password]) => ({ account: entry.slice(service.length + 1), password })),
  },
}))

import { createPluginSecrets } from './secrets'

const LEGACY = 'agentkeeper:jira'
const SHARED = 'orchestral-ai'

describe('plugin secrets', () => {
  beforeEach(() => { keychain.entries.clear(); keychain.refuseWrites = false })

  it('moves values from the plugin\'s old keychain service, which was the live one', async () => {
    keychain.entries.set(key(LEGACY, 'token'), 'live')
    keychain.entries.set(key(LEGACY, 'https://example.atlassian.net'), 'site')
    keychain.entries.set(key(SHARED, 'plugin:jira:token'), 'stale')
    keychain.entries.set(key('agentkeeper:github', 'token'), 'other plugin')
    const secrets = createPluginSecrets('jira')
    await secrets.adoptLegacy()
    expect(await secrets.get('token')).toBe('live')
    expect(await secrets.get('https://example.atlassian.net')).toBe('site')
    expect([...keychain.entries.keys()].filter((entry) => entry.startsWith(LEGACY))).toEqual([])
    expect(keychain.entries.get(key('agentkeeper:github', 'token'))).toBe('other plugin')

    await secrets.set('token', 'newer')
    await secrets.adoptLegacy()
    expect(await secrets.get('token')).toBe('newer')
  })

  it('keeps the old value when the new one cannot be read back', async () => {
    keychain.entries.set(key(LEGACY, 'token'), 'live')
    keychain.refuseWrites = true
    await expect(createPluginSecrets('jira').adoptLegacy()).rejects.toThrow('Could not move')
    expect(keychain.entries.get(key(LEGACY, 'token'))).toBe('live')
  })

  it('clears one plugin without touching a plugin whose ID starts the same', async () => {
    await createPluginSecrets('jira').set('token', 'a')
    await createPluginSecrets('jira-extra').set('token', 'b')
    keychain.entries.set(key(LEGACY, 'old'), 'c')
    await createPluginSecrets('jira').clear()
    expect([...keychain.entries.values()]).toEqual(['b'])
  })
})
