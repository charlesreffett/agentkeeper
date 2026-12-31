import type { RecentProject } from '@shared/ipc-contract'
import { runtimeOf, type RuntimeId } from '@shared/runtime-identity'

import { projectLinkKey } from '@shared/repository-identity'
export { remoteKey, projectLinkKey } from '@shared/repository-identity'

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

export const BALANCE_DRAFTS = 'agentkeeper:balance-drafts'

export function balanceDrafts(): boolean {
  try { return localStorage.getItem(BALANCE_DRAFTS) === 'true' } catch { return false }
}

/** Only automatic project launches participate. An explicit runtime switch
 * or continuation always uses the destination the user selected. */
export function draftCopy(project: RecentProject, projects: RecentProject[], usable: (id: RuntimeId) => boolean,
  sessions: Array<{ localId: string; status: string }>): RecentProject {
  const preferred = preferredCopy(project, projects, usable)
  if (!balanceDrafts()) return preferred
  const group = groupProjects(projects).find(entry => entry.members.includes(project))
  if (!group || group.members.length < 2) return project
  const counts = new Map<string, number>()
  for (const session of sessions) {
    if (session.status !== 'running' && session.status !== 'starting') continue
    const id = runtimeOf(session.localId)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const load = (copy: RecentProject) => usable(runtimeOf(copy.path)) ? counts.get(runtimeOf(copy.path)) ?? 0 : Infinity
  return group.members.reduce((best, copy) => load(copy) < load(best) ? copy : best, preferred)
}
