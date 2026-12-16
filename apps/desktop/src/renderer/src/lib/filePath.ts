export interface FileTarget {
  path: string
  line?: number
}

/** `path` inside `root` with forward slashes, or null when it leads elsewhere. */
export function pathWithin(root: string, path: string): string | null {
  const base = root.replaceAll('\\', '/').replace(/\/+$/, '')
  let relative = path.replaceAll('\\', '/')
  if (/^(\/|[a-z]:\/)/i.test(relative)) {
    if (!relative.startsWith(`${base}/`)) return null
    relative = relative.slice(base.length + 1)
  }
  const parts = relative.split('/').filter((part) => part && part !== '.')
  if (!parts.length || parts.includes('..') || parts[0] === '~') return null
  return parts.join('/')
}

const LINE_SUFFIX = /(?::(\d+)(?:[:-]\d+)*|#L(\d+)(?:-L?\d+)?)$/

/**
 * Reads `src/app.ts`, `src/app.ts:12`, or `src/app.ts#L12`. Prose is full of code
 * that merely looks like a file (`event.key`), so a name with no folder and no line
 * only counts when `bare` says the author meant a file.
 */
export function parseFileTarget(text: string, bare = false): FileTarget | null {
  const suffix = LINE_SUFFIX.exec(text)
  const path = suffix ? text.slice(0, suffix.index) : text
  if (!/^(?:[a-z]:[\\/])?[^\s:*?<>|"'`;{}]+$/i.test(path) || path.startsWith('//')) return null
  if (!/[^\\/]*\.[a-z][\w-]*$/i.test(path)) return null
  if (!bare && !suffix && !/[\\/]/.test(path)) return null
  const line = Number(suffix?.[1] ?? suffix?.[2] ?? 0)
  return line ? { path, line } : { path }
}
