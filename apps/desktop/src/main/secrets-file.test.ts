import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileSecretsBackend, InsecureKeyFileError } from './secrets-file'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-secrets-'))
  dirs.push(dir)
  return dir
}

describe('encrypted secrets file', () => {
  it('round trips values without writing them in plaintext', async () => {
    const dir = tempDir()
    const backend = new FileSecretsBackend({ dir, env: {} })
    await backend.set('anthropic-api-key', 'sk-ant-very-secret-value')
    expect(await backend.get('anthropic-api-key')).toBe('sk-ant-very-secret-value')
    expect(await backend.accounts()).toEqual(['anthropic-api-key'])
    const vault = fs.readFileSync(backend.vaultFile, 'utf8')
    expect(vault).not.toContain('very-secret')
    expect(fs.statSync(backend.vaultFile).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.join(dir, 'secrets.key')).mode & 0o777).toBe(0o600)
    await backend.delete('anthropic-api-key')
    expect(await backend.get('anthropic-api-key')).toBeNull()
  })

  it('cannot be read with another key, and a value cannot be moved to another account', async () => {
    const dir = tempDir()
    const backend = new FileSecretsBackend({ dir, env: {} })
    await backend.set('a', 'one')
    const vault = JSON.parse(fs.readFileSync(backend.vaultFile, 'utf8'))
    vault.entries.b = vault.entries.a
    fs.writeFileSync(backend.vaultFile, JSON.stringify(vault))
    await expect(backend.get('b')).rejects.toThrow()
    fs.writeFileSync(path.join(dir, 'secrets.key'), 'ab'.repeat(32), { mode: 0o600 })
    await expect(new FileSecretsBackend({ dir, env: {} }).get('a')).rejects.toThrow()
  })

  it('refuses a key file other users can read', async () => {
    const dir = tempDir()
    const keyFile = path.join(dir, 'custom.key')
    fs.writeFileSync(keyFile, 'cd'.repeat(32), { mode: 0o644 })
    fs.chmodSync(keyFile, 0o644)
    const backend = new FileSecretsBackend({ dir, env: { AGENTKEEPER_SECRETS_KEY_FILE: keyFile } })
    await expect(backend.set('a', 'b')).rejects.toBeInstanceOf(InsecureKeyFileError)
    expect(fs.existsSync(backend.vaultFile)).toBe(false)
  })

  it('reads the key from a systemd credential', async () => {
    const dir = tempDir()
    const credentials = tempDir()
    fs.writeFileSync(path.join(credentials, 'agentkeeper-secrets-key'), 'ef'.repeat(32), { mode: 0o600 })
    const backend = new FileSecretsBackend({ dir, env: { CREDENTIALS_DIRECTORY: credentials } })
    await backend.set('a', 'b')
    expect(backend.keySource).toBe(path.join(credentials, 'agentkeeper-secrets-key'))
    expect(fs.existsSync(path.join(dir, 'secrets.key'))).toBe(false)
  })
})
