import { isRuntimeRef, LOCAL_RUNTIME_ID, runtimeRef, type RuntimeId } from '@shared/runtime-identity'

const DONE_KEY = 'agentkeeper:runtime-refs'
const SCOPE_PREFIX = 'scope.' // i18n-ignore: storage key
const EXPANDED_PROJECTS = 'agentkeeper:sessions-sidebar:expanded-projects'
const DISMISSED = 'agentkeeper.inbox.dismissed.v1'
const RAILS = 'agentkeeper.ui.rails'
const PULL_REQUESTS = 'agentkeeper.sessionPullRequests.v1'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'key' | 'length'>

function parse(storage: Storage, key: string): unknown {
  try { return JSON.parse(storage.getItem(key) ?? 'null') } catch { return null }
}

/** A panel's tabs and diff source name agents, in fields and inside `agent:<id>` tab ids. */
function qualifyRail(rail: unknown, runtimeId: RuntimeId): unknown {
  if (!rail || typeof rail !== 'object') return rail
  const { opened, diffSource } = rail as { opened?: unknown; diffSource?: { agent?: unknown } }
  const tabIds = new Map<string, string>()
  for (const tab of Array.isArray(opened) ? opened as Array<{ kind?: unknown; agentLocalId?: unknown; subagent?: unknown } | null> : []) {
    if (tab?.kind === 'agent' && typeof tab.agentLocalId === 'string' && !tab.subagent) {
      tabIds.set(`agent:${tab.agentLocalId}`, `agent:${runtimeRef(runtimeId, tab.agentLocalId)}`)
    }
  }
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') return tabIds.get(value) ?? value
    if (Array.isArray(value)) return value.map(visit)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      tabIds.get(key) ?? key,
      typeof item === 'string' && (key === 'agentLocalId' || (key === 'agent' && value === diffSource)) ? runtimeRef(runtimeId, item) : visit(item),
    ]))
  }
  return visit(rail)
}

/**
 * Before there were several runtimes, saved view state held the plain ids of
 * the one runtime the window drove, and did not say which. Session ids and
 * paths that belong to another runtime simply match nothing, so each entry is
 * kept for the local runtime and for the saved server.
 */
export function migrateRuntimeStorage(storage: Storage, runtimeIds: RuntimeId[]): void {
  if (storage.getItem(DONE_KEY)) return
  const targets = runtimeIds.length ? runtimeIds : [LOCAL_RUNTIME_ID]
  const refs = (raw: string) => isRuntimeRef(raw) ? [raw] : targets.map((id) => runtimeRef(id, raw))

  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key !== null)
  for (const key of keys) {
    if (!key.startsWith(SCOPE_PREFIX)) continue
    const value = storage.getItem(key)!
    if (value === 'all' || isRuntimeRef(value)) continue
    // One scope can be selected, and the local runtime is the one that is always there.
    storage.setItem(key, value === 'global' ? runtimeRef(LOCAL_RUNTIME_ID, '') : runtimeRef(LOCAL_RUNTIME_ID, value))
  }

  const expanded = parse(storage, EXPANDED_PROJECTS)
  if (Array.isArray(expanded)) {
    storage.setItem(EXPANDED_PROJECTS, JSON.stringify(expanded.flatMap((key) => typeof key !== 'string'
      ? []
      : key.startsWith('project:') ? refs(key.slice('project:'.length)).map((ref) => `project:${ref}`) : [key])))
  }

  const dismissed = parse(storage, DISMISSED)
  if (Array.isArray(dismissed)) {
    storage.setItem(DISMISSED, JSON.stringify(dismissed.flatMap((row) => {
      if (!Array.isArray(row) || typeof row[0] !== 'string') return []
      const [, section, id] = /^([a-z]+):(.*)$/s.exec(row[0]) ?? []
      return section && id ? refs(id).map((ref) => [`${section}:${ref}`, row[1]]) : []
    })))
  }

  const rails = parse(storage, RAILS)
  if (Array.isArray(rails)) {
    storage.setItem(RAILS, JSON.stringify(rails.flatMap((entry) => !Array.isArray(entry) || typeof entry[0] !== 'string'
      ? []
      : isRuntimeRef(entry[0]) ? [entry] : targets.map((id) => [runtimeRef(id, entry[0] as string), qualifyRail(entry[1], id)]))))
  }

  const pullRequests = parse(storage, PULL_REQUESTS)
  if (pullRequests && typeof pullRequests === 'object' && !Array.isArray(pullRequests)) {
    storage.setItem(PULL_REQUESTS, JSON.stringify(Object.fromEntries(
      Object.entries(pullRequests).flatMap(([id, link]) => refs(id).map((ref) => [ref, link])))))
  }

  storage.setItem(DONE_KEY, '1')
}
