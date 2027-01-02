import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from '../atomic-file'

/** Called under the profile lock. This public identifier is independent of
 * the process, host name and connection credentials. It is not a secret. */
export function runtimeInstanceId(dir: string): string {
  const file = path.join(dir, 'instance-id')
  try {
    const id = fs.readFileSync(file, 'utf8').trim()
    if (!isRuntimeInstanceId(id)) throw new Error('Invalid runtime instance-id file') // i18n-ignore: daemon startup diagnosis
    return id
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const id = randomUUID()
  writeFileAtomic(file, id + '\n')
  return id
}

export function isRuntimeInstanceId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}
