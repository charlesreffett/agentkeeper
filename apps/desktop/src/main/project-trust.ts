import { and, eq } from 'drizzle-orm'
import { getDb } from './db/index'
import { projectTrust as trustTable } from './db/schema'
import type { LoadedProjectConfig } from './project-config'

export interface TrustStore {
  has(projectPath: string, hash: string): boolean
  add(projectPath: string, hash: string, at: number): void
  /** Forget every hash for the project, e.g. when the user revokes trust. */
  clear(projectPath: string): void
}

export const dbTrustStore: TrustStore = {
  has(projectPath, hash) {
    return Boolean(getDb().select().from(trustTable)
      .where(and(eq(trustTable.projectPath, projectPath), eq(trustTable.configHash, hash)))
      .get())
  },
  add(projectPath, hash, at) {
    getDb().insert(trustTable).values({ projectPath, configHash: hash, trustedAt: at })
      .onConflictDoUpdate({ target: [trustTable.projectPath, trustTable.configHash], set: { trustedAt: at } })
      .run()
  },
  clear(projectPath) {
    getDb().delete(trustTable).where(eq(trustTable.projectPath, projectPath)).run()
  },
}

export type TrustState = 'none' | 'trusted' | 'untrusted'

/** `none`: nothing to run, so nothing to trust. */
export function trustStateOf(config: Pick<LoadedProjectConfig, 'projectPath' | 'hash'>, store: TrustStore = dbTrustStore): TrustState {
  if (!config.hash) return 'none'
  return store.has(config.projectPath, config.hash) ? 'trusted' : 'untrusted'
}

export class TrustRequiredError extends Error {
  override name = 'TrustRequiredError'
  constructor(readonly projectPath: string, readonly hash: string, message: string) {
    super(message)
  }
}

/**
 * The caller passes the hash the user was shown. Trusting whatever is on
 * disk now would approve an edit made while the dialog was open.
 */
export function trustConfig(
  config: Pick<LoadedProjectConfig, 'projectPath' | 'hash'>,
  shownHash: string,
  store: TrustStore = dbTrustStore,
  now: number = Date.now(),
): boolean {
  if (!config.hash || config.hash !== shownHash) return false
  store.add(config.projectPath, config.hash, now)
  return true
}

export function revokeTrust(projectPath: string, store: TrustStore = dbTrustStore): void {
  store.clear(projectPath)
}
