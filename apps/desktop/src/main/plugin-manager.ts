import { randomUUID } from 'node:crypto'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { pluginBackendPlacement, PluginManifestSchema, satisfiesMinimumAppVersion, UpdateManifestSchema } from '@agentkeeper/sdk'
import type { PluginManifest, UpdateRelease } from '@agentkeeper/sdk'
import type { PluginRecord, PluginRuntimeState, PluginUpdateResult, UpdateAvailable } from '../shared/ipc-contract'
import type { PluginUiMessage } from '../shared/plugin-messages'
import type { EnginePluginRecord, PluginEngine, PluginInstallOptions } from './plugin-engine.js'
import { localizeManifestFromArchive, localizeManifestFromDirectory } from './plugin-l10n.js'
import type { PluginLibrary } from './plugin-library.js'
import { assertHttpsUrl, downloadToTmp, parseAuthority, pluginAuthority, readArchiveManifest, sha256File, stageLocalArchive, type PluginAuthority, type StagedArchive } from './plugin-packages.js'
import { requirePluginFile } from './plugin-paths.js'
import { registerSecret } from './remote/redact'
import type { PluginRegistryRow, PluginStore } from './plugin-store-types.js'
import { assertReleaseIdentity, comparePluginVersions, type PluginReleaseIdentity } from './plugin-update-policy.js'
import type { WorkItemRegistryFull, WorkItemRegistryImpl } from './plugins.js'
import { RuntimeMethodMissingError, type RemoteModule } from './runtime-link.js'
import type * as PluginService from './runtime/plugin-service'
import { InternalError, t } from './translate'

const INSTALL_TOKEN_TTL_MS = 15 * 60 * 1000
const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024
const LIST_START_WAIT_MS = 3_000
const NO_AUTHORITY: PluginAuthority = { permissions: [], networkHosts: [], environmentVariables: [] }

export interface PluginManagerDeps {
  /** Runs client-placed backends in this process. */
  engine: PluginEngine
  store: PluginStore
  packagesDir(): string
  library: PluginLibrary
  workItems: WorkItemRegistryImpl
  runtime: RemoteModule<typeof PluginService>
  /** The runtime's own registry, for plugins that change sides on this machine. */
  runtimeStore: RemoteModule<PluginStore>
  /** Where the runtime on this machine unpacks packages. */
  localRuntimePackagesDir(): string
  connection(): { local: boolean; connected: boolean; label: string }
  /** Resolves once the desktop's own plugins had their start. */
  engineReady?(): Promise<void>
  language(): string
  appVersion(): string
  developerMode(): boolean
  sendUi(message: PluginUiMessage): void
}

interface PendingInstall {
  source: { kind: 'akp'; staged: StagedArchive } | { kind: 'dev'; devPath: string; manifestHash: string }
  manifest: PluginManifest
  /** From this desktop's library, for a runtime that lacks the plugin or has an older one. */
  fromLibrary: boolean
  createdAt: number
}

function newer(a: string, b: string): boolean {
  return comparePluginVersions(a, b) > 0
}

async function fetchJson(url: URL, timeoutMs: number): Promise<{ ok: boolean; status: number; body: unknown }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' })
  return { ok: response.ok, status: response.status, body: response.ok ? await response.json() : null }
}

/**
 * One machine's plugins as the desktop sees them: those the desktop runs
 * itself and those that machine's runtime runs. It decides where a package goes and which side
 * answers; installing and running are the engines' job.
 */
export class PluginManager {
  private readonly pending = new Map<string, PendingInstall>()
  private runtimePlugins = new Map<string, EnginePluginRecord>()
  private runtimeVersion: string | null = null
  private runtimeUnsupported = false
  private readonly runtimeUi = new Map<string, Extract<PluginUiMessage, { action: 'add' }>>()
  private started: Promise<void> = Promise.resolve()
  private syncing: Promise<void> = Promise.resolve()
  private epoch = 0

  /** Work items from both sides, for the renderer. */
  readonly workItems: WorkItemRegistryFull

  constructor(private readonly deps: PluginManagerDeps) {
    this.workItems = this.combinedWorkItems()
  }

