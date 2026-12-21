import { createHash } from 'node:crypto'
import path from 'node:path'

export function developmentDataPath(options: {
  packaged: boolean
  appPath: string
  userDataPath: string
  override?: string
}): string | null {
  if (options.packaged) return null
  if (options.override) return path.resolve(options.override)
  // Electron keys its single-instance lock by userData. Each checkout needs
  // its own profile so a smoke-test copy doesn't exit into the running app.
  const checkout = createHash('sha256').update(path.resolve(options.appPath)).digest('hex').slice(0, 16)
  return path.join(`${options.userDataPath}-dev`, checkout)
}
