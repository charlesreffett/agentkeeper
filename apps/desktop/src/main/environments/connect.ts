import type * as EnvironmentService from './index'
import { runtimeModule } from '../runtime-link'
import { runtimePaths } from '../runtime/environment'
import type { CreateEnvironmentInput, EnvironmentInfo } from '../../shared/environments'
import type { RuntimeConnectionSetting } from '../../shared/ipc-contract'
import { environmentConnection } from './connection'
import { ensureLoginKey, environmentsDir, pinHostKey } from './ssh'

// Desktop side. The environment authorizes this computer's own key at
// creation, and this computer keeps its own pin, so it connects directly even
// when the runtime that created the environment is on another machine.
const service = runtimeModule<typeof EnvironmentService>('environmentService')

export function createEnvironment(input: CreateEnvironmentInput): Promise<EnvironmentInfo> {
  return service.create(input, [ensureLoginKey(environmentsDir(runtimePaths().userData))])
}

/** Pins the environment's host key here and returns it as an ordinary SSH runtime connection. */
export async function prepareEnvironmentConnection(id: string): Promise<RuntimeConnectionSetting> {
  const target = await service.connectionTarget(id)
  pinHostKey(environmentsDir(runtimePaths().userData), target.id, target.ssh.hostKey)
  return environmentConnection(target)
}