  // ---- lifecycle ----

  start(): Promise<void> {
    return this.started = (async () => {
      if (this.deps.connection().connected) await this.runtimeConnected()
      await this.deps.engine.start()
    })().catch((error) => console.error('[plugins] startup failed:', error))
  }

  stop(): Promise<void> {
    return this.deps.engine.stop()
  }

  /** Call on every new connection: what the runtime had contributed before may be gone. */
  runtimeConnected(): Promise<void> {
    const epoch = this.epoch
    return this.syncing = this.syncing.then(async () => {
      if (epoch !== this.epoch) return
      if (this.deps.connection().local) await this.adoptClientPlugins().catch((error) => console.error('[plugins] moving desktop plugins out of the runtime failed:', error))
      await this.refresh()
      this.dropRuntimeUi()
      if (!this.runtimeUnsupported) await this.deps.runtime.replayUi()
    }).catch((error) => console.error('[plugins] could not read the runtime\'s plugins:', error))
  }

  /** What is known about the runtime no longer applies: another one takes its place, or none. */
  async runtimeChanged(): Promise<void> {
    this.epoch++
    this.runtimePlugins.clear()
    this.dropRuntimeUi()
    this.runtimeVersion = null
    this.runtimeUnsupported = false
    await this.shadow()
  }

  /** Another client may have changed the runtime's plugins. */
  runtimePluginEvent(event: string): void {
    if (!['plugin.activated', 'plugin.deactivated', 'plugin.updated', 'plugin.uninstalled', 'plugin.unhealthy'].includes(event)) return
    void this.refresh().catch((error) => console.warn('[plugins] refresh failed:', error))
  }

  noteRuntimeUi(message: PluginUiMessage): void {
    if (message.action === 'add') this.runtimeUi.set(message.registrationId, message)
    else this.runtimeUi.delete(message.registrationId)
  }

  private dropRuntimeUi(): void {
    for (const { pluginId, registrationId } of this.runtimeUi.values()) this.deps.sendUi({ action: 'remove', pluginId, registrationId })
    this.runtimeUi.clear()
  }

  private async refresh(): Promise<void> {
    if (!this.deps.connection().connected) return
    const epoch = this.epoch
    try {
      const { version, plugins } = await this.deps.runtime.list(this.deps.language())
      if (epoch !== this.epoch) return
      this.runtimeVersion = version
      this.runtimeUnsupported = false
      this.runtimePlugins = new Map(plugins.map((plugin) => [plugin.id, plugin]))
    } catch (error) {
      if (!(error instanceof RuntimeMethodMissingError)) throw error
      if (epoch !== this.epoch) return
      this.runtimeUnsupported = true
      this.runtimePlugins.clear()
    }
    await this.shadow()
  }

  /**
   * The local runtime's copy of a plugin replaces a desktop-only one, so work
   * is not done twice. A server's copy works on other projects and replaces
   * nothing here.
   */
  private async shadow(moving?: string): Promise<void> {
    if (!this.deps.connection().local) return
    const suspended = new Set<string>(moving ? [moving] : [])
    for (const row of await this.deps.store.registryList()) {
      if (this.runtimePlugins.has(row.id) && this.placementOf(row) !== 'both') suspended.add(row.id)
    }
    await this.deps.engine.suspend(suspended)
  }

  private placementOf(row: PluginRegistryRow) {
    return pluginBackendPlacement(JSON.parse(row.manifest) as PluginManifest)
  }

