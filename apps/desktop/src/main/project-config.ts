import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  PROJECT_CONFIG_FILE,
  PROJECT_LOCAL_CONFIG_FILE,
  canonicalActionsJson,
  isContainedRelativePath,
  mergeProjectActions,
  parseProjectConfigText,
  platformFor,
  type ActionPlatform,
  type ProjectActionInput,
  type ProjectConfigIssue,
  type ResolvedProjectAction,
} from '../shared/project-config'
import { t } from './translate'

export interface ProjectConfigFileState {
  path: string
  exists: boolean
  /** Raw text, so the editor can show exactly what is on disk. */
  text: string | null
  mtimeMs: number | null
}

export interface LoadedProjectConfig {
  projectPath: string
  platform: ActionPlatform
  project: ProjectConfigFileState
  local: ProjectConfigFileState
  actions: ResolvedProjectAction[]
  issues: ProjectConfigIssue[]
  /** sha256 of the resolved actions; null when there is nothing to trust. */
  hash: string | null
}

export function projectConfigPath(projectPath: string): string {
  return path.join(projectPath, PROJECT_CONFIG_FILE)
}

export function projectLocalConfigPath(projectPath: string): string {
  return path.join(projectPath, PROJECT_LOCAL_CONFIG_FILE)
}

export function hashActions(actions: ResolvedProjectAction[]): string | null {
  if (!actions.length) return null
  return createHash('sha256').update(canonicalActionsJson(actions)).digest('hex')
}

// A file that fails validation contributes no actions at all: running half a
// config the user can't see in full would be worse than running none.
export function buildProjectConfig(input: {
  projectPath: string
  platform: ActionPlatform
  project: ProjectConfigFileState
  local: ProjectConfigFileState
}): LoadedProjectConfig {
  const issues: ProjectConfigIssue[] = []
  const read = (state: ProjectConfigFileState, file: 'project' | 'local'): Record<string, ProjectActionInput> => {
    if (state.text === null) return {}
    const parsed = parseProjectConfigText(state.text, file)
    if (!parsed.ok) {
      issues.push(...parsed.issues)
      return {}
    }
    return parsed.actions
  }
  const projectActions = read(input.project, 'project')
  const localActions = read(input.local, 'local')
  const actions = mergeProjectActions(projectActions, localActions, input.platform)
  return {
    projectPath: input.projectPath,
    platform: input.platform,
    project: input.project,
    local: input.local,
    actions,
    issues,
    hash: hashActions(actions),
  }
}

async function readState(file: string): Promise<ProjectConfigFileState> {
  try {
    const stat = await fs.stat(file)
    return { path: file, exists: true, text: await fs.readFile(file, 'utf8'), mtimeMs: stat.mtimeMs }
  } catch {
    return { path: file, exists: false, text: null, mtimeMs: null }
  }
}

async function mtimeOf(file: string): Promise<number | null> {
  try {
    return (await fs.stat(file)).mtimeMs
  } catch {
    return null
  }
}

const cache = new Map<string, LoadedProjectConfig>()

/**
 * Always read from the registered project checkout, never a worktree: an
 * agent editing its worktree's copy must not change what AgentKeeper runs.
 */
export async function loadProjectConfig(
  projectPath: string,
  nodePlatform: string = process.platform,
): Promise<LoadedProjectConfig> {
  const platform = platformFor(nodePlatform)
  const key = `${platform}\0${projectPath}`
  const projectFile = projectConfigPath(projectPath)
  const localFile = projectLocalConfigPath(projectPath)
  const cached = cache.get(key)
  if (cached) {
    const [projectMtime, localMtime] = await Promise.all([mtimeOf(projectFile), mtimeOf(localFile)])
    if (projectMtime === cached.project.mtimeMs && localMtime === cached.local.mtimeMs) return cached
  }
  const [project, local] = await Promise.all([readState(projectFile), readState(localFile)])
  const loaded = buildProjectConfig({ projectPath, platform, project, local })
  cache.set(key, loaded)
  return loaded
}

export function invalidateProjectConfig(projectPath: string): void {
  for (const key of cache.keys()) if (key.endsWith(`\0${projectPath}`)) cache.delete(key)
}

export async function getAction(projectPath: string, id: string): Promise<ResolvedProjectAction | null> {
  return (await loadProjectConfig(projectPath)).actions.find((a) => a.id === id) ?? null
}

export async function writeProjectConfigFile(
  projectPath: string,
  file: 'project' | 'local',
  text: string,
): Promise<{ ok: true } | { ok: false; issues: ProjectConfigIssue[] }> {
  const parsed = parseProjectConfigText(text, file)
  if (!parsed.ok) return parsed
  const target = file === 'project' ? projectConfigPath(projectPath) : projectLocalConfigPath(projectPath)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
  invalidateProjectConfig(projectPath)
  return { ok: true }
}

/**
 * The schema check is textual; this one follows symlinks so a `cwd` pointing
 * at a link to `/` is still refused.
 */
export async function resolveActionCwd(worktreePath: string, cwd: string | null): Promise<string> {
  const root = await fs.realpath(worktreePath)
  if (!cwd) return root
  if (!isContainedRelativePath(cwd)) throw new Error(t('errors.projectActions.cwdEscapes', { cwd }))
  const target = await fs.realpath(path.resolve(root, cwd))
  const relative = path.relative(root, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(t('errors.projectActions.cwdEscapes', { cwd }))
  }
  return target
}
