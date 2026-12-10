import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FileSearchResult } from '../shared/ipc-contract'

const exec = promisify(execFile)

const CACHE_TTL_MS = 10_000
const MAX_FILES = 100_000
const WALK_MAX_DEPTH = 16
const WALK_SKIP = new Set(['.git', 'node_modules', '.DS_Store'])
export const DEFAULT_SEARCH_LIMIT = 50
const MAX_SEARCH_LIMIT = 200

interface CacheEntry {
  at: number
  files: Promise<string[]>
}

const cache = new Map<string, CacheEntry>()

async function gitListFiles(root: string): Promise<string[]> {
  const [{ stdout }, { stdout: deletedOutput }] = await Promise.all([
    exec(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      { cwd: root, maxBuffer: 256 * 1024 * 1024 },
    ),
    exec(
      'git',
      ['ls-files', '--deleted', '-z'],
      { cwd: root, maxBuffer: 256 * 1024 * 1024 },
    ),
  ])
  const deleted = new Set(deletedOutput.split('\0').filter(Boolean))
  const files: string[] = []
  for (const entry of stdout.split('\0')) {
    if (!entry || deleted.has(entry)) continue
    files.push(entry)
    if (files.length >= MAX_FILES) break
  }
  return files
}

async function walkFiles(root: string): Promise<string[]> {
  const files: string[] = []
  // Breadth-first so a truncated walk still covers the shallow, most-mentioned files.
  let frontier: Array<{ abs: string; rel: string }> = [{ abs: root, rel: '' }]
  for (let depth = 0; depth <= WALK_MAX_DEPTH && frontier.length > 0; depth++) {
    const next: typeof frontier = []
    for (const dir of frontier) {
      let entries: import('node:fs').Dirent[]
      try {
        entries = await fs.readdir(dir.abs, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (WALK_SKIP.has(entry.name)) continue
        const rel = dir.rel ? `${dir.rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          next.push({ abs: path.join(dir.abs, entry.name), rel })
        } else if (entry.isFile()) {
          files.push(rel)
          if (files.length >= MAX_FILES) return files
        }
      }
    }
    frontier = next
  }
  return files
}

async function listFiles(root: string): Promise<string[]> {
  try {
    return await gitListFiles(root)
  } catch {
    return walkFiles(root)
  }
}

function cachedFileList(root: string, now = Date.now()): Promise<string[]> | null {
  const hit = cache.get(root)
  return hit && now - hit.at < CACHE_TTL_MS ? hit.files : null
}

export function invalidateFileList(root: string): void {
  cache.delete(root)
}

export function loadFileList(root: string): Promise<string[]> {
  const cached = cachedFileList(root)
  if (cached) return cached
  const now = Date.now()
  for (const [key, entry] of cache) {
    if (now - entry.at >= CACHE_TTL_MS) cache.delete(key)
  }
  const files = listFiles(root)
  const entry: CacheEntry = { at: Date.now(), files }
  cache.set(root, entry)
  files.catch(() => {
    if (cache.get(root) === entry) cache.delete(root)
  })
  return files
}

/** Width of the greedy subsequence match, or -1 when `needle` isn't a subsequence. */
function subsequenceSpan(haystack: string, needle: string): number {
  let i = 0
  let start = -1
  for (let j = 0; j < haystack.length; j++) {
    if (haystack[j] !== needle[i]) continue
    if (i === 0) start = j
    if (++i === needle.length) return j - start + 1
  }
  return -1
}

function isSubsequence(haystack: string, needle: string): boolean {
  return subsequenceSpan(haystack, needle) !== -1
}

function basename(filePath: string): string {
  return filePath.slice(filePath.lastIndexOf('/') + 1)
}

/** Lower tier = better. Basename matches always outrank path-only matches. */
export function matchTier(filePath: string, query: string): number | null {
  const p = filePath.toLowerCase()
  const slash = p.lastIndexOf('/')
  const base = slash === -1 ? p : p.slice(slash + 1)
  if (base === query) return 0
  if (base.startsWith(query)) return 1
  if (base.includes(query)) return 2
  if (isSubsequence(base, query)) return 3
  if (p.includes(query)) return 4
  if (isSubsequence(p, query)) return 5
  return null
}

export function rankFiles(files: readonly string[], rawQuery: string, limit = DEFAULT_SEARCH_LIMIT): FileSearchResult[] {
  const query = rawQuery.trim().toLowerCase().replace(/^\.\//, '')
  if (!query) return []
  const scored: Array<{ path: string; tier: number; span: number }> = []
  for (const file of files) {
    const tier = matchTier(file, query)
    if (tier === null) continue
    // Tighter fuzzy matches read as more intentional (`msginput` → MessageInput over message-input-notes).
    const span = tier === 3 ? subsequenceSpan(basename(file).toLowerCase(), query)
      : tier === 5 ? subsequenceSpan(file.toLowerCase(), query)
      : 0
    scored.push({ path: file, tier, span })
  }
  scored.sort((a, b) =>
    a.tier - b.tier ||
    a.span - b.span ||
    a.path.length - b.path.length ||
    a.path.localeCompare(b.path),
  )
  return scored.slice(0, limit).map(({ path: p }) => ({ path: p, name: basename(p) }))
}

export function normalizeSearchLimit(limit: unknown): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_SEARCH_LIMIT
  return Math.min(Math.max(1, Math.trunc(limit)), MAX_SEARCH_LIMIT)
}

interface SearchRootSession {
  projectPath: string | null
  worktreePath?: string | null
}

export function isKnownSearchRoot(
  root: string,
  homePath: string,
  projectPaths: readonly string[],
  sessions: readonly SearchRootSession[],
): boolean {
  if (root === path.resolve(homePath)) return false
  if (projectPaths.some((projectPath) => path.resolve(projectPath) === root)) return true
  return sessions.some((session) =>
    session.projectPath !== null && (
      path.resolve(session.projectPath) === root ||
      (session.worktreePath ? path.resolve(session.worktreePath) === root : false)
    ),
  )
}

export async function searchFiles(root: string, query: string, limit?: unknown): Promise<FileSearchResult[]> {
  const cap = normalizeSearchLimit(limit)
  if (!query.trim()) return []
  return rankFiles(await loadFileList(root), query, cap)
}
