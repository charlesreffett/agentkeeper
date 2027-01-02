import fs from 'node:fs'
import path from 'node:path'
import { and, asc, desc, eq, max, notInArray } from 'drizzle-orm'
import { PROJECT_LIMIT, type ProjectRemote, type RecentProject } from '../shared/ipc-contract'
import { readRemotes, remoteSources } from './git'
import { getDb } from './db/index'
import { appState, projects, workflowAutomation } from './db/schema'
import { t } from './translate'

/** Null when the folder is missing or Git cannot read it, which says nothing about its remotes. */
export async function detectProjectRemotes(projectPath: string): Promise<ProjectRemote[] | null> {
  const remotes = await readRemotes(projectPath)
  if (!remotes) return null
  const sources = await remoteSources(remotes)
  // Remotes on other hosts have no provider, but still say which copies of a project belong together.
  return remotes.map(({ name, url }) => {
    const source = sources.find((candidate) => candidate.remote === name)
    return { name, url: withoutCredentials(url), ...(source ? { provider: source.type, repository: source.repo } : {}) }
  })
}

/** Project lists go to every client, and a token in a remote URL must stay on the machine that uses it. */
export function withoutCredentials(url: string): string {
  const [, scheme] = /^(?:[\w-]+::)?([a-z][a-z0-9+.-]*):\/\//i.exec(url) ?? []
  if (!scheme) return url
  const start = url.indexOf('://') + 3
  const web = /^https?$/i.test(scheme)
  const slash = url.indexOf('/', start)
  const authority = slash < 0 ? url.slice(start) : url.slice(start, slash)
  const at = authority.lastIndexOf('@')
  const user = authority.slice(0, Math.max(at, 0))
  // An ssh user such as `git` is part of the address; on the web the user can be the token.
  const kept = at < 0 || web ? '' : `${user.split(':')[0]}@`
  const rest = authority.slice(at + 1) + (slash < 0 ? '' : url.slice(slash))
  return `${url.slice(0, start)}${kept}${web ? rest.replace(/[?#].*$/, '') : rest}`
}

function parseRemotes(value: string): ProjectRemote[] {
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((remote): remote is ProjectRemote => Boolean(
      remote && typeof remote === 'object'
      && typeof (remote as ProjectRemote).name === 'string'
      && typeof (remote as ProjectRemote).url === 'string',
    )).map((remote) => ({ ...remote, url: withoutCredentials(remote.url) }))
  } catch {
    return []
  }
}

