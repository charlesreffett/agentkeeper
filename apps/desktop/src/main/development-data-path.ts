import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import path from 'node:path'

export type CheckoutKind = 'primary' | 'linked-worktree' | 'unknown'

export function detectCheckoutKind(appPath: string): CheckoutKind {
  let dir = path.resolve(appPath)
  for (;;) {
    try {
      // A linked worktree's `.git` is a file pointing at the main repository.
      return statSync(path.join(dir, '.git')).isDirectory() ? 'primary' : 'linked-worktree'
    } catch {
      const parent = path.dirname(dir)
      if (parent === dir) return 'unknown'
      dir = parent
    }
  }
}

export function developmentDataPath(options: {
  packaged: boolean
  appPath: string
  userDataPath: string
  override?: string
  checkoutKind?: CheckoutKind
}): string | null {
  if (options.packaged) return null
  if (options.override) return path.resolve(options.override)
  // The primary checkout is the everyday app for people who run from source,
  // so it keeps the real profile. Only linked worktrees (agent smoke tests)
  // get their own profile; Electron keys its single-instance lock by userData,
  // so a shared profile would make a smoke-test copy exit into the running app.
  const kind = options.checkoutKind ?? detectCheckoutKind(options.appPath)
  if (kind !== 'linked-worktree') return null
  const checkout = createHash('sha256').update(path.resolve(options.appPath)).digest('hex').slice(0, 16)
  return path.join(`${options.userDataPath}-dev`, checkout)
}
