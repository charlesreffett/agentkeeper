import { randomUUID } from 'node:crypto'
import * as fsp from 'node:fs/promises'
import path from 'node:path'
import type { WorkItemReference } from '@agentkeeper/sdk'
import type { PluginRecord, PluginUpdateResult } from '../../shared/ipc-contract'
import { RELAYED_PLUGIN_EVENTS, relayedPluginPayload } from '../../shared/plugin-messages'
import { detectRemoteSources } from '../git'
import { PluginEngine, type PluginInstallOptions } from '../plugin-engine'
import { NodePluginSandbox } from '../plugin-node-sandbox'
import { createStagingArea, MAX_AKP_BYTES, sha256File, type PluginAuthority, type StagedArchive } from '../plugin-packages'
import * as pluginStore from '../plugin-store'
import type { PluginReleaseIdentity } from '../plugin-update-policy'
import { createPluginEventBus, WorkItemRegistryImpl, type WorkItemRegistryFull } from '../plugins'
import { createPluginSecrets } from '../secrets'
import { recentProjectsStore } from '../store'
import { onPullRequestMerged, onWorkItemStatusChanged } from '../task-cleanup'
import { t, InternalError } from '../translate'
import { runtimeInfo, runtimePaths } from './environment'
import { emit } from './events'
import { runtimePluginLocale } from './locale'

const events = createPluginEventBus()
export const runtimeWorkItems = new WorkItemRegistryImpl()

const engine = new PluginEngine({
  side: 'runtime',
  store: pluginStore,
  packagesDir: () => path.join(runtimePaths().userData, 'plugins', 'installed'),
  createSandbox: (pluginId, source, startupId) => new NodePluginSandbox(pluginId, source, startupId),
  workItems: runtimeWorkItems,
  events,
  secrets: createPluginSecrets,
  projects: () => Promise.all(recentProjectsStore.list().map(async (project) => {
    const detected = await detectRemoteSources(project.path)
    const remotes = detected.length > 0
      ? detected.map((remote) => ({ name: remote.remote, url: remote.url, provider: remote.type, repository: remote.repo }))
      : project.remotes
    return { path: project.path, name: project.name, remotes }
  })),
  sendUi: (message) => { emit('plugin.ui', message) },
  locale: runtimePluginLocale,
  app: runtimeInfo,
})

const logFailure = (error: unknown) => console.error('[plugins] event handling failed:', error)
events.on('pullRequest.merged', (event) => { void onPullRequestMerged(event).catch(logFailure) })
events.on('workItem.statusChanged', (event) => { void onWorkItemStatusChanged(event).catch(logFailure) })
for (const event of RELAYED_PLUGIN_EVENTS) events.on(event, (payload) => { emit('plugin.event', { event, payload: relayedPluginPayload(event, payload) }) })

let started: Promise<void> = Promise.resolve()

/** Plugins start in the background: a slow one must not hold up the socket. */
export function startPlugins(): void {
  started = engine.start().catch((error) => console.error('[plugins] startup failed:', error))
}

export async function stopPlugins(): Promise<void> {
  await engine.stop()
  pluginStore.clearDevPluginRegistry()
  await Promise.all([...uploads.keys()].map(discardUpload))
}

export function pluginLocaleChanged(): void {
  engine.localeChanged()
}

// ---- package transfer ----

const UPLOAD_TTL_MS = 15 * 60 * 1000
const MAX_UPLOADS = 4

interface Upload {
  staged: StagedArchive
  size: number
  received: number
  timer: ReturnType<typeof setTimeout>
}

const uploads = new Map<string, Upload>()

async function discardUpload(id: string): Promise<void> {
  const upload = uploads.get(id)
  if (!upload) return
  uploads.delete(id)
  clearTimeout(upload.timer)
  await fsp.rm(upload.staged.dir, { recursive: true, force: true }).catch(() => {})
}

/** Starts receiving a package. Nothing in it is read until every byte matches `sha256`. */
export async function beginUpload(size: number, sha256: string): Promise<string> {
  if (!Number.isSafeInteger(size) || size <= 0) throw new InternalError('Invalid plugin package size')
  if (size > MAX_AKP_BYTES) throw new Error(t('errors.pluginManager.pluginPackageExceedsThe200Mib'))
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new InternalError('Invalid plugin package digest')
  if (uploads.size >= MAX_UPLOADS) throw new Error(t('errors.pluginManager.tooManyTransfers'))
  const id = randomUUID()
  const { dir, archivePath } = await createStagingArea()
  const timer = setTimeout(() => { void discardUpload(id) }, UPLOAD_TTL_MS)
  timer.unref()
  uploads.set(id, { staged: { dir, path: archivePath, sha256 }, size, received: 0, timer })
  return id
}