export const recentProjectsStore = {
  list(): RecentProject[] {
    return getDb()
      .select()
      .from(projects)
      .orderBy(asc(projects.sortOrder))
      .all()
      .map((r) => ({ path: r.path, name: r.name, remotes: parseRemotes(r.remotes), lastOpenedAt: r.lastOpenedAt }))
  },
  add(project: RecentProject) {
    const db = getDb()
    const existing = db.select({ path: projects.path }).from(projects).where(eq(projects.path, project.path)).get()
    const nextSortOrder = (db.select({ value: max(projects.sortOrder) }).from(projects).get()?.value ?? -1) + 1
    db.insert(projects).values({
      path: project.path,
      name: project.name,
      remotes: JSON.stringify(project.remotes),
      lastOpenedAt: project.lastOpenedAt,
      sortOrder: existing ? undefined : nextSortOrder,
    }).onConflictDoUpdate({
      target: projects.path,
      set: { name: project.name, remotes: JSON.stringify(project.remotes), lastOpenedAt: project.lastOpenedAt },
    }).run()

    // Prune beyond PROJECT_LIMIT (keep the most recent). Pruning a project with
    // automatic workflows would silently stop its schedules.
    const all = db.select({ path: projects.path }).from(projects)
      .where(notInArray(projects.path, db.select({ path: workflowAutomation.projectPath }).from(workflowAutomation)))
      .orderBy(desc(projects.lastOpenedAt)).all()
    if (all.length > PROJECT_LIMIT) {
      const toDelete = all.slice(PROJECT_LIMIT)
      for (const p of toDelete) {
        db.delete(projects).where(eq(projects.path, p.path)).run()
      }
    }
  },
  /** Each project's remotes exactly as saved, for `replaceRemotes`. */
  savedRemotes(): Array<{ path: string; saved: string; remotes: ProjectRemote[] }> {
    return getDb().select({ path: projects.path, saved: projects.remotes }).from(projects).all()
      .map(({ path, saved }) => ({ path, saved, remotes: parseRemotes(saved) }))
  },
  /** Leaves a project alone that was changed or removed since `saved` was read. */
  replaceRemotes(targetPath: string, saved: string, remotes: ProjectRemote[]): boolean {
    return getDb().update(projects).set({ remotes: JSON.stringify(remotes) })
      .where(and(eq(projects.path, targetPath), eq(projects.remotes, saved))).run().changes > 0
  },
  remove(targetPath: string) {
    const db = getDb()
    db.delete(projects).where(eq(projects.path, targetPath)).run()
    // Clear focused if it matches the removed project.
    const focused = db.select({ value: appState.value }).from(appState).where(eq(appState.key, 'focusedProjectPath')).get()
    if (focused?.value === targetPath) {
      db.delete(appState).where(eq(appState.key, 'focusedProjectPath')).run()
    }
  },
  reorder(orderedPaths: string[]) {
    const db = getDb()
    const allPaths = db.select({ path: projects.path }).from(projects).orderBy(asc(projects.sortOrder)).all().map((p) => p.path)
    const knownPaths = new Set(allPaths)
    const requested = [...new Set(orderedPaths)].filter((path) => knownPaths.has(path))
    const requestedSet = new Set(requested)
    const order = [...requested, ...allPaths.filter((path) => !requestedSet.has(path))]
    db.transaction((tx) => {
      order.forEach((path, index) => {
        tx.update(projects).set({ sortOrder: index }).where(eq(projects.path, path)).run()
      })
    })
  },
  rename(oldPath: string, newName: string, renameDir: boolean): RecentProject {
    const db = getDb()
    const row = db.select().from(projects).where(eq(projects.path, oldPath)).get()
    if (!row) throw new Error(t('errors.store.projectNotFound', { oldPath }))
    let newPath = oldPath
    if (renameDir) {
      newPath = path.join(path.dirname(oldPath), newName)
      fs.renameSync(oldPath, newPath)
    }
    // Deleting the row also deletes what belongs to it, such as plans and enabled workflows.
    if (newPath !== oldPath) db.delete(projects).where(eq(projects.path, oldPath)).run()
    db.insert(projects).values({
      path: newPath,
      name: newName,
      remotes: row.remotes,
      lastOpenedAt: row.lastOpenedAt,
      sortOrder: row.sortOrder,
    }).onConflictDoUpdate({
      target: projects.path,
      set: { name: newName, remotes: row.remotes, lastOpenedAt: row.lastOpenedAt },
    }).run()

    // Update focused path if it pointed at the renamed project.
    const focused = db.select({ value: appState.value }).from(appState).where(eq(appState.key, 'focusedProjectPath')).get()
    if (focused?.value === oldPath) {
      db.update(appState).set({ value: newPath }).where(eq(appState.key, 'focusedProjectPath')).run()
    }

    return { path: newPath, name: newName, remotes: parseRemotes(row.remotes), lastOpenedAt: row.lastOpenedAt }
  },
  update(oldPath: string, project: RecentProject): RecentProject {
    const db = getDb()
    const row = db.select().from(projects).where(eq(projects.path, oldPath)).get()
    if (!row) throw new Error(t('errors.store.projectNotFound', { oldPath }))
    if (project.path !== oldPath) {
      const existing = db.select({ path: projects.path }).from(projects).where(eq(projects.path, project.path)).get()
      if (existing) throw new Error(t('errors.store.thatSourceFolderIsAlreadyUsed'))
    }

    if (project.path === oldPath) {
      // In place: replacing the row would delete what belongs to it, such as plans and enabled workflows.
      db.update(projects).set({ name: project.name, remotes: JSON.stringify(project.remotes) }).where(eq(projects.path, oldPath)).run()
      return { ...project, lastOpenedAt: row.lastOpenedAt }
    }

    db.transaction((tx) => {
      tx.delete(projects).where(eq(projects.path, oldPath)).run()
      tx.insert(projects).values({
        path: project.path,
        name: project.name,
        remotes: JSON.stringify(project.remotes),
        lastOpenedAt: row.lastOpenedAt,
        sortOrder: row.sortOrder,
      }).run()

      const focused = tx.select({ value: appState.value }).from(appState).where(eq(appState.key, 'focusedProjectPath')).get()
      if (focused?.value === oldPath) {
        tx.update(appState).set({ value: project.path }).where(eq(appState.key, 'focusedProjectPath')).run()
      }
    })

    return { ...project, lastOpenedAt: row.lastOpenedAt }
  },
  getPinnedBranches(targetPath: string): string[] {
    const key = `pinnedBranches:${targetPath}`
    const row = getDb().select({ value: appState.value }).from(appState).where(eq(appState.key, key)).get()
    if (!row?.value) return []
    try {
      const parsed = JSON.parse(row.value) as unknown
      return Array.isArray(parsed) ? parsed.filter((b): b is string => typeof b === 'string') : []
    } catch {
      return []
    }
  },
  setPinnedBranches(targetPath: string, branches: string[]) {
    const db = getDb()
    const key = `pinnedBranches:${targetPath}`
    if (branches.length === 0) {
      db.delete(appState).where(eq(appState.key, key)).run()
    } else {
      const value = JSON.stringify(branches)
      db.insert(appState).values({ key, value })
        .onConflictDoUpdate({ target: appState.key, set: { value } })
        .run()
    }
  },
  getFocused(): string | null {
    return getDb().select({ value: appState.value }).from(appState).where(eq(appState.key, 'focusedProjectPath')).get()?.value ?? null
  },
  setFocused(targetPath: string | null) {
    const db = getDb()
    if (targetPath === null) {
      db.delete(appState).where(eq(appState.key, 'focusedProjectPath')).run()
    } else {
      db.insert(appState).values({ key: 'focusedProjectPath', value: targetPath })
        .onConflictDoUpdate({ target: appState.key, set: { value: targetPath } })
        .run()
    }
  },
}