  /**
   * Desktop plugins used to be registered in the runtime's database. Only the
   * runtime on this machine holds this desktop's entries. The old copy goes
   * last, so an interruption leaves one complete copy and the next start
   * finishes the move.
   */
  private async adoptClientPlugins(): Promise<void> {
    const { store, runtimeStore } = this.deps
    for (const row of await runtimeStore.registryList()) {
      if (row.source !== 'local') continue
      const manifest = PluginManifestSchema.safeParse(JSON.parse(row.manifest) as unknown)
      if (!manifest.success || manifest.data.id !== row.id || pluginBackendPlacement(manifest.data) !== 'client') continue
      const folder = `${row.id}@${row.version}`
      const oldRoot = path.join(this.deps.localRuntimePackagesDir(), folder)
      if (!await store.registryGet(row.id)) {
        const root = path.join(this.deps.packagesDir(), folder)
        try {
          await fsp.rm(root, { recursive: true, force: true })
          await fsp.cp(oldRoot, root, { recursive: true })
        } catch (error) {
          console.error(`[plugins] ${row.id}: package could not be moved; leaving it in place`, error)
          continue
        }
        const entries = await runtimeStore.storageEntries(row.id)
        await store.storageSetMany(row.id, entries.map(({ key, value }) => [key, value]))
        await store.registryInsert(row)
      }
      await runtimeStore.storageClear(row.id)
      await runtimeStore.registryDelete(row.id)
      await fsp.rm(oldRoot, { recursive: true, force: true })
    }
  }

  // ---- listing ----

  async list(): Promise<PluginRecord[]> {
    // Right after launch the list would show every plugin as inactive.
    await Promise.race([Promise.all([this.started, this.deps.engineReady?.()]), new Promise((resolve) => setTimeout(resolve, LIST_START_WAIT_MS))])
    const { connected } = this.deps.connection()
    const language = this.deps.language()
    await this.refresh().catch((error) => console.warn('[plugins] refresh failed:', error))

    const absent: PluginRuntimeState = this.runtimeUnsupported ? 'unsupported' : connected ? 'missing' : 'unreachable'
    const records = new Map<string, PluginRecord>()
    for (const plugin of this.runtimePlugins.values()) {
      const stored = this.deps.library.get(plugin.id)
      const older = stored !== null && plugin.source !== 'dev' && newer(stored.version, plugin.version)
      records.set(plugin.id, { ...plugin, runtimeState: !connected ? 'unreachable' : older ? 'older' : 'installed', ...(older ? { availableVersion: stored.version } : {}) })
    }
    for (const plugin of await this.deps.engine.list(language)) {
      const there = records.get(plugin.id)
      if (!there) records.set(plugin.id, plugin.placement === 'both' ? { ...plugin, runtimeState: absent, ...(this.deps.connection().local ? {} : { setup: undefined }) } : plugin)
      else if (plugin.placement === 'both' && plugin.status !== 'active') there.status = plugin.status
    }
    for (const manifest of this.deps.library.list()) {
      if (records.has(manifest.id)) continue
      records.set(manifest.id, {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        enabled: false,
        source: 'local',
        placement: pluginBackendPlacement(manifest),
        status: 'inactive',
        manifest: await this.deps.library.localize(manifest, language),
        actionRequired: false,
        grantedAuthority: NO_AUTHORITY,
        runtimeState: absent,
      })
    }
    return [...records.values()]
  }

  // ---- review and install ----

  async prepareInstall(source: { filePath?: string; manifestUrl?: string }): Promise<{ manifest: PluginManifest; token: string }> {
    if (Boolean(source.filePath) === Boolean(source.manifestUrl)) throw new Error(t('errors.pluginManager.provideExactlyOnePluginFileOr'))
    if (source.filePath) return this.review(await stageLocalArchive(source.filePath))

    const { ok, status, body } = await fetchJson(assertHttpsUrl(source.manifestUrl!, t('errors.pluginManager.updateManifestUrl')), 15_000)
    if (!ok) throw new Error(t('errors.pluginManager.failedToFetchPluginManifest', { status }))
    const feed = UpdateManifestSchema.safeParse(body)
    if (!feed.success) throw new Error(t('errors.pluginManager.urlDidNotReturnAValid'))
    const release = feed.data.releases
      .filter((candidate) => satisfiesMinimumAppVersion(this.deps.appVersion(), candidate.min_app_version))
      .sort((a, b) => comparePluginVersions(b.version, a.version))[0]
    if (!release) throw new Error(t('errors.pluginManager.noCompatibleReleaseFoundInUpdate'))
    return this.review(await this.download(feed.data.id, release), { expected: { id: feed.data.id, version: release.version } })
  }

