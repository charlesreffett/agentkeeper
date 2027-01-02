import { safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { RuntimePermanentError } from '@agentkeeper/runtime'
import { runtimePaths } from './runtime/environment'
import { isRuntimeInstanceId } from './runtime/instance-id'
import { writeFileAtomic } from './atomic-file'
import type { NetworkCredential } from './runtime-network'

function file(id: string): string {
  if (!isRuntimeInstanceId(id)) throw new Error('Invalid network key ID') // i18n-ignore: internal
  return path.join(runtimePaths().userData, 'network-keys', id)
}

export function checkKeyStore(): void {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('Unlock the system keychain before pairing.') // i18n-ignore: system diagnosis
  }
}

export function storeNetworkKey(key: NetworkCredential): void {
  checkKeyStore()
  writeFileAtomic(file(key.instanceId), safeStorage.encryptString(JSON.stringify(key)).toString('base64'))
}

export function removeNetworkKey(id: string): void {
  fs.rmSync(file(id), { force: true })
}

export function networkKey(id: string): NetworkCredential {
  try {
    checkKeyStore()
    const key = JSON.parse(safeStorage.decryptString(Buffer.from(fs.readFileSync(file(id), 'utf8'), 'base64'))) as NetworkCredential
    if (key.instanceId === id) return key
  } catch { /* Missing key or locked keychain. */ }
  throw new RuntimePermanentError('Unlock the keychain or pair this desktop again.', 'auth') // i18n-ignore: system diagnosis
}
