import { runtimePaths } from '../runtime/environment'
import fs from 'node:fs/promises'
import path from 'node:path'
import { SECRET_KEYS, secrets } from '../secrets'
import { createSelfSignedIdentity, identityMatches, type TlsIdentity } from './certificate'
import { lanInterfaces, localHostNames } from './listener'

let pending: Promise<TlsIdentity> | null = null

export function certificatePath(): string {
  return path.join(runtimePaths().userData, 'remote-certificate.pem')
}

async function load(): Promise<TlsIdentity | null> {
  const stored = await secrets.get(SECRET_KEYS.remoteTlsIdentity)
  if (!stored) return null
  try {
    const identity = JSON.parse(stored) as TlsIdentity
    return identityMatches(identity) ? identity : null
  } catch {
    return null
  }
}

async function create(): Promise<TlsIdentity> {
  const identity = createSelfSignedIdentity([
    'localhost', '127.0.0.1', '::1', ...localHostNames(), ...lanInterfaces().map((i) => i.address),
  ])
  await secrets.set(SECRET_KEYS.remoteTlsIdentity, JSON.stringify(identity))
  return identity
}

async function publish(identity: TlsIdentity): Promise<TlsIdentity> {
  // Clients without fingerprint pinning need the public certificate as a file.
  await fs.writeFile(certificatePath(), identity.cert)
  return identity
}

/**
 * The keychain-held self-signed identity, generated on first use. It is reused
 * for good, because every paired device pins its fingerprint.
 */
export function getTlsIdentity(): Promise<TlsIdentity> {
  pending ??= load().then(async (identity) => publish(identity ?? await create())).catch((error) => {
    pending = null
    throw error
  })
  return pending
}

export async function regenerateTlsIdentity(): Promise<void> {
  pending = create().then(publish)
  try {
    await pending
  } catch (error) {
    pending = null
    throw error
  }
}

/** Forgets the cached identity after a reset removed it from the keychain. */
export function forgetTlsIdentity(): void {
  pending = null
}
