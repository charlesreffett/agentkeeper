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
import { EnvironmentStore, ownerId } from './store'

let manager: EnvironmentManager | null = null

export function environments(): EnvironmentManager {
  if (manager) return manager
  const { userData } = runtimePaths()
  const { version, packaged } = runtimeInfo()
  const root = environmentsDir(userData)
  const minuteMs = packaged ? 0 : Number(process.env['AGENTKEEPER_ENVIRONMENT_MINUTE_MS'])
  manager = new EnvironmentManager({
    ...(minuteMs ? { minuteMs } : {}),
    root,
    owner: ownerId(root),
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

/** Never throws: a damaged or unwritable environments folder must not keep the runtime from starting. */
export function startEnvironments(): void {
  const failed = (error: unknown) => console.error('[environments] startup recovery failed:', error)
  try {
    const service = environments()
    service.startIdleMonitor()
    void service.recover().catch(failed)
  } catch (error) {
    failed(error)
  }
}

export function activeOperations(): number {
  return manager?.activeOperations ?? 0
}

export async function stopEnvironments(): Promise<void> {
  await manager?.stop()
}
