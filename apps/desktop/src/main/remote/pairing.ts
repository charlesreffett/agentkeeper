import { randomBytes } from 'node:crypto'
import { isDevicePublicKey, pairText, provesSecret, secretKey, verifySignature } from './device-protocol'
import { addDevice, isKnownKey, liveDevice, onDeviceRevoked, type DeviceGrant, type StoredDevice } from './devices'

const LIFETIME_MS = 5 * 60_000
const MAX_LIVE_CODES = 5
const MAX_WRONG_PROOFS = 5

interface LiveCode {
  id: string
  /** Hash of the secret, which itself is only ever in the link. */
  key: Buffer
  grant: DeviceGrant
  createdBy: string
  expiresAt: number
  wrong: number
}

// Memory only: a restart ends every offer, and nothing on disk can be redeemed.
const codes = new Map<string, LiveCode>()
let changed: () => void = () => {}

/** Called when the last code may be gone, so an otherwise unused port can close. */
export function onPairingEnded(listener: () => void): void {
  changed = listener
}

function drop(id: string): void {
  if (codes.delete(id)) changed()
}

export function createCode(grant: DeviceGrant, createdBy: string, now = Date.now()): { id: string; code: string; expiresAt: number } {
  sweep(now)
  while (codes.size >= MAX_LIVE_CODES) codes.delete(codes.keys().next().value!)
  const id = randomBytes(9).toString('base64url')
  const secret = randomBytes(32).toString('base64url')
  const expiresAt = now + LIFETIME_MS
  codes.set(id, { id, key: secretKey(secret), grant, createdBy, expiresAt, wrong: 0 })
  setTimeout(() => drop(id), LIFETIME_MS).unref()
  return { id, code: `akp_${id}.${secret}`, expiresAt }
}

function sweep(now = Date.now()): void {
  for (const [id, code] of codes) if (code.expiresAt <= now) codes.delete(id)
}

export function hasLiveCode(): boolean {
  sweep()
  return codes.size > 0
}

export function cancelCode(id: string): void {
  drop(id)
}

export function cancelAllCodes(): void {
  codes.clear()
}

onDeviceRevoked((deviceId) => {
  for (const [id, code] of codes) if (code.createdBy === deviceId) codes.delete(id)
})

export interface PairRequest {
  codeId?: unknown
  name?: unknown
  publicKey?: unknown
  proof?: unknown
  signature?: unknown
}

/**
 * Redeems a code for a device, or returns null without saying why. Runs
 * without yielding, so two connections can never redeem the same code.
 */
export function redeemCode(
  request: PairRequest,
  binding: { fingerprint: string; serverNonce: string; clientNonce: string },
  now = Date.now(),
): StoredDevice | null {
  const code = typeof request.codeId === 'string' ? codes.get(request.codeId) : undefined
  if (!code || code.expiresAt <= now || !isDevicePublicKey(request.publicKey)) return null
  const text = pairText(binding, code.id, request.publicKey)
  if (!provesSecret(code.key, text, request.proof)) {
    if (++code.wrong >= MAX_WRONG_PROOFS) drop(code.id)
    return null
  }
  if (!verifySignature(request.publicKey, text, request.signature) || isKnownKey(request.publicKey)) return null
  // A code is only as good as the device that made it.
  if (code.createdBy !== 'owner' && !liveDevice(code.createdBy)?.scopes.includes('admin')) {
    drop(code.id)
    return null
  }
  codes.delete(code.id)
  return addDevice({ name: deviceName(request.name), publicKey: request.publicKey, grant: code.grant, pairedBy: code.createdBy })
}

function deviceName(value: unknown): string {
  // Names are shown in lists and terminals: no control or direction characters.
  const name = typeof value === 'string' ? value.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 80) : ''
  return name || 'Unnamed device' // i18n-ignore: stored fallback
}
