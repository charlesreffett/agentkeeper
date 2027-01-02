import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { maskCredentials } from '../shared/redact-text'
import { cloneFolderName, isCloneUrl } from '../shared/repository-identity'
import { CLONE_TIMEOUT_MS, type CloneProjectParams, type RecentProject } from '../shared/ipc-contract'
import { requireProjectFolder } from './project-folder'
import { detectProjectRemotes, recentProjectsStore } from './store'
import { t } from './translate'
import { emit } from './runtime/events'

const exec = promisify(execFile)

/** Clones with this account's own Git credentials. Nobody is there to answer a prompt, so anything that would ask fails instead. */
export async function cloneProject(params: CloneProjectParams): Promise<RecentProject> {
  const url = String(params.url ?? '').trim()
  const name = cloneFolderName(url)
  if (!isCloneUrl(url) || !name) throw new Error(t('errors.ipc.invalidCloneUrl'))
  const parent = await requireProjectFolder(params.parentDir)
  const projectPath = path.join(parent, name)
  const exists = () => fs.lstat(projectPath).then(() => true, () => false)
  if (await exists()) throw new Error(t('errors.ipc.directoryAlreadyExists', { projectPath }))
  // Renamed once complete, so a clone that fails or is cut off never looks like a project.
  const partial = path.join(parent, `.${name}.clone-${randomUUID().slice(0, 8)}`)
  try {
    await exec('git', ['clone', '--quiet', '--', url, partial], {
      cwd: parent, timeout: CLONE_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never',
        GIT_ALLOW_PROTOCOL: process.env.GIT_ALLOW_PROTOCOL ?? 'https:http:ssh',
      },
    })
    if (await exists()) throw new Error(t('errors.ipc.directoryAlreadyExists', { projectPath }))
    await fs.rename(partial, projectPath)
  } catch (error) {
    await fs.rm(partial, { recursive: true, force: true })
    const { stderr } = error as { stderr?: string }
    if (stderr === undefined) throw error
    const reason = maskCredentials(stderr.split('\n').filter((line) => line.trim()).slice(-8).join('\n')) || t('errors.ipc.cloneStopped')
    throw new Error(t('errors.ipc.cloneFailed', { reason }))
  }
  const project: RecentProject = { path: projectPath, name, remotes: await detectProjectRemotes(projectPath) ?? [], lastOpenedAt: Date.now() }
  recentProjectsStore.add(project)
  emit('projects.changed', {})
  return project
}
