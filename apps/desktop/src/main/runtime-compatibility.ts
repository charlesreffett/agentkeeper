import { checkCompatibility, RPC_ERRORS, RpcError, type RuntimeClient } from '@agentkeeper/runtime'
import { RUNTIME_METHOD_CONTRACT } from '../shared/runtime-contract'
import type { RuntimeConnectionInfo } from '../shared/ipc-contract'
import { RuntimeMethodMissingError } from './runtime-link'

export function outdatedRuntime(client: Pick<RuntimeClient, 'server'>, appVersion: string): RuntimeConnectionInfo['outdated'] {
  if (!client.server) return undefined
  const { outdated, missing } = checkCompatibility(client.server, RUNTIME_METHOD_CONTRACT)
  return outdated ? { appVersion, missing } : undefined
}

/**
 * Turns calls an older runtime cannot answer into an explanation. A runtime
 * that lists its methods is not asked at all; one too old to list them
 * answers "Method not found".
 */
export async function callSupported(
  client: Pick<RuntimeClient, 'server' | 'supports' | 'call'>,
  method: string,
  params: unknown[],
  explain: (runtimeVersion: string) => string,
): Promise<unknown> {
  const unsupported = () => new RuntimeMethodMissingError(explain(client.server?.version ?? '?'))
  if (!client.supports(method)) throw unsupported()
  try {
    return await client.call(method, params)
  } catch (error) {
    if (error instanceof RpcError && error.code === RPC_ERRORS.methodNotFound) throw unsupported()
    throw error
  }
}