  /** Reviews the stored package for a runtime that lacks the plugin or has an older version. */
  async prepareRuntimeInstall(pluginId: string): Promise<{ manifest: PluginManifest; token: string }> {
    this.requireRuntime()
    return this.review(await this.deps.library.stage(pluginId), { fromLibrary: true })
  }

  private async download(pluginId: string, release: UpdateRelease): Promise<StagedArchive> {
    const staged = await downloadToTmp(release.url)
    if (staged.sha256 !== release.sha256.toLowerCase()) {
      await this.discard(staged)
      throw new Error(t('errors.pluginManager.sha256MismatchForExpectedGot', { pluginId, expected: release.sha256, actual: staged.sha256 }))
    }
    return staged
  }

  private async discard(staged: StagedArchive): Promise<void> {
    await fsp.rm(staged.dir, { recursive: true, force: true }).catch(() => {})
  }

  private async review(staged: StagedArchive, options: { expected?: PluginReleaseIdentity; fromLibrary?: boolean } = {}): Promise<{ manifest: PluginManifest; token: string }> {
    let manifest: PluginManifest
    try {
      manifest = await readArchiveManifest(staged.path)
      if (options.expected) assertReleaseIdentity(options.expected, manifest)
    } catch (error) {
      await this.discard(staged)
      throw error
    }
    const token = this.remember({ source: { kind: 'akp', staged }, manifest, fromLibrary: options.fromLibrary ?? false, createdAt: Date.now() })
    return { manifest: await localizeManifestFromArchive(manifest, staged.path, this.deps.language()).catch(() => manifest), token }
  }

  private remember(install: PendingInstall): string {
    const token = randomUUID()
    this.pending.set(token, install)
    return token
  }

  async prepareDev(devPath: string): Promise<{ manifest: PluginManifest; token: string }> {
    this.requireDeveloperMode()
    const root = path.resolve(devPath)
    const manifestPath = path.join(root, 'manifest.json')
    const result = PluginManifestSchema.safeParse(JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as unknown)
    if (!result.success) throw new Error(t('errors.pluginManager.invalidManifest', { detail: JSON.stringify(result.error.flatten()) }))
    const manifest = result.data
    this.requireLocalFor(manifest)
    requirePluginFile(root, manifest.entry, 'Plugin entry') // i18n-ignore: plugin-paths messages stay English
    if (manifest.renderer) requirePluginFile(root, manifest.renderer.entry, 'Renderer entry') // i18n-ignore: plugin-paths messages stay English
    const token = this.remember({ source: { kind: 'dev', devPath: root, manifestHash: await sha256File(manifestPath) }, manifest, fromLibrary: false, createdAt: Date.now() })
    return { manifest: await localizeManifestFromDirectory(manifest, root, this.deps.language()).catch(() => manifest), token }
  }

  pendingInstall(token: string): { development: boolean; manifest: PluginManifest } | null {
    const pending = this.pending.get(token)
    return pending ? { development: pending.source.kind === 'dev', manifest: pending.manifest } : null
  }

  async confirmInstall(token: string): Promise<void> {
    const pending = this.pending.get(token)
    if (!pending) throw new Error(t('errors.pluginManager.noPendingInstallFoundItMay'))
    this.pending.delete(token)
    const { source } = pending
    try {
      if (Date.now() - pending.createdAt > INSTALL_TOKEN_TTL_MS) throw new Error(t('errors.pluginManager.pendingInstallExpiredReviewThePackage'))
      if (source.kind === 'dev') {
        await this.confirmDev(source, pending.manifest)
        return
      }
      if (await sha256File(source.staged.path) !== source.staged.sha256) throw new Error(t('errors.pluginManager.theStagedPluginPackageChangedAfter'))
      await this.refresh()
      const { id } = pending.manifest
      if (!pending.fromLibrary && await this.isInstalled(id)) throw new Error(t('errors.pluginManager.pluginIsAlreadyInstalledUseUpdateplugin', { id }))
      const result = await this.deploy(source.staged, pending.manifest, pluginAuthority(pending.manifest), true)
      // An older copy kept its earlier grant, and the user has just reviewed the new one.
      if (result.actionRequired) await this.approve(id)
    } finally {
      if (source.kind === 'akp') await this.discard(source.staged)
    }
  }

