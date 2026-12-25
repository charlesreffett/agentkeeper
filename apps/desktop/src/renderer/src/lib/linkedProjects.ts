import type { ProjectRemote, RecentProject } from '@shared/ipc-contract'
import { runtimeOf, type RuntimeId } from '@shared/runtime-identity'

/** Names a repository the same way for `git@host:a/b.git`, `ssh://git@host/a/b` and `https://host/a/b`. */
export function remoteKey(url: string): string | null {
  const trimmed = url.trim()
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(trimmed)
  let host: string
  let path: string
  if (scp && !trimmed.includes('://')) {
    host = scp[1]!
    path = scp[2]!
  } else {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'file:' || !parsed.hostname) return null
      host = parsed.port && !['22', '443', '80'].includes(parsed.port) ? `${parsed.hostname}:${parsed.port}` : parsed.hostname
      path = parsed.pathname
    } catch {
      return null
    }
  }
  const repository = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  return repository ? `${host}/${repository}`.toLowerCase() : null
}

// The runtime already resolved SSH host aliases for these, which differ per machine.
const PROVIDER_HOSTS: Record<string, string> = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' }

function primaryRemote(remotes: ProjectRemote[]): ProjectRemote | undefined {
  return remotes.find((remote) => remote.name === 'origin') ?? remotes[0]
}

/** What links copies of a project on different machines; null when it has no remote another machine could share. */
export function projectLinkKey(project: Pick<RecentProject, 'remotes'>): string | null {
  const remote = primaryRemote(project.remotes ?? [])
  if (!remote) return null
  const host = remote.provider && PROVIDER_HOSTS[remote.provider]
  return host && remote.repository ? `${host}/${remote.repository}`.toLowerCase() : remoteKey(remote.url)
}

/** The project and its copies on other runtimes. A second clone on the same runtime is not a copy of it. */
export function projectCopies(project: RecentProject, projects: RecentProject[]): RecentProject[] {
  const key = projectLinkKey(project)
  if (!key) return [project]
  const own = runtimeOf(project.path)
  return projects.filter((other) => other.path === project.path || (runtimeOf(other.path) !== own && projectLinkKey(other) === key))
}

export interface ProjectGroup {
  /** Path ref of the first member, which also gives the group its name and place in the list. */
  path: string
  name: string
  members: RecentProject[]
}

/**
 * One entry per project, however many machines it is on. When a runtime has
 * two clones of a repository there is no telling which one a copy elsewhere
 * belongs to, so those projects stay separate entries.
 */
export function groupProjects(projects: RecentProject[]): ProjectGroup[] {
  const linked = new Map<string, RecentProject[]>()
  for (const project of projects) {
    const key = projectLinkKey(project)
    if (key) linked.set(key, [...(linked.get(key) ?? []), project])
  }
  const groups: ProjectGroup[] = []
  const placed = new Set<string>()
  for (const project of projects) {
    if (placed.has(project.path)) continue
    const key = projectLinkKey(project)
    const same = key ? linked.get(key)! : [project]
    const members = new Set(same.map((member) => runtimeOf(member.path))).size === same.length ? same : [project]
    for (const member of members) placed.add(member.path)
    groups.push({ path: members[0]!.path, name: members[0]!.name, members })
  }
  return groups
}

const RUN_ON_KEY = 'agentkeeper:run-on'
const NO_PROJECT = 'none'

function readChoices(): Record<string, RuntimeId> {
  try {
    const stored = JSON.parse(localStorage.getItem(RUN_ON_KEY) ?? '{}') as unknown
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, RuntimeId> : {}
  } catch {
    return {}
  }
}

export function rememberRunOn(project: RecentProject | null, runtimeId: RuntimeId): void {
  const key = project ? projectLinkKey(project) : NO_PROJECT
  if (!key) return
  try {
    localStorage.setItem(RUN_ON_KEY, JSON.stringify({ ...readChoices(), [key]: runtimeId }))
  } catch {
    // The choice then lasts for this draft only.
  }
}

export function rememberedRunOn(project: RecentProject | null): RuntimeId | null {
  const key = project ? projectLinkKey(project) : NO_PROJECT
  return (key && readChoices()[key]) || null
}

/** Where a new session for a project entry starts: the machine used last, if it can take sessions now. */
export function preferredCopy(project: RecentProject, projects: RecentProject[], usable: (runtimeId: RuntimeId) => boolean): RecentProject {
  const copies = projectCopies(project, projects)
  const last = rememberedRunOn(project)
  return copies.find((copy) => runtimeOf(copy.path) === last && usable(last!))
    ?? (usable(runtimeOf(project.path)) ? project : copies.find((copy) => usable(runtimeOf(copy.path))) ?? project)
}
