import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { loadProjectConfig } from '../project-config'
import { dbTrustStore, TrustRequiredError, trustStateOf } from '../project-trust'
import { emit } from '../runtime/events'
import { runtimeInfo, runtimePaths } from '../runtime/environment'
import { recentProjectsStore } from '../store'
import { t } from '../translate'
import type { CreateEnvironmentInput } from '../../shared/environments'
import { EnvironmentManager } from './manager'
import { SshEnvironmentRemote } from './remote'
import { environmentsDir } from './ssh'
import { EnvironmentStore } from './store'

let manager: EnvironmentManager | null = null

export function environments(): EnvironmentManager {
  if (manager) return manager
  const { userData } = runtimePaths()
  const { version, packaged } = runtimeInfo()
  const root = environmentsDir(userData)
  manager = new EnvironmentManager({
    root,
    // Derived rather than stored, so it survives losing the state file it helps to rebuild.
    owner: createHash('sha256').update(`${os.hostname()}\0${os.userInfo().uid}\0${path.resolve(userData)}`).digest('hex').slice(0, 16),
    store: new EnvironmentStore(path.join(root, 'state.json')),
    recipes: {
      async current(projectPath, recipeId) {
        const config = await loadProjectConfig(projectPath)
        const recipe = config.environments.find((entry) => entry.id === recipeId)
        return recipe && config.hash ? { recipe, hash: config.hash, trusted: trustStateOf(config) === 'trusted' } : null
      },
      isTrusted: (projectPath, hash) => dbTrustStore.has(projectPath, hash),
      untrusted: (projectPath, hash) => new TrustRequiredError(projectPath, hash, t('environments.errors.untrusted')),
    },
    remote: new SshEnvironmentRemote({ root, userData, version, packaged }),
    onChange: (list) => emit('environments.changed', list),
  })
  return manager
}

/** For the CLI and the desktop, which adds its own login key. */
export function create(input: CreateEnvironmentInput, clientKeys: string[] = []) {
  if (!recentProjectsStore.list().some((project) => project.path === input?.projectPath)) throw new Error(t('environments.errors.unknownProject', { path: String(input?.projectPath) }))
  return environments().create({ projectPath: input.projectPath, recipeId: String(input.recipeId), ...(input.name ? { name: String(input.name) } : {}) }, clientKeys)
}

export function connectionTarget(id: string) {
  return environments().connectionTarget(id)
}

export function startEnvironments(): void {
  const service = environments()
  service.startIdleMonitor()
  void service.recover().catch((error: unknown) => console.error('[environments] startup recovery failed:', error))
}