  private async confirmDev(source: { devPath: string; manifestHash: string }, manifest: PluginManifest): Promise<void> {
    this.requireDeveloperMode()
    if (await sha256File(path.join(source.devPath, 'manifest.json')) !== source.manifestHash) {
      throw new Error(t('errors.pluginManager.theDevelopmentPluginManifestChangedAfter'))
    }
    this.requireLocalFor(manifest)
    const placement = pluginBackendPlacement(manifest)
    const approved = pluginAuthority(manifest)
    if (placement !== 'client') await this.deps.runtime.loadDev(source.devPath, approved)
    if (placement !== 'runtime') await this.deps.engine.loadDev(source.devPath, approved)
    await this.refresh()
  }

  cancelInstall(token: string): void {
    const pending = this.pending.get(token)
    this.pending.delete(token)
    if (pending?.source.kind === 'akp') void this.discard(pending.source.staged)
  }

  private async isInstalled(pluginId: string): Promise<boolean> {
    return this.runtimePlugins.has(pluginId) || Boolean(await this.deps.store.registryGet(pluginId))
  }

  private requireDeveloperMode(): void {
    if (!this.deps.developerMode()) throw new Error(t('errors.pluginManager.pluginDeveloperModeIsDisabled'))
  }

  private requireRuntime(): void {
    const { connected, label } = this.deps.connection()
    if (!connected) throw new Error(t('errors.pluginManager.runtimeNotConnected', { runtime: label }))
    if (this.runtimeUnsupported) throw new Error(t('errors.pluginManager.runtimeTooOld', { runtime: label }))
  }

  /** An unpacked folder is on this machine, so another machine's runtime cannot load it. */
  private requireLocalFor(manifest: PluginManifest): void {
    if (pluginBackendPlacement(manifest) === 'client') return
    this.requireRuntime()
    const { local, label } = this.deps.connection()
    if (!local) throw new Error(t('errors.pluginManager.unpackedNeedsLocalRuntime', { runtime: label }))
  }

  // ---- placing a package ----

  /** Sends the package to the runtime, which checks size and digest before it opens it. */
  private async upload(staged: StagedArchive): Promise<string> {
    const { runtime } = this.deps
    const file = await fsp.open(staged.path, 'r')
    try {
      const { size } = await file.stat()
      const id = await runtime.beginUpload(size, staged.sha256)
      try {
        for (let offset = 0; offset < size;) {
          const chunk = Buffer.alloc(Math.min(UPLOAD_CHUNK_BYTES, size - offset))
          const { bytesRead } = await file.read(chunk, 0, chunk.length, offset)
          if (bytesRead === 0) throw new Error(t('errors.pluginManager.theStagedPluginPackageChangedAfter'))
          await runtime.uploadChunk(id, offset, new Uint8Array(chunk.subarray(0, bytesRead)))
          offset += bytesRead
        }
        return id
      } catch (error) {
        await runtime.cancelUpload(id).catch(() => {})
        throw error
      }
    } finally {
      await file.close()
    }
  }

