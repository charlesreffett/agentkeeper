import { onLocalRuntimeEvent, runtimeModule } from '../runtime-link'
import { LOCAL_RUNTIME_ID } from '../../shared/runtime-identity'
import type * as Tokens from './tokens'

/** Tokens and the audit log live in the runtime's database. */
export const remoteTokens = runtimeModule<typeof Tokens>('remoteTokens', LOCAL_RUNTIME_ID)

/** Lets transports drop connections a revoked token already opened. */
export function onTokenRevoked(listener: (tokenId: string) => void): () => void {
  return onLocalRuntimeEvent((event) => {
    if (event.topic === 'remote.tokenRevoked') listener(event.payload.tokenId)
  })
}
