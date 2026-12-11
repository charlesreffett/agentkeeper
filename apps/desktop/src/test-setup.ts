import { beforeEach, vi } from 'vitest'

// Tests must never read or write the developer's real OS keychain, and CI
// runners have none. Every test gets an empty in-memory keychain instead;
// importing the native keytar module is avoided entirely.
const keychain = new Map<string, string>()
const account = (service: string, name: string) => `${service}\u0000${name}`

const fakeKeytar = {
  async getPassword(service: string, name: string): Promise<string | null> {
    return keychain.get(account(service, name)) ?? null
  },
  async setPassword(service: string, name: string, password: string): Promise<void> {
    keychain.set(account(service, name), password)
  },
  async deletePassword(service: string, name: string): Promise<boolean> {
    return keychain.delete(account(service, name))
  },
  async findCredentials(service: string): Promise<Array<{ account: string; password: string }>> {
    const prefix = `${service}\u0000`
    return [...keychain]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, password]) => ({ account: key.slice(prefix.length), password }))
  },
}

vi.mock('keytar', () => ({ default: fakeKeytar, ...fakeKeytar }))

beforeEach(() => keychain.clear())