  /**
   * Installs or updates a package on every side its manifest names, moving
   * state when the plugin changes sides on this machine. `approved` covers
   * sides that have no copy yet; an existing copy keeps its own grant.
   */
  private async deploy(staged: StagedArchive, manifest: PluginManifest, approved: PluginAuthority, reviewed: boolean): Promise<PluginUpdateResult> {
    const { engine, runtime, store, runtimeStore } = this.deps
    const { local } = this.deps.connection()
    const placement = pluginBackendPlacement(manifest)
    const expected = { id: manifest.id, version: manifest.version }
    const here = await store.registryGet(manifest.id)
    const there = this.runtimePlugins.get(manifest.id)
    const results: PluginUpdateResult[] = []
    const carry = async (from: { version: string; enabled: boolean }, entries: Promise<Array<{ key: string; value: string }>> | Array<{ key: string; value: string }>): Promise<PluginInstallOptions['carry']> => ({
      storage: (await entries).map(({ key, value }) => [key, value]),
      enabled: from.enabled,
      previousVersion: from.version,
    })

    if (placement !== 'client' || there) this.requireRuntime()
    let installedThere = false
    try {
      // A plugin that already runs in both and is missing from this runtime
      // is only added to it when the user asks for that.
      const addThere = placement !== 'client' && !there && (reviewed || !here || this.placementOf(here) === 'client')
      if (addThere) {
        const moved = local && here ? here : null
        if (moved) await this.shadow(moved.id)
        const uploadId = await this.upload(staged)
        results.push(await runtime.install(uploadId, {
          approved: moved && !reviewed ? parseAuthority(moved.granted_authority) : approved,
          expected,
          ...(moved ? { carry: await carry({ version: moved.version, enabled: moved.enabled === 1 }, store.storageEntries(moved.id)) } : {}),
        }))
        installedThere = true
      } else if (placement !== 'client' && there && newer(manifest.version, there.version)) {
        results.push(await runtime.update(await this.upload(staged), expected))
      }

      if (placement !== 'runtime') {
        if (!here) {
          const moved = local && there ? there : null
          results.push(await engine.install(staged, {
            approved: moved && !reviewed ? moved.grantedAuthority : approved,
            expected,
            ...(moved ? { carry: await carry(moved, runtimeStore.storageEntries(moved.id)) } : {}),
          }))
        } else if (newer(manifest.version, here.version)) {
          results.push(await engine.update(staged, expected))
        }
      }
    } catch (error) {
      if (installedThere) await (here || there ? runtime.release(manifest.id) : runtime.uninstall(manifest.id)).catch((cleanup) => console.error('[plugins] rollback failed:', cleanup))
      await this.refresh().catch(() => this.shadow())
      throw error
    }

    // On this machine both sides read the same credentials, so the copy that
    // is no longer needed leaves without clearing them. Another machine's
    // runtime keeps its own, and the desktop's copy stays for local use.
    if (placement === 'client' && there) await (local ? runtime.release(manifest.id) : runtime.uninstall(manifest.id))
    if (placement === 'runtime' && here && local) await engine.release(manifest.id)
    if (placement === 'client') await this.deps.library.remove(manifest.id)
    else await this.deps.library.save(staged, manifest)
    await this.refresh()
    const blocked = results.find((result) => result.actionRequired)
    return blocked ?? { actionRequired: false, addedAuthority: NO_AUTHORITY }
  }

  // ---- updates ----

  async checkForUpdates(): Promise<UpdateAvailable[]> {
    return (await this.findUpdates()).map(({ release: _release, ...update }) => update)
  }

  private async findUpdates(): Promise<Array<UpdateAvailable & { release: UpdateRelease }>> {
    const updates: Array<UpdateAvailable & { release: UpdateRelease }> = []
    await Promise.allSettled((await this.list()).filter((plugin) => plugin.enabled && plugin.source !== 'dev').map(async (plugin) => {
      if (!plugin.manifest.update_url) return
      const { ok, body } = await fetchJson(assertHttpsUrl(plugin.manifest.update_url, t('errors.pluginManager.updateUrl')), 10_000)
      const feed = UpdateManifestSchema.safeParse(body)
      if (!ok || !feed.success || feed.data.id !== plugin.id) return
      const hosts = [this.deps.appVersion(), ...(plugin.placement !== 'client' && this.runtimeVersion ? [this.runtimeVersion] : [])]
      const release = feed.data.releases
        .filter((candidate) => newer(candidate.version, plugin.version) && hosts.every((version) => satisfiesMinimumAppVersion(version, candidate.min_app_version)))
        .sort((a, b) => comparePluginVersions(b.version, a.version))[0]
      if (release) updates.push({ pluginId: plugin.id, currentVersion: plugin.version, availableVersion: release.version, releaseNotes: release.release_notes, release })
    }))
    return updates
  }

