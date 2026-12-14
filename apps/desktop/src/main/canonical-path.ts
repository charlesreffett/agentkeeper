import fs from 'node:fs'
import path from 'node:path'

/** Paths are compared after symlink resolution: git prints real paths, while
 *  sessions keep the path createWorktree returned (e.g. /var vs /private/var).
 *  A path that no longer exists resolves through its parent. */
export function canonicalPath(p: string): string {
  const resolved = path.resolve(p)
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    try {
      return path.join(fs.realpathSync.native(path.dirname(resolved)), path.basename(resolved))
    } catch {
      return resolved
    }
  }
}
