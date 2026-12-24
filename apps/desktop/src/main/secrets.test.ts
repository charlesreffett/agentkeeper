import { expect, it, vi } from 'vitest'

const store = vi.hoisted(() => new Map<string, string>())
vi.mock('keytar', () => ({
  default: {
    getPassword: async (_service: string, account: string) => store.get(account) ?? null,
    setPassword: async (_service: string, account: string, value: string) => { store.set(account, value) },
    // Linux probes the keyring with this before trusting it.
    findCredentials: async () => [...store].map(([account, password]) => ({ account, password })),
  },
}))

import { redactText } from './remote/redact'
import { createPluginSecrets, harnessSecrets } from './secrets'

it('masks keychain values in remote output once they are read or written', async () => {
  store.set('harness:codex:key', 'plain words one')
  expect(redactText('got plain words one')).toBe('got plain words one')
  await harnessSecrets.get('codex', 'key')
  await createPluginSecrets('jira').set('pass', 'plain words two')
  expect(redactText('got plain words one, plain words two')).toBe('got [redacted], [redacted]')
})