export async function uploadChunk(id: string, offset: number, bytes: Uint8Array): Promise<void> {
  const upload = uploads.get(id)
  if (!upload) throw new Error(t('errors.pluginManager.transferExpired'))
  if (!(bytes instanceof Uint8Array) || offset !== upload.received || offset + bytes.byteLength > upload.size) {
    await discardUpload(id)
    throw new InternalError('Plugin package chunk out of order')
  }
  upload.received += bytes.byteLength
  await fsp.appendFile(upload.staged.path, bytes, { mode: 0o600 })
}

export function cancelUpload(id: string): Promise<void> {
  return discardUpload(id)
}

async function withUpload<T>(id: string, use: (staged: StagedArchive) => Promise<T>): Promise<T> {
  const upload = uploads.get(id)
  if (!upload) throw new Error(t('errors.pluginManager.transferExpired'))
  try {
    const actual = await sha256File(upload.staged.path)
    if (upload.received !== upload.size || actual !== upload.staged.sha256) {
      throw new Error(t('errors.pluginManager.sha256MismatchExpectedGot', { expected: upload.staged.sha256, actual }))
    }
    return await use(upload.staged)
  } finally {
    await discardUpload(id)
  }
}

export function install(uploadId: string, options: PluginInstallOptions): Promise<PluginUpdateResult> {
  return withUpload(uploadId, (staged) => engine.install(staged, options))
}

export function update(uploadId: string, expected: PluginReleaseIdentity): Promise<PluginUpdateResult> {
  return withUpload(uploadId, (staged) => engine.update(staged, expected))
}

// ---- management ----

const LIST_START_WAIT_MS = 3_000

export async function list(language: string): Promise<{ version: string; plugins: Array<Omit<PluginRecord, 'runtimeState'>> }> {
  // Right after launch the list would show every plugin as inactive.
  await Promise.race([started, new Promise((resolve) => setTimeout(resolve, LIST_START_WAIT_MS))])
  return { version: runtimeInfo().version, plugins: await engine.list(language) }
}

export function enable(pluginId: string): Promise<void> { return engine.enable(pluginId) }
export function approve(pluginId: string): Promise<void> { return engine.approve(pluginId) }
export function disable(pluginId: string): Promise<void> { return engine.disable(pluginId) }
export function uninstall(pluginId: string): Promise<void> { return engine.uninstall(pluginId) }
/** Only a desktop on this machine calls this: the folder is a local path. */
export function loadDev(dirPath: string, approved: PluginAuthority): Promise<void> { return engine.loadDev(dirPath, approved) }
/** Drops a copy the desktop on this machine has taken over, keeping the credentials both share. */
export function release(pluginId: string): Promise<void> { return engine.release(pluginId) }
export function unloadDev(pluginId: string): Promise<void> { return engine.unloadDev(pluginId) }
export function stopAllDev(): Promise<void> { return engine.stopAllDev() }
export function rendererBundle(pluginId: string, viewId: string): Promise<{ script: string }> { return engine.rendererBundle(pluginId, viewId) }
export function getConfig(pluginId: string): Promise<Record<string, unknown>> { return engine.settings(pluginId) }
export function setConfig(pluginId: string, config: unknown): Promise<void> { return engine.setConfig(pluginId, config) }
/** There is no counterpart that reads a secret back; `list` says which are set. */
export function setSecret(pluginId: string, key: string, value: string | null): Promise<void> { return engine.setSecret(pluginId, key, value) }
export function replayUi(): void { engine.replayUi() }

/** `handled` is false when no backend here has the command, so a plugin placed in both can answer from the desktop. */
export async function invoke(pluginId: string, commandId: string, args: unknown): Promise<{ handled: false } | { handled: true; result: unknown }> {
  await started
  if (!engine.canInvoke(pluginId, commandId)) return { handled: false }
  return { handled: true, result: await engine.invoke(pluginId, commandId, args) }
}

export type WorkItemOperation = Exclude<keyof WorkItemRegistryFull, 'register' | 'unregister'>

const WORK_ITEM_OPERATIONS: ReadonlySet<string> = new Set<WorkItemOperation>(['list', 'get', 'updateStatus', 'getTransitions', 'transition', 'addComment', 'create'])

export function workItemSource(args: unknown[]): string | undefined {
  const target = args[0]
  return typeof target === 'string' ? target : (target as WorkItemReference | undefined)?.sourceId
}

/** Work items from providers in this runtime. Without a source, `list` returns all of them. */
export async function workItems(op: WorkItemOperation, args: unknown[]): Promise<{ handled: false } | { handled: true; result: unknown }> {
  if (!WORK_ITEM_OPERATIONS.has(op)) throw new InternalError(`Unsupported work-item operation: ${String(op)}`)
  await started
  const source = workItemSource(args)
  if (source === undefined ? op !== 'list' : !runtimeWorkItems.has(source)) return { handled: false }
  return { handled: true, result: await (runtimeWorkItems[op] as (...values: unknown[]) => Promise<unknown>)(...args) }
}