  async update(pluginId: string): Promise<PluginUpdateResult> {
    const update = (await this.findUpdates()).find((candidate) => candidate.pluginId === pluginId)
    if (!update) throw new Error(t('errors.ipc.noUpdateAvailableForPlugin', { pluginId }))
    const staged = await this.download(pluginId, update.release)
    try {
      const manifest = await readArchiveManifest(staged.path)
      assertReleaseIdentity({ id: pluginId, version: update.release.version }, manifest, update.currentVersion)
      // Nobody has reviewed this plugin for a machine it was never on, so it
      // arrives there disabled and waits for approval.
      return await this.deploy(staged, manifest, NO_AUTHORITY, false)
    } finally {
      await this.discard(staged)
    }
  }

  // ---- management ----

  /** Runs `action` on every side whose copy is in use. */
  private async onEach(pluginId: string, action: { runtime(): Promise<unknown>; client(): Promise<unknown> }): Promise<void> {
    await this.syncing
    const there = this.runtimePlugins.has(pluginId)
    const here = await this.deps.store.registryGet(pluginId)
    if (!there && !here) throw new Error(this.deps.library.get(pluginId) ? this.missingMessage(pluginId) : t('errors.pluginManager.pluginNotFound', { pluginId }))
    if (there) {
      this.requireRuntime()
      await action.runtime()
    }
    if (here && (!there || this.placementOf(here) === 'both')) await action.client()
    if (there) await this.refresh()
  }

  enable(pluginId: string): Promise<void> {
    return this.onEach(pluginId, { runtime: () => this.deps.runtime.enable(pluginId), client: () => this.deps.engine.enable(pluginId) })
  }

  disable(pluginId: string): Promise<void> {
    return this.onEach(pluginId, { runtime: () => this.deps.runtime.disable(pluginId), client: () => this.deps.engine.disable(pluginId) })
  }

  approve(pluginId: string): Promise<void> {
    return this.onEach(pluginId, { runtime: () => this.deps.runtime.approve(pluginId), client: () => this.deps.engine.approve(pluginId) })
  }

  async uninstall(pluginId: string): Promise<void> {
    const plugin = this.runtimePlugins.get(pluginId)
    // On a server, this removes the server's copy. The desktop's own copy and
    // stored package stay, for the local runtime and for other servers.
    if (plugin && !this.deps.connection().local) {
      this.requireRuntime()
      await this.deps.runtime.uninstall(pluginId)
      await this.refresh()
      return
    }
    if (plugin || await this.deps.store.registryGet(pluginId)) {
      await this.onEach(pluginId, { runtime: () => this.deps.runtime.uninstall(pluginId), client: () => this.deps.engine.uninstall(pluginId) })
    } else if (!this.deps.library.get(pluginId)) {
      throw new Error(t('errors.pluginManager.pluginNotFound', { pluginId }))
    }
    await this.deps.library.remove(pluginId)
  }

  async unloadDev(pluginId: string): Promise<void> {
    if (this.runtimePlugins.get(pluginId)?.source === 'dev') await this.deps.runtime.unloadDev(pluginId)
    await this.deps.engine.unloadDev(pluginId)
    await this.refresh()
  }

  /** Stop unpacked code immediately, wherever it runs. */
  async stopAllDev(): Promise<void> {
    for (const [token, pending] of this.pending) if (pending.source.kind === 'dev') this.pending.delete(token)
    await this.deps.engine.stopAllDev()
    if (this.deps.connection().connected && [...this.runtimePlugins.values()].some((plugin) => plugin.source === 'dev')) await this.deps.runtime.stopAllDev()
    await this.refresh()
  }

  // ---- use ----

  private missingMessage(pluginId: string): string {
    const { connected, label } = this.deps.connection()
    const plugin = this.deps.library.get(pluginId)?.name ?? pluginId
    if (!connected) return t('errors.pluginManager.runtimeNotConnected', { runtime: label })
    if (this.runtimeUnsupported) return t('errors.pluginManager.runtimeTooOld', { runtime: label })
    return t('errors.pluginManager.missingOnRuntime', { plugin, runtime: label })
  }

