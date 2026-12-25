import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { FolderListing, ProjectFolderCheck } from '../shared/ipc-contract'
import { t } from './translate'

const MAX_FOLDERS = 1_000
const MAX_SCANNED = 100_000

function expandHome(value: string, home: string): string {
  return value === '~' ? home : value.startsWith('~/') ? path.join(home, value.slice(2)) : value
}

// Runs on the runtime, so `~` and the existence check refer to the machine
// that will run the sessions, not the one showing the window.
export async function checkProjectFolder(input: unknown, home = os.homedir()): Promise<ProjectFolderCheck> {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return { ok: false, path: raw, error: t('errors.ipc.folderPathRequired') }
  const expanded = expandHome(raw, home)
  if (!path.isAbsolute(expanded)) return { ok: false, path: raw, error: t('errors.ipc.folderPathMustBeAbsolute', { path: raw }) }
  const resolved = path.resolve(expanded)
  try {
    const stats = await fs.stat(resolved)
    if (!stats.isDirectory()) return { ok: false, path: resolved, error: t('errors.ipc.folderIsNotADirectory', { path: resolved }) }
    await fs.access(resolved, fs.constants.R_OK | fs.constants.X_OK)
    return { ok: true, path: resolved }
  } catch (error) {
    return { ok: false, path: resolved, error: folderError(error, resolved) }
  }
}

function folderError(error: unknown, folder: string): string {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR'
    ? t('errors.ipc.folderDoesNotExist', { path: folder })
    : t('errors.ipc.folderIsNotReadable', { path: folder })
}

/** Lists subfolders only; files are neither named nor counted. */
export async function browseFolders(input: unknown, filter: unknown = '', home = os.homedir(), limit = MAX_FOLDERS): Promise<FolderListing> {
  const raw = typeof input === 'string' && input.trim() ? expandHome(input.trim(), home) : home
  if (!path.isAbsolute(raw)) return { ok: false, path: raw, parent: null, error: t('errors.ipc.folderPathMustBeAbsolute', { path: raw }) }
  const folder = path.resolve(raw)
  const above = path.dirname(folder)
  const parent = above === folder ? null : above
  const wanted = typeof filter === 'string' ? filter.trim().toLowerCase() : ''
  const folders: Array<{ name: string; path: string }> = []
  let truncated = false
  try {
    let scanned = 0
    // Streamed: a folder with millions of files must not be read whole.
    for await (const entry of await fs.opendir(folder, { bufferSize: 256 })) {
      if (++scanned > MAX_SCANNED) { truncated = true; break }
      if (wanted && !entry.name.toLowerCase().includes(wanted)) continue
      const full = path.join(folder, entry.name)
      const isFolder = entry.isDirectory()
        // Some file systems do not report types; links count as what they point at.
        || (!entry.isFile() && await fs.stat(full).then((stats) => stats.isDirectory(), () => false))
      if (!isFolder) continue
      if (folders.length >= limit) { truncated = true; break }
      folders.push({ name: entry.name, path: full })
    }
  } catch (error) {
    return { ok: false, path: folder, parent, error: folderError(error, folder) }
  }
  const hidden = (name: string) => (name.startsWith('.') ? 1 : 0)
  folders.sort((a, b) => hidden(a.name) - hidden(b.name) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  return { ok: true, path: folder, parent, home, folders, truncated }
}

export async function requireProjectFolder(input: unknown): Promise<string> {
  const check = await checkProjectFolder(input)
  if (!check.ok) throw new Error(check.error)
  return check.path
}
