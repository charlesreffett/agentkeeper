import { BridgeFailedError, RuntimeProtocolError } from '@agentkeeper/runtime'
import type { ConnectionStep } from '../shared/ipc-contract'

export const SSH_HOST_KEY = /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i
export const SSH_AUTH = /Permission denied \([\w,-]+\)|Too many authentication failures|No supported authentication methods/i
const SSH_UNREACHABLE = /Could not resolve hostname|connect to host .{1,255} port \d+:|Connection timed out|Operation timed out|No route to host|Network is unreachable|kex_exchange_identification|banner exchange/i
const TLS = /CERT|TLS|SSL|SIGNATURE|ISSUER|EPROTO/

const noted = new WeakMap<Error, ConnectionStep>()

export function noteStep(error: unknown, step: ConnectionStep): void {
  if (error instanceof Error && !noted.has(error)) noted.set(error, step)
}

/** Where a WebSocket that never opened stopped. */
export function networkStep(error: unknown): ConnectionStep | undefined {
  const { code = '', message = '' } = (error ?? {}) as { code?: string; message?: string }
  // The runtime itself answers 429, so that says nothing about the address.
  if (message.includes('Unexpected server response')) return message.includes('429') ? undefined : 'verify'
  return TLS.test(code) ? 'verify' : 'reach'
}

/** Undefined when the failure does not say: ssh exits with 255 for reasons it may not explain, and a timeout can be a login or a start. */
export function failedStep(error: unknown): ConnectionStep | undefined {
  if (error instanceof Error && noted.has(error)) return noted.get(error)
  if (error instanceof RuntimeProtocolError) return 'handshake'
  if (!(error instanceof BridgeFailedError)) return undefined
  switch (error.code) {
    case 'timeout': return undefined
    case 'auth-failed': return 'handshake'
    case 'exited': break
    default: return 'start'
  }
  if (error.exitCode === null) return undefined
  if (error.exitCode !== 255) return 'start'
  if (SSH_HOST_KEY.test(error.message)) return 'verify'
  if (SSH_AUTH.test(error.message)) return 'sign-in'
  return SSH_UNREACHABLE.test(error.message) ? 'reach' : undefined
}