  async invoke(pluginId: string, commandId: string, args: unknown): Promise<unknown> {
    // A view that reloads with a new connection asks before the plugins on it are known.
    await this.syncing
    if (this.runtimePlugins.has(pluginId)) {
      const answer = await this.deps.runtime.invoke(pluginId, commandId, args)
      if (answer.handled) return answer.result
    }
    if (this.deps.engine.canInvoke(pluginId, commandId)) return this.deps.engine.invoke(pluginId, commandId, args)
    if (!await this.isInstalled(pluginId) && this.deps.library.get(pluginId)) throw new Error(this.missingMessage(pluginId))
    throw new Error(t('errors.ipc.providerNotAvailable'))
  }

  async rendererBundle(pluginId: string, viewId: string): Promise<{ script: string }> {
    await this.syncing
    return this.runtimePlugins.has(pluginId)
      ? this.deps.runtime.rendererBundle(pluginId, viewId)
      : this.deps.engine.rendererBundle(pluginId, viewId)
  }

  async getConfig(pluginId: string): Promise<Record<string, unknown>> {
    await this.syncing
    return this.runtimePlugins.has(pluginId) ? this.deps.runtime.getConfig(pluginId) : this.deps.engine.settings(pluginId)
  }

  /**
   * Settings belong to one machine. A plugin that also runs in the desktop
   * keeps its copy here unchanged when a server's is edited.
   */
  private async onSettings(pluginId: string, action: { runtime(): Promise<void>; client(): Promise<void> }): Promise<void> {
    await this.syncing
    if (this.deps.connection().local) return this.onEach(pluginId, action)
    if (this.runtimePlugins.has(pluginId)) {
      this.requireRuntime()
      await action.runtime()
      await this.refresh()
      return
    }
    const here = await this.deps.store.registryGet(pluginId)
    if (!here || this.placementOf(here) !== 'client') throw new Error(this.missingMessage(pluginId))
    await action.client()
  }

  /** Goes to the machine that runs the plugin, and nowhere else. */
  setSecret(pluginId: string, key: string, value: string | null): Promise<void> {
    registerSecret(value)
    return this.onSettings(pluginId, { runtime: () => this.deps.runtime.setSecret(pluginId, key, value), client: () => this.deps.engine.setSecret(pluginId, key, value) })
  }

  setConfig(pluginId: string, config: unknown): Promise<void> {
    return this.onSettings(pluginId, { runtime: () => this.deps.runtime.setConfig(pluginId, config), client: () => this.deps.engine.setConfig(pluginId, config) })
  }

  async replayRuntimeUi(): Promise<void> {
    if (this.deps.connection().connected && !this.runtimeUnsupported) await this.deps.runtime.replayUi()
  }

  private combinedWorkItems(): WorkItemRegistryFull {
    const { workItems: local, runtime } = this.deps
    const route = (op: PluginService.WorkItemOperation) => async (...args: unknown[]) => {
      await this.syncing
      const target = args[0]
      const source = typeof target === 'string' ? target : (target as { sourceId?: string } | undefined)?.sourceId
      if (source !== undefined && this.runtimePlugins.has(source)) {
        const answer = await runtime.workItems(op, args)
        if (answer.handled) return answer.result
      }
      return (local[op] as (...values: unknown[]) => Promise<unknown>)(...args)
    }
    const register = () => { throw new InternalError('Work-item sources register with an engine') }
    return {
      register,
      unregister: register,
      list: async (sourceId?: string) => {
        if (sourceId !== undefined) return route('list')(sourceId)
        await this.syncing
        const asked = this.runtimePlugins.size > 0 && this.deps.connection().connected
        const [answer, here] = await Promise.all([asked ? runtime.workItems('list', []) : null, local.list()])
        const there = answer?.handled ? answer.result as typeof here : []
        const sources = new Set(there.map((item) => item.source))
        return [...there, ...here.filter((item) => !sources.has(item.source))]
      },
      get: route('get'),
      updateStatus: route('updateStatus'),
      getTransitions: route('getTransitions'),
      transition: route('transition'),
      addComment: route('addComment'),
      create: route('create'),
    } as WorkItemRegistryFull
  }
}
