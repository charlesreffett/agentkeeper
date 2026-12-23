import { onRuntimeEvent, runtimeModule } from '../runtime-link'
import type * as Tokens from './tokens'

/** Tokens and the audit log live in the runtime's database. */
export const remoteTokens = runtimeModule<typeof Tokens>('remoteTokens')

/** Lets transports drop connections a revoked token already opened. */
export function onTokenRevoked(listener: (tokenId: string) => void): () => void {
  return onRuntimeEvent((event) => {
    if (event.topic === 'remote.tokenRevoked') listener(event.payload.tokenId)
  })
}
