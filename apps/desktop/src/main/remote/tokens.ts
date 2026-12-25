import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { and, desc, eq, isNull, lt } from 'drizzle-orm'
import { getDb } from '../db/index'
import { remoteAudit, remoteDevices, remoteTokens } from '../db/schema'
import {
  REMOTE_SCOPES,
  type IssuedRemoteToken,
  type IssueRemoteTokenInput,
  type RemoteAuditEntry,
  type RemoteAuditResult,
  type RemoteClient,
  type RemoteToken,
} from '../../shared/ipc-contract'
import { t } from '../translate'

const SECRET_PREFIX = 'akr_'
const MAX_AUDIT_ROWS = 10_000
const MAX_AUDIT_AGE_MS = 30 * 86_400_000
const PRUNE_EVERY = 200
const LAST_USED_RESOLUTION_MS = 30_000
const MAX_UNAUTHORIZED_ROWS_PER_MINUTE = 30

type Row = typeof remoteTokens.$inferSelect

const revokedListeners = new Set<(tokenId: string) => void>()

/** Lets transports drop connections a revoked token already opened. */
export function onTokenRevoked(listener: (tokenId: string) => void): () => void {
  revokedListeners.add(listener)
  return () => { revokedListeners.delete(listener) }
}

// Secrets carry 256 random bits, so a fast hash is enough: there is no
// dictionary to search if the database leaks.
function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

function toToken(row: Row): RemoteToken {
  return {
    id: row.id,
    name: row.name,
    client: row.client,
    scopes: row.scopes,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
  }
}

function isExpired(token: Pick<RemoteToken, 'expiresAt'>, now = Date.now()): boolean {
  return token.expiresAt !== null && token.expiresAt <= now
}

function insertToken(input: Omit<IssueRemoteTokenInput, 'expiresAt'> & { expiresAt: number | null }, secret: string): RemoteToken {
  const row: Row = {
    id: randomUUID(),
    name: input.name,
    client: input.client,
    scopes: input.scopes,
    secretHash: hashSecret(secret),
    createdAt: Date.now(),
    lastUsedAt: null,
    expiresAt: input.expiresAt,
    revokedAt: null,
  }
  getDb().insert(remoteTokens).values(row).run()
  return toToken(row)
}

export function issueToken(input: IssueRemoteTokenInput): IssuedRemoteToken {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : ''
  if (!name) throw new Error(t('errors.remote.tokenNameRequired'))
  if (input.client !== 'mobile' && input.client !== 'mcp') throw new Error(t('errors.remote.invalidToken'))
  const requested = Array.isArray(input.scopes) ? input.scopes : []
  const scopes = REMOTE_SCOPES.filter((scope) => requested.includes(scope))
  // Debug tools exist only on the MCP endpoint.
  if (!scopes.length || scopes.length !== new Set(requested).size || (input.client === 'mobile' && scopes.includes('debug'))) {
    throw new Error(t('errors.remote.invalidToken'))
  }
  const expiresAt = input.expiresAt ?? null
  if (expiresAt !== null && !(Number.isFinite(expiresAt) && expiresAt > Date.now())) {
    throw new Error(t('errors.remote.expiryInPast'))
  }
  const secret = SECRET_PREFIX + randomBytes(32).toString('base64url')
  return { token: insertToken({ name, client: input.client, scopes, expiresAt }, secret), secret }
}

export function listTokens(): RemoteToken[] {
  return getDb().select().from(remoteTokens).where(isNull(remoteTokens.revokedAt))
    .orderBy(desc(remoteTokens.createdAt)).all().map(toToken)
}

export function hasUsableToken(client: RemoteClient): boolean {
  return listTokens().some((token) => token.client === client && !isExpired(token))
}

/** Rows are kept so the audit log can still name the token. */
export function revokeToken(id: string): boolean {
  const changed = getDb().update(remoteTokens).set({ revokedAt: Date.now() })
    .where(and(eq(remoteTokens.id, id), isNull(remoteTokens.revokedAt))).run().changes > 0
  if (changed) for (const listener of revokedListeners) listener(id)
  return changed
}

export function revokeAllTokens(): void {
  for (const token of listTokens()) revokeToken(token.id)
}

