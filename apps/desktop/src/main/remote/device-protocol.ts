import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'

// Wire contract for paired devices, specified in docs/runtime/device-protocol.md.

export const DEVICE_PATH = '/device'
export const DEVICE_PROTOCOL = 1

export const DEVICE_METHODS = {
  hello: 'device.hello',
  pair: 'device.pair',
  authenticate: 'device.authenticate',
  event: 'events.event',
} as const

const NONCE = /^[A-Za-z0-9_-]{43}$/

export function newDeviceNonce(): string {
  return randomBytes(32).toString('base64url')
}

export function isNonce(value: unknown): value is string {
  return typeof value === 'string' && NONCE.test(value)
}

interface Binding {
  /** SHA-256 of the certificate this connection was served with. */
  fingerprint: string
  serverNonce: string
  clientNonce: string
}

export function authText(binding: Binding, deviceId: string): string {
  return ['agentkeeper-device-auth-v1', binding.fingerprint, deviceId, binding.serverNonce, binding.clientNonce].join('\n')
}

export function pairText(binding: Binding, codeId: string, publicKey: string): string {
  return ['agentkeeper-device-pair-v1', binding.fingerprint, codeId, binding.serverNonce, binding.clientNonce, publicKey].join('\n')
}

export function secretKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

/** Shows knowledge of the code without sending it. `key` is `secretKey(secret)`. */
export function pairProof(key: Buffer, text: string): Buffer {
  return createHmac('sha256', key).update(text).digest()
}

export function provesSecret(key: Buffer, text: string, proof: unknown): boolean {
  if (typeof proof !== 'string') return false
  const given = Buffer.from(proof, 'base64url')
  const expected = pairProof(key, text)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Accepts only a P-256 key in its one canonical SPKI encoding. */
export function isDevicePublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 200) return false
  try {
    const key = createPublicKey({ key: Buffer.from(value, 'base64url'), format: 'der', type: 'spki' })
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
      && key.export({ format: 'der', type: 'spki' }).toString('base64url') === value
  } catch {
    return false
  }
}

/** ECDSA over SHA-256 with a DER signature, base64url. */
export function verifySignature(publicKey: string, text: string, signature: unknown): boolean {
  if (typeof signature !== 'string' || signature.length > 200) return false
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' })
    return verify('sha256', Buffer.from(text), key, Buffer.from(signature, 'base64url'))
  } catch {
    return false
  }
}
