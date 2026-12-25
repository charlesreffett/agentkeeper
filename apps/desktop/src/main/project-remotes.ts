import { isDeepStrictEqual } from 'node:util'
import { isGeneralProject, type ProjectRemote } from '../shared/ipc-contract'
import { belongsToRepository } from './git'
import { emit } from './runtime/events'
import { detectProjectRemotes, recentProjectsStore } from './store'

const REFRESH_EVERY_MS = 30_000

// Per project, so one folder on a share that hangs does not hold up the others.
const reading = new Set<string>()
let lastRefresh = -Infinity
let next: NodeJS.Timeout | null = null

async function refreshOne(path: string, saved: string, before: ProjectRemote[]): Promise<boolean> {
  const found = await detectProjectRemotes(path)
  // A project folder that lost its repository, such as an empty mount point,
  // can sit inside another one, whose remotes are not the project's.
  const trusted = found && (!before.length || await belongsToRepository(path)) ? found : null
  const next = (trusted ?? before).map((remote) => {
    if (remote.provider) return remote
    // Resolving an ssh alias can fail for a moment; the same URL is still on the same host.
    const known = before.find(({ name, url }) => name === remote.name && url === remote.url)
    return known?.provider ? known : remote
  })
  // Compared as saved: older versions could store credentials, which `before` no longer has.
  if (JSON.stringify(next) === saved || (!next.length && !before.length)) return false
  return recentProjectsStore.replaceRemotes(path, saved, next) && !isDeepStrictEqual(next, before)
}

/** Reads the remotes of every project again and tells clients when any changed. */
export async function refreshProjectRemotes(): Promise<void> {
  const due = recentProjectsStore.savedRemotes().filter(({ path }) => !isGeneralProject(path) && !reading.has(path))
  await Promise.all(due.map(async ({ path, saved, remotes }) => {
    reading.add(path)
    try {
      if (await refreshOne(path, saved, remotes)) emit('projects.changed', {})
    } catch (error) {
      console.warn(`[projects] reading the remotes of ${path} failed:`, error)
    } finally {
      reading.delete(path)
    }
  }))
}

/** For a client that asks for the project list: it gets what is saved now, and an event if that turns out to be outdated. */
export function refreshProjectRemotesSoon(): void {
  if (next) return
  next = setTimeout(() => {
    next = null
    lastRefresh = performance.now()
    void refreshProjectRemotes().catch((error: unknown) => console.warn('[projects] refreshing remotes failed:', error))
  }, Math.max(0, lastRefresh + REFRESH_EVERY_MS - performance.now()))
  next.unref()
}