/** True while the token may still be used; for connections that outlive a request. */
export function isTokenLive(id: string): boolean {
  const row = getDb().select().from(remoteTokens).where(and(eq(remoteTokens.id, id), isNull(remoteTokens.revokedAt))).get()
  return !!row && !isExpired(row)
}

/**
 * Checks an Authorization header against the live tokens for one client kind.
 * Every candidate is compared in constant time, without stopping at a match.
 * The database is read each time, so revoking takes effect on the next request.
 */
export function authenticate(authorization: string | undefined, client: RemoteClient): RemoteToken | null {
  const provided = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1]
  if (!provided) return null
  const digest = Buffer.from(hashSecret(provided), 'hex')
  let match: Row | null = null
  for (const row of getDb().select().from(remoteTokens).where(isNull(remoteTokens.revokedAt)).all()) {
    if (timingSafeEqual(digest, Buffer.from(row.secretHash, 'hex'))) match = row
  }
  if (!match || match.client !== client || isExpired(match)) return null
  const now = Date.now()
  if (now - (match.lastUsedAt ?? 0) > LAST_USED_RESOLUTION_MS) {
    getDb().update(remoteTokens).set({ lastUsedAt: now }).where(eq(remoteTokens.id, match.id)).run()
  }
  return toToken(match)
}

/**
 * Moves the pre-token mobile secret into the store so paired phones keep
 * working. Safe to call again if the settings write after it failed.
 */
export function adoptMobileSecret(secret: string, name: string): void {
  const exists = getDb().select({ id: remoteTokens.id }).from(remoteTokens)
    .where(eq(remoteTokens.secretHash, hashSecret(secret))).get()
  if (!exists) insertToken({ name, client: 'mobile', scopes: ['read', 'control'], expiresAt: null }, secret)
}

// ─── Audit log ──────────────────────────────────────────────────────────────

let sincePrune = PRUNE_EVERY
let unauthorizedWindow = { start: 0, count: 0 }

export function recordAudit(entry: {
  tokenId: string | null
  deviceId?: string | null
  client: RemoteClient
  action: string
  result: RemoteAuditResult
  address: string | null
}): void {
  const now = Date.now()
  // Anyone who can reach the port can cause these; a flood must not push real
  // activity out of the retained window.
  if (entry.result === 'unauthorized') {
    if (now - unauthorizedWindow.start > 60_000) unauthorizedWindow = { start: now, count: 0 }
    if (++unauthorizedWindow.count > MAX_UNAUTHORIZED_ROWS_PER_MINUTE) return
  }
  try {
    getDb().insert(remoteAudit).values({ ...entry, action: entry.action.slice(0, 200), createdAt: now }).run()
    if (++sincePrune >= PRUNE_EVERY) {
      sincePrune = 0
      pruneAudit(now)
    }
  } catch (error) {
    console.error('[remote] audit write failed:', error)
  }
}

export function pruneAudit(now = Date.now(), maxRows = MAX_AUDIT_ROWS): void {
  getDb().delete(remoteAudit).where(lt(remoteAudit.createdAt, now - MAX_AUDIT_AGE_MS)).run()
  const oldestKept = getDb().select({ id: remoteAudit.id }).from(remoteAudit)
    .orderBy(desc(remoteAudit.id)).limit(1).offset(maxRows - 1).get()
  if (oldestKept) getDb().delete(remoteAudit).where(lt(remoteAudit.id, oldestKept.id)).run()
}

export function listAudit(limit = 200): RemoteAuditEntry[] {
  return getDb().select({
    id: remoteAudit.id,
    tokenId: remoteAudit.tokenId,
    tokenName: remoteTokens.name,
    deviceId: remoteAudit.deviceId,
    deviceName: remoteDevices.name,
    client: remoteAudit.client,
    action: remoteAudit.action,
    result: remoteAudit.result,
    address: remoteAudit.address,
    createdAt: remoteAudit.createdAt,
  }).from(remoteAudit).leftJoin(remoteTokens, eq(remoteAudit.tokenId, remoteTokens.id))
    .leftJoin(remoteDevices, eq(remoteAudit.deviceId, remoteDevices.id))
    .orderBy(desc(remoteAudit.id)).limit(Math.min(Math.max(1, Math.trunc(limit) || 200), 1_000)).all()
}
