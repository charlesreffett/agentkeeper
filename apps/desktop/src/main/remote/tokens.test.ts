import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from '../db/index'
import {
  adoptMobileSecret, authenticate, hasUsableToken, issueToken, isTokenLive, listAudit, listTokens, onTokenRevoked, pruneAudit, recordAudit, revokeToken,
} from './tokens'

let dir: string
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-tokens-'))
  await initDb(dir, 'test')
})
afterAll(() => { getRawSqlite().close(); fs.rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => { getRawSqlite().exec('DELETE FROM remote_tokens; DELETE FROM remote_audit') })

it('stores only a hash and authenticates the secret for its own client', () => {
  const { token, secret } = issueToken({ name: ' CLI ', client: 'mcp', scopes: ['control', 'read'] })
  expect(token).toMatchObject({ name: 'CLI', scopes: ['read', 'control'], expiresAt: null })
  expect(JSON.stringify(getRawSqlite().prepare('SELECT * FROM remote_tokens').all())).not.toContain(secret)
  expect(authenticate(`Bearer ${secret}`, 'mcp')?.id).toBe(token.id)
  expect(authenticate(`Bearer ${secret}`, 'mobile')).toBeNull()
  for (const header of [undefined, '', secret, `Bearer ${secret}x`, 'Bearer ', `Basic ${secret}`]) expect(authenticate(header, 'mcp')).toBeNull()
  expect(listTokens()[0]!.lastUsedAt).not.toBeNull()
})

it('revokes at once and tells open connections', () => {
  const { token, secret } = issueToken({ name: 'a', client: 'mcp', scopes: ['read'] })
  const revoked = vi.fn()
  const stop = onTokenRevoked(revoked)
  expect(revokeToken(token.id)).toBe(true)
  expect(revokeToken(token.id)).toBe(false)
  stop()
  expect(revoked.mock.calls).toEqual([[token.id]])
  expect(authenticate(`Bearer ${secret}`, 'mcp')).toBeNull()
  expect(isTokenLive(token.id)).toBe(false)
  expect(listTokens()).toEqual([])
})

it('stops accepting expired tokens', () => {
  const { token, secret } = issueToken({ name: 'a', client: 'mcp', scopes: ['read'], expiresAt: Date.now() + 60_000 })
  expect(hasUsableToken('mcp')).toBe(true)
  getRawSqlite().prepare('UPDATE remote_tokens SET expires_at = ?').run(Date.now() - 1)
  expect(authenticate(`Bearer ${secret}`, 'mcp')).toBeNull()
  expect(hasUsableToken('mcp')).toBe(false)
  expect(isTokenLive(token.id)).toBe(false)
})

it('rejects invalid requests for a token', () => {
  expect(() => issueToken({ name: ' ', client: 'mcp', scopes: ['read'] })).toThrow()
  expect(() => issueToken({ name: 'a', client: 'mcp', scopes: [] })).toThrow()
  expect(() => issueToken({ name: 'a', client: 'mcp', scopes: ['admin' as never, 'read'] })).toThrow()
  expect(() => issueToken({ name: 'a', client: 'mobile', scopes: ['read', 'debug'] })).toThrow()
  expect(() => issueToken({ name: 'a', client: 'mcp', scopes: ['read'], expiresAt: 1 })).toThrow()
})

it('adopts the old mobile secret once', () => {
  const secret = 'a'.repeat(64)
  adoptMobileSecret(secret, 'Phone')
  adoptMobileSecret(secret, 'Phone')
  expect(listTokens()).toHaveLength(1)
  expect(authenticate(`Bearer ${secret}`, 'mobile')?.scopes).toEqual(['read', 'control'])
})

it('keeps token names in the audit log after revocation and limits retention', () => {
  const { token } = issueToken({ name: 'CLI', client: 'mcp', scopes: ['read'] })
  const entry = { tokenId: token.id, client: 'mcp' as const, result: 'ok' as const, address: '127.0.0.1' }
  for (let i = 0; i < 5; i++) recordAudit({ ...entry, action: `tool-${i}` })
  revokeToken(token.id)
  expect(listAudit()[0]).toMatchObject({ tokenName: 'CLI', action: 'tool-4' })
  pruneAudit(Date.now(), 3)
  expect(listAudit().map((e) => e.action)).toEqual(['tool-4', 'tool-3', 'tool-2'])
  pruneAudit(Date.now() + 31 * 86_400_000)
  expect(listAudit()).toEqual([])
})

it('caps rows written for unauthorized requests', () => {
  for (let i = 0; i < 100; i++) recordAudit({ tokenId: null, client: 'mcp', action: 'POST /mcp', result: 'unauthorized', address: null })
  expect(listAudit().length).toBeLessThanOrEqual(30)
})
