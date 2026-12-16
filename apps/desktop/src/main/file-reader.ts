import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import type { FileContent } from '../shared/ipc-contract'
import { t } from './translate'

export const MAX_FILE_BYTES = 2 * 1024 * 1024
/** How far Git looks for a NUL byte before it calls a file text. */
const BINARY_PROBE_BYTES = 8000

function isMissing(error: unknown): boolean {
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')
}

/** Reads a file for display. `root` must already be a directory the app may read. */
export async function readFileWithin(root: string, file: string, maxBytes = MAX_FILE_BYTES): Promise<FileContent> {
  let real: string
  try {
    real = await fs.realpath(path.resolve(root, file))
  } catch (error) {
    if (isMissing(error)) return { kind: 'missing' }
    throw error
  }
  const relative = path.relative(await fs.realpath(root), real)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(t('errors.ipc.fileOutsideProject'))
  }

  let handle: fs.FileHandle
  try {
    // The path is already resolved, so a symlink here was swapped in since. Opening
    // a pipe would otherwise wait for a writer. Windows has neither flag.
    handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch (error) {
    if (isMissing(error)) return { kind: 'missing' }
    throw error
  }
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) return { kind: 'missing' }
    const buffer = Buffer.alloc(Math.min(stat.size, maxBytes))
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    let bytes = buffer.subarray(0, length)
    if (bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { kind: 'binary' }
    const truncated = stat.size > maxBytes
    if (truncated && bytes.includes(10)) bytes = bytes.subarray(0, bytes.lastIndexOf(10))
    // `stream` drops a character that the cut left incomplete.
    return { kind: 'text', text: new TextDecoder().decode(bytes, { stream: truncated }), truncated }
  } finally {
    await handle.close()
  }
}
