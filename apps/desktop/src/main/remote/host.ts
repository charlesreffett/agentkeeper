import os from 'node:os'

/** What the servers need to know about the runtime they run in. */
export interface RemoteHost {
  instanceId?: string
  owner: string
  host: string
  profile: string
  /**
   * True only for a runtime the desktop app started on this computer. Phones
   * running old builds may then opt in to plain HTTP; no other runtime ever
   * opens an unencrypted listener.
   */
  plainHttpAllowed: boolean
}

let current: RemoteHost | null = null

export function configureRemoteHost(host: RemoteHost): void {
  current = host
}

export function remoteHost(): RemoteHost {
  return current ?? { owner: os.userInfo().username, host: os.hostname(), profile: 'default', plainHttpAllowed: false }
}
