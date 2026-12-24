import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ProjectFolderCheck } from '../shared/ipc-contract'
import { t } from './translate'

// Runs on the runtime, so `~` and the existence check refer to the machine
// that will run the sessions, not the one showing the window.
export async function checkProjectFolder(input: unknown, home = os.homedir()): Promise<ProjectFolderCheck> {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return { ok: false, path: raw, error: t('errors.ipc.folderPathRequired') }
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? path.join(home, raw.slice(2)) : raw
  if (!path.isAbsolute(expanded)) return { ok: false, path: raw, error: t('errors.ipc.folderPathMustBeAbsolute', { path: raw }) }
  const resolved = path.resolve(expanded)
  try {
    const stats = await fs.stat(resolved)
    if (!stats.isDirectory()) return { ok: false, path: resolved, error: t('errors.ipc.folderIsNotADirectory', { path: resolved }) }
    await fs.access(resolved, fs.constants.R_OK | fs.constants.X_OK)
    return { ok: true, path: resolved }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, path: resolved, error: t('errors.ipc.folderDoesNotExist', { path: resolved }) }
    return { ok: false, path: resolved, error: t('errors.ipc.folderIsNotReadable', { path: resolved }) }
  }
}

export async function requireProjectFolder(input: unknown): Promise<string> {
  const check = await checkProjectFolder(input)
  if (!check.ok) throw new Error(check.error)
  return check.path
}
