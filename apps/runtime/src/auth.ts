import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// Both directions are bound to both nonces and to a role label, so a proof
// one side produced can never be replayed as the other side's.
function proof(token: string, role: 'server' | 'client', clientNonce: string, serverNonce: string): string {
  return createHmac('sha256', token).update(`agentkeeperd/${role}\n${clientNonce}\n${serverNonce}`).digest('hex')
}

export function newNonce(): string {
  return randomBytes(32).toString('hex')
}

export function serverProof(token: string, clientNonce: string, serverNonce: string): string {
  return proof(token, 'server', clientNonce, serverNonce)
}

export function clientProof(token: string, clientNonce: string, serverNonce: string): string {
  return proof(token, 'client', clientNonce, serverNonce)
}

export function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
