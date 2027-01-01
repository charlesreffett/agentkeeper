import { randomUUID } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { ACCESS_LEVELS, DEVICE_SCOPES, type AccessLevel, type DeviceScope } from '../../shared/ipc-contract'
import { accessAllows } from '../access-ceiling'
import { getDb } from '../db/index'
import { remoteDevices } from '../db/schema'
import { t } from '../translate'
import { callingDevice } from './caller'
import { RemoteError } from './errors'

const LAST_USED_RESOLUTION_MS = 30_000
const OWNER = 'owner'

export type StoredDevice = typeof remoteDevices.$inferSelect

export interface DeviceGrant {
  scopes: DeviceScope[]
  maxAccess: AccessLevel
}

const revokedListeners = new Set<(deviceId: string) => void>()

export function onDeviceRevoked(listener: (deviceId: string) => void): () => void {
  revokedListeners.add(listener)
  return () => { revokedListeners.delete(listener) }
}

/**
 * Turns a request into a grant that means what it says: admin implies the
 * rest, full access implies admin, and a device can hand on no more than it
 * holds itself.
 */
export function resolveGrant(input: { scopes?: unknown; maxAccess?: unknown }): DeviceGrant {
  const requested: unknown[] = Array.isArray(input.scopes) ? input.scopes : []
  const known = DEVICE_SCOPES.filter((scope) => requested.includes(scope))
  const admin = known.includes('admin') || known.includes('owner')
  const maxAccess = input.maxAccess as AccessLevel
  if (!known.length || known.length !== new Set(requested).size || !ACCESS_LEVELS.includes(maxAccess)
    || (maxAccess === 'full' && !admin)) {
    throw new RemoteError(400, t('errors.remote.invalidDevice'))
  }
  const caller = callingDevice()
  if (known.includes('owner')) {
    // Lasting access equal to the owner's own: no device may hand it on, whatever it holds.
    if (caller) throw new RemoteError(403, t('errors.remote.ownerLink'))
    return { scopes: [...DEVICE_SCOPES], maxAccess: 'full' }
  }
  const grant: DeviceGrant = admin
    ? { scopes: ['read', 'control', 'admin'], maxAccess: 'full' }
    : { scopes: known.includes('control') ? ['read', 'control'] : ['read'], maxAccess: known.includes('control') ? maxAccess : 'read' }
  if (caller && (!grant.scopes.every((scope) => caller.scopes.includes(scope)) || !accessAllows(caller.maxAccess, grant.maxAccess))) {
    throw new RemoteError(403, 'A device cannot grant more than it holds.') // i18n-ignore: wire protocol
  }
  return grant
}

export function grantedBy(): string {
  return callingDevice()?.id ?? OWNER
}

export function addDevice(input: { name: string; publicKey: string; grant: DeviceGrant; pairedBy: string }): StoredDevice {
  const row: StoredDevice = {
    id: randomUUID(),
    name: input.name,
    publicKey: input.publicKey,
    scopes: input.grant.scopes,
    maxAccess: input.grant.maxAccess,
    pairedBy: input.pairedBy,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    revokedAt: null,
  }
  getDb().insert(remoteDevices).values(row).run()
  return row
}

/** Revoked keys stay on file, so a lost key cannot be registered again. */
export function isKnownKey(publicKey: string): boolean {
  return !!getDb().select({ id: remoteDevices.id }).from(remoteDevices).where(eq(remoteDevices.publicKey, publicKey)).get()
}

/** The device while it may still connect. Read from the database every time. */
export function liveDevice(id: string): StoredDevice | null {
  return getDb().select().from(remoteDevices).where(and(eq(remoteDevices.id, id), isNull(remoteDevices.revokedAt))).get() ?? null
}

export function listDevices(): StoredDevice[] {
  return getDb().select().from(remoteDevices).where(isNull(remoteDevices.revokedAt)).orderBy(desc(remoteDevices.createdAt)).all()
}

export function touchDevice(device: StoredDevice): void {
  const now = Date.now()
  if (now - (device.lastUsedAt ?? 0) < LAST_USED_RESOLUTION_MS) return
  getDb().update(remoteDevices).set({ lastUsedAt: now }).where(eq(remoteDevices.id, device.id)).run()
}

export function revokeDevice(id: string): boolean {
  const changed = getDb().update(remoteDevices).set({ revokedAt: Date.now() })
    .where(and(eq(remoteDevices.id, id), isNull(remoteDevices.revokedAt))).run().changes > 0
  if (changed) for (const listener of revokedListeners) listener(id)
  return changed
}

export function revokeAllDevices(): void {
  for (const device of listDevices()) revokeDevice(device.id)
}

export function pairedByDevice(device: StoredDevice): string | null {
  return device.pairedBy === OWNER ? null : device.pairedBy
}
