import { AsyncLocalStorage } from 'node:async_hooks'
import type { AccessLevel, DeviceScope } from '../../shared/ipc-contract'
import { withAccessCeiling } from '../access-ceiling'

export interface DeviceCaller {
  id: string
  scopes: readonly DeviceScope[]
  maxAccess: AccessLevel
}

const callers = new AsyncLocalStorage<DeviceCaller>()

/** Runs work a paired device asked for, held to what that device may do. */
export function runAsDevice<T>(device: DeviceCaller, run: () => T): T {
  return callers.run(device, () => withAccessCeiling(device.maxAccess, run))
}

/** The device behind the current call, or null for the owner's own clients. */
export function callingDevice(): DeviceCaller | null {
  return callers.getStore() ?? null
}
