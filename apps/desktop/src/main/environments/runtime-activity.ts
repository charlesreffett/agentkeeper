import { listActiveSessions } from '../agent'
import { connectedDevices } from '../remote/device-server'

export interface RuntimeActivity {
  activeSessions: number
  devices: number
}

/**
 * Answered by the runtime inside an environment. Read from the live agents,
 * because the status in the database can lag when no window is connected.
 */
export function runtimeActivity(): RuntimeActivity {
  const working = listActiveSessions().filter((agent) => ['starting', 'running', 'blocked'].includes(agent.status))
  return { activeSessions: new Set(working.map((agent) => agent.sessionLocalId)).size, devices: connectedDevices().size }
}
