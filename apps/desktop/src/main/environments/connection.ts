import type { EnvironmentConnectionTarget } from '../../shared/environments'
import type { RuntimeConnectionSetting } from '../../shared/ipc-contract'
import { sshTarget } from './ssh'

/** An environment as an ordinary SSH runtime connection. */
export function environmentConnection(target: EnvironmentConnectionTarget): Extract<RuntimeConnectionSetting, { kind: 'ssh' }> {
  return {
    kind: 'ssh',
    target: sshTarget(target.ssh),
    remoteCommand: target.remoteCommand,
    ...(target.ssh.profile ? { profile: target.ssh.profile } : {}),
    environment: { id: target.id, identity: target.ssh.identity },
  }
}
