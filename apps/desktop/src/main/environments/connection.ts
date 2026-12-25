import type { EnvironmentConnectionTarget } from '../../shared/environments'
import type { SshConnectionInput } from '../../shared/ipc-contract'
import type { RuntimeId } from '../../shared/runtime-identity'
import { sshTarget } from './ssh'

/** An environment as a saved SSH connection. */
export function environmentConnection(target: EnvironmentConnectionTarget, managedBy: RuntimeId): SshConnectionInput {
  return {
    target: sshTarget(target.ssh),
    remoteCommand: target.remoteCommand,
    ...(target.ssh.profile ? { profile: target.ssh.profile } : {}),
    name: target.name,
    environment: { id: target.id, identity: target.ssh.identity, managedBy },
  }
}
