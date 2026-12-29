import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { pluginBackendPlacement, PluginManifestSchema, pluginSettingKind, satisfiesMinimumAppVersion } from '@agentkeeper/sdk'
import type { EventBus, PluginLocale, PluginManifest } from '@agentkeeper/sdk'
import type { PluginRecord, PluginSetupStatus, PluginSource, PluginUpdateResult } from '../shared/ipc-contract'
import type { PluginProject, PluginUiMessage } from '../shared/plugin-messages'
import { extractPluginArchive } from './plugin-archive.js'
import { authoritiesEqual, authorityFromManifest, parseAuthority as parseHostAuthority } from './plugin-authority.js'
import { PluginHost } from './plugin-host.js'
import { localizeManifestFromDirectory } from './plugin-l10n.js'
import { authorityExpansion, hasAuthorityExpansion, parseAuthority, pluginAuthority, type PluginAuthority, type StagedArchive } from './plugin-packages.js'
import { requirePluginFile, resolvePluginPath } from './plugin-paths.js'
import { MAX_PLUGIN_ENTRY_BYTES, type PluginSandboxFactory } from './plugin-sandbox-types.js'
import type { PluginRegistryRow, PluginStore } from './plugin-store-types.js'
import { assertReleaseIdentity, type PluginReleaseIdentity } from './plugin-update-policy.js'
import type { WorkItemRegistryFull } from './plugins.js'
import type { PluginSecrets } from './secrets.js'
import { InternalError, t } from './translate'

const RENDERER_BYTES = 5 * 1024 * 1024
const RELOAD_DEBOUNCE_MS = 300
const MAX_SECRET_BYTES = 64 * 1024
/** The `plugin.unhealthy` reason that means the plugin could not sign in. */
const SIGN_IN_FAILED = 'auth'

/** The process an engine runs backends in. */
export type PluginSide = 'client' | 'runtime'

export interface PluginEngineDeps {
  side: PluginSide
  store: PluginStore
  /** Holds one `<id>@<version>` folder per installed plugin. */
  packagesDir(): string
  createSandbox: PluginSandboxFactory
  workItems: WorkItemRegistryFull
  events: EventBus
  secrets(pluginId: string): PluginSecrets
  projects(): Promise<PluginProject[]>
  sendUi(message: PluginUiMessage): void
  locale(): PluginLocale
  app(): { version: string; packaged: boolean }
}

export interface PluginInstallOptions {
  /** Exactly what the user reviewed. A package that asks for more is installed disabled. */
  approved: PluginAuthority
  expected?: PluginReleaseIdentity
  /** State of the copy this one replaces, when a plugin moves to another process on the same machine. */
  carry?: { storage: Array<[string, string]>; enabled: boolean; previousVersion: string }
}

/** A plugin's own state on one side; the desktop merges both sides into one list. */
export type EnginePluginRecord = Omit<PluginRecord, 'runtimeState'>

function invalidManifest(error: { flatten(): unknown }): Error {
  return new Error(t('errors.pluginManager.invalidManifest', { detail: JSON.stringify(error.flatten()) }))
}

function secretSettings(manifest: PluginManifest | null): string[] {
  return Object.entries(manifest?.settings_schema?.properties ?? {}).filter(([, property]) => pluginSettingKind(property) === 'secret').map(([key]) => key)
}

/**
 * Installs and runs plugin backends in one process. The desktop and the
 * runtime each have an engine and differ only in what `deps` provides, so
 * consent, archive, and protocol checks cannot drift apart between them.
 */
export class PluginEngine {
  private readonly hosts = new Map<string, PluginHost>()
  private readonly watchers = new Map<string, fs.FSWatcher>()
  private readonly suspended = new Set<string>()
  private readonly signInFailed = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: PluginEngineDeps) {
    deps.events.on('plugin.unhealthy', ({ pluginId, reason }) => { if (reason === SIGN_IN_FAILED) this.signInFailed.add(pluginId) })
    for (const event of ['plugin.healthy', 'plugin.uninstalled'] as const) deps.events.on(event, ({ pluginId }) => { this.signInFailed.delete(pluginId) })
  }

  /** Several clients can manage one runtime; changes to installed plugins run one at a time. */
  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation)
    this.queue = next.catch(() => {})
    return next
  }

  private runsHere(manifest: PluginManifest): boolean {
    const placement = pluginBackendPlacement(manifest)
    return placement === 'both' || placement === this.deps.side
  }

  private root(row: Pick<PluginRegistryRow, 'id' | 'version' | 'dev_path'>): string {
    return row.dev_path ? path.resolve(row.dev_path) : path.join(this.deps.packagesDir(), `${row.id}@${row.version}`)
  }

  private async requireRow(pluginId: string): Promise<PluginRegistryRow> {
    const row = await this.deps.store.registryGet(pluginId)
    if (!row) throw new Error(t('errors.pluginManager.pluginNotFound', { pluginId }))
    return row
  }

  /**
   * The registry is the consent boundary. Executable packages are never
   * discovered by walking writable directories: a leftover or manually dropped
   * folder must not become executable merely because it exists.
   */
  start(): Promise<void> {
    return this.exclusive(async () => {
      await this.deps.store.clearDevPluginRegistry()
      const startable: PluginManifest[] = []
      for (const row of await this.deps.store.registryList({ enabled: 1, action_required: 0 })) {
        const manifest = this.approvedManifest(row)
        if (manifest?.activation_events.includes('onStartup')) startable.push(manifest)
      }
      await this.startAll(startable)
    })
  }

  private approvedManifest(row: PluginRegistryRow): PluginManifest | null {
    let raw: unknown
    try { raw = JSON.parse(row.manifest) } catch { raw = null }
    const result = PluginManifestSchema.safeParse(raw)
    if (!result.success || result.data.id !== row.id || result.data.version !== row.version) {
      console.warn(`[plugins] invalid approved manifest for ${row.id}`)
      return null
    }
    return this.runsHere(result.data) ? result.data : null
  }

  private async startAll(manifests: PluginManifest[]): Promise<void> {
    const results = await Promise.allSettled(manifests.map((manifest) => this.spawnAndActivate(manifest)))
    for (const result of results) if (result.status === 'rejected') console.error('[plugins] activation error:', result.reason)
  }

  /** Whether this app or runtime is new enough. A development build reports the last released version. */
  private isCompatible(minimum: string | undefined): boolean {
    const app = this.deps.app()
    return !app.packaged || satisfiesMinimumAppVersion(app.version, minimum)
  }

  private assertInstallable(manifest: PluginManifest): void {
    if (!this.runsHere(manifest)) throw new InternalError(`Plugin ${manifest.id} does not run in the ${this.deps.side}`)
    if (!this.isCompatible(manifest.min_app_version)) {
      const values = { plugin: manifest.name, required: manifest.min_app_version!, version: this.deps.app().version }
      throw new Error(this.deps.side === 'client' ? t('errors.pluginManager.needsNewerApp', values) : t('errors.pluginManager.needsNewerRuntime', values))
    }
  }

  private async spawn(manifest: PluginManifest): Promise<void> {
    const { store, events } = this.deps
    const row = await store.registryGet(manifest.id)
    if (!row) throw new Error(`[plugins] refusing to spawn unregistered plugin: ${manifest.id}`)
    if (row.enabled === 0 || row.action_required === 1 || this.suspended.has(manifest.id)) return
    const registered = PluginManifestSchema.safeParse(JSON.parse(row.manifest) as unknown)
    if (!registered.success || registered.data.id !== manifest.id || row.version !== manifest.version || !this.runsHere(registered.data)) {
      throw new Error(`[plugins] manifest does not match the approved registry record: ${manifest.id}`)
    }
    const authority = parseHostAuthority(row.granted_authority)
    if (!authoritiesEqual(authority, authorityFromManifest(registered.data))) {
      await store.registryUpdate(manifest.id, { enabled: 0, action_required: 1 })
      throw new Error(`[plugins] approved authority does not match manifest: ${manifest.id}`)
    }
    if (!this.isCompatible(manifest.min_app_version)) {
      console.warn(`[plugins] ${manifest.id} requires >= ${manifest.min_app_version}, this is ${this.deps.app().version}`)
      events.emit('plugin.unhealthy', { pluginId: manifest.id, reason: `Requires app >= ${manifest.min_app_version}` })
      return
    }

    const entryPath = requirePluginFile(this.root(row), manifest.entry, 'Plugin entry') // i18n-ignore: plugin-paths messages stay English
    const stat = await fsp.lstat(entryPath)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_PLUGIN_ENTRY_BYTES) {
      throw new Error(`[plugins] invalid backend artifact: ${manifest.id}`)
    }
    const source = await fsp.readFile(entryPath, 'utf8')
    const secrets = this.deps.secrets(manifest.id)
    if (authority.permissions.includes('secrets')) {
      await secrets.adoptLegacy()
      await this.adoptPlainSecrets(manifest, secrets)
    }
    this.signInFailed.delete(manifest.id)

    const host = new PluginHost(manifest, source, authority, {
      store,
      eventBus: events,
      workItems: this.deps.workItems,
      secrets,
      projects: () => this.deps.projects(),
      sendUi: (message) => this.deps.sendUi(message),
      createSandbox: this.deps.createSandbox,
      onStopped: () => { if (this.hosts.get(manifest.id) === host) this.hosts.delete(manifest.id) },
    })
    await host.spawn()
    // Sent before activate so `ctx.locale` is already right inside activate().
    host.setLocale(this.deps.locale())
    this.hosts.set(manifest.id, host)
  }

  /** A release can declare a setting secret that earlier ones kept in storage. */
  private async adoptPlainSecrets(manifest: PluginManifest, secrets: PluginSecrets): Promise<void> {
    for (const key of secretSettings(manifest)) {
      const stored = await this.deps.store.storageGet(manifest.id, key)
      if (stored === undefined) continue
      const value = JSON.parse(stored) as unknown
      if (typeof value !== 'string') {
        console.warn(`[plugins] ${manifest.id}: the stored value of secret setting ${key} is not text and was left in place`)
        continue
      }
      // Setting a secret clears storage, so a value found here is the one last in use.
      if (value) await secrets.set(key, value)
      await this.deps.store.storageDelete(manifest.id, key)
    }
  }

  private async activate(pluginId: string): Promise<void> {
    const host = this.hosts.get(pluginId)
    if (!host) throw new Error(`[plugins] no running host for plugin: ${pluginId}`)
    await host.activate(await this.config(pluginId))
  }

  private async spawnAndActivate(manifest: PluginManifest): Promise<void> {
    await this.spawn(manifest)
    if (this.hosts.has(manifest.id)) await this.activate(manifest.id)
  }

  private async stopHost(pluginId: string): Promise<void> {
    const host = this.hosts.get(pluginId)
    if (!host) return
    try {
      await host.deactivate()
    } catch (error) {
      console.warn(`[plugins] ${pluginId}: lifecycle shutdown failed; forcing removal`, error)
    } finally {
      this.hosts.delete(pluginId)
    }
  }

  private async unpack(staged: StagedArchive): Promise<{ dir: string; raw: unknown; manifest: PluginManifest }> {
    const dir = path.join(staged.dir, `extracted-${this.deps.side}`)
    await fsp.mkdir(dir, { mode: 0o700 })
    await extractPluginArchive(staged.path, dir)
    const raw = JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8')) as unknown
    const result = PluginManifestSchema.safeParse(raw)
    if (!result.success) throw invalidManifest(result.error)
    const manifest = result.data
    this.assertInstallable(manifest)
    requirePluginFile(dir, manifest.entry, 'Plugin entry') // i18n-ignore: plugin-paths messages stay English
    if (manifest.renderer) requirePluginFile(dir, manifest.renderer.entry, 'Renderer entry') // i18n-ignore: plugin-paths messages stay English
    return { dir, raw, manifest }
  }

  /** Staging is in the system's temporary folder, which is often another filesystem than the data folder. */
  private async place(extracted: string, destination: string): Promise<void> {
    await fsp.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
    // Anything here is a leftover: the registry has no row for this version.
    await fsp.rm(destination, { recursive: true, force: true })
    try {
      await fsp.rename(extracted, destination)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
      const incoming = `${destination}.incoming`
      await fsp.rm(incoming, { recursive: true, force: true })
      await fsp.cp(extracted, incoming, { recursive: true })
      await fsp.rename(incoming, destination)
    }
  }

  install(staged: StagedArchive, options: PluginInstallOptions): Promise<PluginUpdateResult> {
    return this.exclusive(async () => {
      const { store } = this.deps
      const { dir, raw, manifest } = await this.unpack(staged)
      if (options.expected) assertReleaseIdentity(options.expected, manifest)
      if (await store.registryGet(manifest.id)) throw new Error(t('errors.pluginManager.pluginIsAlreadyInstalledUseUpdateplugin', { id: manifest.id }))

      const requested = pluginAuthority(manifest)
      const addedAuthority = authorityExpansion(options.approved, requested)
      const actionRequired = hasAuthorityExpansion(addedAuthority)
      const enabled = !actionRequired && (options.carry?.enabled ?? true)
      const destination = this.root({ id: manifest.id, version: manifest.version, dev_path: null })
      let inserted = false
      try {
        await this.place(dir, destination)
        if (options.carry?.storage.length) await store.storageSetMany(manifest.id, options.carry.storage)
        await store.registryInsert({
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          enabled: enabled ? 1 : 0,
          manifest: JSON.stringify(raw),
          source: 'local',
          installed_at: Date.now(),
          dev_path: null,
          granted_authority: JSON.stringify(actionRequired ? options.approved : requested),
          action_required: actionRequired ? 1 : 0,
        })
        inserted = true
        if (enabled) {
          await this.spawn(manifest)
          const host = this.hosts.get(manifest.id)
          if (options.carry) {
            if (host) await this.activate(manifest.id)
            await host?.update(options.carry.previousVersion)
          } else {
            await host?.install()
            if (host) await this.activate(manifest.id)
          }
        }
      } catch (error) {
        // A failed lifecycle hook must not leave an installed-but-partial record.
        await this.stopHost(manifest.id)
        if (inserted) await store.registryDelete(manifest.id)
        await store.storageClear(manifest.id)
        await fsp.rm(destination, { recursive: true, force: true }).catch(() => {})
        throw error
      }
      this.deps.events.emit('plugin.installed', { pluginId: manifest.id, version: manifest.version })
      return { actionRequired, addedAuthority }
    })
  }

  update(staged: StagedArchive, expected: PluginReleaseIdentity): Promise<PluginUpdateResult> {
    return this.exclusive(async () => {
      const { store } = this.deps
      const pluginId = expected.id
      const row = await this.requireRow(pluginId)
      const previousVersion = row.version
      const { dir, raw, manifest } = await this.unpack(staged)
      assertReleaseIdentity(expected, manifest, previousVersion)

      const requested = pluginAuthority(manifest)
      const addedAuthority = authorityExpansion(parseAuthority(row.granted_authority), requested)
      const actionRequired = hasAuthorityExpansion(addedAuthority)
      const newDir = this.root({ id: pluginId, version: manifest.version, dev_path: null })
      const nowSecret = new Set(secretSettings(manifest))
      const plainSecrets = (await store.storageEntries(pluginId)).filter(({ key }) => nowSecret.has(key))
      let registryUpdated = false
      let oldStopped = false
      try {
        await this.place(dir, newDir)
        await this.stopHost(pluginId)
        oldStopped = true
        await store.registryUpdate(pluginId, {
          name: manifest.name,
          version: manifest.version,
          enabled: actionRequired ? 0 : row.enabled,
          manifest: JSON.stringify(raw),
          // A release that asks for less keeps only what it asks for.
          ...(actionRequired ? {} : { granted_authority: JSON.stringify(requested) }),
          action_required: actionRequired ? 1 : 0,
        })
        registryUpdated = true
        if (row.enabled === 1 && !actionRequired) {
          await this.spawnAndActivate(manifest)
          await this.hosts.get(pluginId)?.update(previousVersion)
        }
      } catch (error) {
        if (registryUpdated) {
          await this.stopHost(pluginId)
          const { id: _id, installed_at: _installedAt, ...previous } = row
          await store.registryUpdate(pluginId, previous)
          // The previous version still reads these from its settings.
          if (plainSecrets.length) await store.storageSetMany(pluginId, plainSecrets.map(({ key, value }) => [key, value]))
        }
        await fsp.rm(newDir, { recursive: true, force: true }).catch(() => {})
        if (oldStopped && row.enabled === 1) await this.restart(row)
        throw error
      }
      if (!row.dev_path) {
        await fsp.rm(this.root(row), { recursive: true, force: true }).catch((error) => console.warn(`[plugins] ${pluginId}: could not remove superseded version`, error))
      }
      this.deps.events.emit('plugin.updated', { pluginId, previousVersion, version: manifest.version })
      return { actionRequired, addedAuthority }
    })
  }

  private async restart(row: PluginRegistryRow): Promise<void> {
    try {
      await this.spawnAndActivate(PluginManifestSchema.parse(JSON.parse(row.manifest) as unknown))
    } catch (error) {
      await this.deps.store.registryUpdate(row.id, { enabled: 0 })
      console.error(`[plugins] ${row.id}: update rollback could not reactivate the previous version`, error)
    }
  }

  uninstall(pluginId: string): Promise<void> {
    return this.exclusive(async () => {
      const row = await this.requireRow(pluginId)
      if (row.source === 'bundled') throw new Error(t('errors.pluginManager.cannotUninstallBundledPlugin', { pluginId }))
      // Closed first so a file event mid-uninstall cannot start the plugin again.
      this.unwatch(pluginId)
      try {
        await this.hosts.get(pluginId)?.uninstall()
      } catch (error) {
        // Lifecycle callbacks are advisory. A plugin must not be able to veto or
        // indefinitely block a host-owned control action.
        console.warn(`[plugins] ${pluginId}: uninstall hook failed`, error)
      }
      await this.stopHost(pluginId)
      // Cleared before the ID is released for reuse.
      await this.deps.secrets(pluginId).clear()
      await this.forget(row)
      this.deps.events.emit('plugin.uninstalled', { pluginId })
    })
  }

  /** Removes a copy that has been replaced by one in another process, keeping the credentials both share. */
  release(pluginId: string): Promise<void> {
    return this.exclusive(async () => {
      const row = await this.requireRow(pluginId)
      await this.stopHost(pluginId)
      await this.forget(row)
    })
  }

  private async forget(row: PluginRegistryRow): Promise<void> {
    if (!row.dev_path) await fsp.rm(this.root(row), { recursive: true, force: true }).catch(() => {})
    await this.deps.store.storageClear(row.id)
    await this.deps.store.registryDelete(row.id)
  }

  enable(pluginId: string): Promise<void> {
    return this.exclusive(() => this.enableNow(pluginId))
  }

  private async enableNow(pluginId: string): Promise<void> {
    const { store } = this.deps
    const row = await this.requireRow(pluginId)
    if (row.action_required === 1) throw new Error(t('errors.pluginManager.pluginPermissionsChangedReviewAndApprove'))

    let raw: unknown = JSON.parse(row.manifest)
    if (row.dev_path) {
      try {
        raw = JSON.parse(await fsp.readFile(path.join(row.dev_path, 'manifest.json'), 'utf8'))
        await store.registryUpdate(pluginId, { manifest: JSON.stringify(raw) })
      } catch { /* the approved manifest stands */ }
    }
    const result = PluginManifestSchema.safeParse(raw)
    if (!result.success) throw invalidManifest(result.error)
    const manifest = result.data
    this.assertInstallable(manifest)
    if (hasAuthorityExpansion(authorityExpansion(parseAuthority(row.granted_authority), pluginAuthority(manifest)))) {
      await store.registryUpdate(pluginId, { enabled: 0, manifest: JSON.stringify(raw), action_required: 1 })
      throw new Error(t('errors.pluginManager.pluginPermissionsChangedReviewAndApprove'))
    }
    await store.registryUpdate(pluginId, { enabled: 1 })
    if (this.hosts.has(pluginId)) return

    const root = this.root(row)
    // An unpacked plugin may not be built yet; it starts on the next change.
    if (!fs.existsSync(resolvePluginPath(root, manifest.entry, 'Plugin entry'))) { // i18n-ignore: plugin-paths label
      console.info(`[plugins] ${pluginId}: entry not found in ${root}, enabled without starting`)
      return
    }
    await this.spawnAndActivate(manifest)
  }

  approve(pluginId: string): Promise<void> {
    return this.exclusive(async () => {
      const row = await this.requireRow(pluginId)
      const manifest = PluginManifestSchema.parse(JSON.parse(row.manifest) as unknown)
      await this.deps.store.registryUpdate(pluginId, { granted_authority: JSON.stringify(pluginAuthority(manifest)), action_required: 0 })
      await this.enableNow(pluginId)
    })
  }

  disable(pluginId: string): Promise<void> {
    return this.exclusive(async () => {
      await this.deps.store.registryUpdate(pluginId, { enabled: 0 })
      await this.stopHost(pluginId)
    })
  }

  /** Stops the named plugins without disabling them, and starts any that are no longer named. */
  suspend(pluginIds: ReadonlySet<string>): Promise<void> {
    return this.exclusive(async () => {
      const resumed = [...this.suspended].filter((id) => !pluginIds.has(id))
      this.suspended.clear()
      for (const id of pluginIds) this.suspended.add(id)
      for (const id of pluginIds) await this.stopHost(id)
      const manifests: PluginManifest[] = []
      for (const id of resumed) {
        const row = await this.deps.store.registryGet(id)
        const manifest = row && !this.hosts.has(id) ? this.approvedManifest(row) : null
        if (manifest) manifests.push(manifest)
      }
      await this.startAll(manifests)
    })
  }

  loadDev(dirPath: string, approved: PluginAuthority): Promise<void> {
    return this.exclusive(async () => {
      const { store } = this.deps
      const manifestPath = path.join(dirPath, 'manifest.json')
      const raw = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as unknown
      const result = PluginManifestSchema.safeParse(raw)
      if (!result.success) throw invalidManifest(result.error)
      const manifest = result.data
      this.assertInstallable(manifest)
      const authority = JSON.stringify(pluginAuthority(manifest))
      if (JSON.stringify(approved) !== authority) throw new Error(t('errors.pluginManager.developmentPluginAuthorityChangedAfterReview'))
      requirePluginFile(dirPath, manifest.entry, 'Plugin entry') // i18n-ignore: plugin-paths messages stay English
      if (manifest.renderer) requirePluginFile(dirPath, manifest.renderer.entry, 'Renderer entry') // i18n-ignore: plugin-paths messages stay English

      await this.stopHost(manifest.id)
      this.unwatch(manifest.id)
      const fields = {
        name: manifest.name, version: manifest.version, enabled: 1, manifest: JSON.stringify(raw), source: 'dev',
        dev_path: dirPath, granted_authority: authority, action_required: 0,
      }
      if (await store.registryGet(manifest.id)) await store.registryUpdate(manifest.id, fields)
      else await store.registryInsert({ id: manifest.id, installed_at: Date.now(), ...fields })
      await this.spawnAndActivate(manifest)

      let timer: ReturnType<typeof setTimeout> | null = null
      this.watchers.set(manifest.id, fs.watch(dirPath, { recursive: true }, () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          void this.exclusive(() => this.reloadDev(manifest.id, manifestPath, authority))
            .catch((error) => console.error(`[plugin-dev:${manifest.id}] reload failed:`, error))
        }, RELOAD_DEBOUNCE_MS)
      }))
    })
  }

  private async reloadDev(pluginId: string, manifestPath: string, authority: string): Promise<void> {
    if (!this.watchers.has(pluginId)) return
    await this.stopHost(pluginId)
    const raw = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as unknown
    const result = PluginManifestSchema.safeParse(raw)
    if (!result.success || result.data.id !== pluginId) { console.error(`[plugin-dev:${pluginId}] manifest invalid after reload`); return }
    if (JSON.stringify(pluginAuthority(result.data)) !== authority || !this.runsHere(result.data)) {
      await this.deps.store.registryUpdate(pluginId, { enabled: 0, action_required: 1 })
      this.unwatch(pluginId)
      console.warn(`[plugin-dev:${pluginId}] authority or placement changed; native review is required`)
      return
    }
    await this.deps.store.registryUpdate(pluginId, { version: result.data.version, manifest: JSON.stringify(raw) })
    await this.spawnAndActivate(result.data)
    console.info(`[plugin-dev:${pluginId}] reload complete`)
  }

  private unwatch(pluginId: string): void {
    this.watchers.get(pluginId)?.close()
    this.watchers.delete(pluginId)
  }

  unloadDev(pluginId: string): Promise<void> {
    return this.exclusive(async () => {
      const row = await this.deps.store.registryGet(pluginId)
      if (row?.source !== 'dev') return
      this.unwatch(pluginId)
      await this.stopHost(pluginId)
      await this.deps.store.registryDelete(pluginId)
    })
  }

  /** Stops unpacked code while keeping its registry entry and source folder. */
  stopAllDev(): Promise<void> {
    return this.exclusive(async () => {
      for (const { id } of await this.deps.store.registryList({ source: 'dev' })) {
        this.unwatch(id)
        await this.stopHost(id)
        await this.deps.store.registryUpdate(id, { enabled: 0 })
      }
    })
  }

  async stop(): Promise<void> {
    for (const id of [...this.watchers.keys()]) this.unwatch(id)
    await Promise.allSettled([...this.hosts.keys()].map((id) => this.stopHost(id)))
  }

  async list(language: string): Promise<EnginePluginRecord[]> {
    const rows = await this.deps.store.registryList()
    const records = await Promise.all(rows.map(async (row): Promise<EnginePluginRecord | null> => {
      const result = PluginManifestSchema.safeParse(JSON.parse(row.manifest) as unknown)
      if (!result.success || !this.runsHere(result.data)) return null
      const manifest = result.data
      const host = this.hosts.get(row.id)
      return {
        id: row.id,
        name: row.name,
        version: row.version,
        enabled: row.enabled === 1,
        source: row.source as PluginSource,
        placement: pluginBackendPlacement(manifest),
        pullRequestProvider: host?.supportsPullRequests(row.id) ?? false,
        pullRequestCreate: host?.hasCommand(`${row.id}.pullRequestProvider.create`) ?? false,
        status: host ? 'active' : 'inactive',
        manifest: await localizeManifestFromDirectory(manifest, this.root(row), language).catch(() => manifest),
        actionRequired: row.action_required === 1,
        grantedAuthority: parseAuthority(row.granted_authority),
        ...(row.dev_path ? { devPath: row.dev_path } : {}),
        setup: await this.setup(manifest),
      }
    }))
    return records.filter((record): record is EnginePluginRecord => record !== null)
  }

  async rendererBundle(pluginId: string, viewId: string): Promise<{ script: string }> {
    const row = await this.deps.store.registryGet(pluginId)
    if (!row || row.enabled !== 1) throw new Error(t('errors.pluginManager.providerNotAvailable'))
    const manifest = PluginManifestSchema.parse(JSON.parse(row.manifest) as unknown)
    if (!manifest.permissions.includes('ui') || !manifest.renderer?.views.includes(viewId)) {
      throw new Error(t('errors.pluginManager.providerViewNotAvailable'))
    }
    const entry = requirePluginFile(this.root(row), manifest.renderer.entry, 'Renderer entry') // i18n-ignore: plugin-paths messages stay English
    if ((await fsp.stat(entry)).size > RENDERER_BYTES) throw new InternalError('Invalid provider renderer bundle')
    return { script: await fsp.readFile(entry, 'utf8') }
  }

  private async manifestOf(pluginId: string): Promise<PluginManifest | null> {
    const row = await this.deps.store.registryGet(pluginId)
    return row ? PluginManifestSchema.safeParse(JSON.parse(row.manifest) as unknown).data ?? null : null
  }

  private async setup(manifest: PluginManifest): Promise<PluginSetupStatus> {
    const schema = manifest.settings_schema
    const values = schema?.required?.length ? await this.settings(manifest.id) : {}
    const secrets: Record<string, boolean> = {}
    for (const key of secretSettings(manifest)) {
      try { secrets[key] = Boolean(await this.deps.secrets(manifest.id).get(key)) } catch (error) {
        console.warn(`[plugins] ${manifest.id}: could not check a secret setting:`, error)
      }
    }
    const missingSettings = (schema?.required ?? []).filter((key) => {
      const property = schema?.properties[key]
      // An untouched switch is off, which is a value.
      if (!property || property.type === 'boolean' || pluginSettingKind(property) === 'secret') return false
      return (values[key] ?? property.default ?? '') === ''
    })
    return { missingSettings, secrets, signInFailed: this.signInFailed.has(manifest.id) }
  }

  /** What the plugin gets as `ctx.config`: everything it stored, apart from secrets. */
  private async config(pluginId: string): Promise<Record<string, unknown>> {
    const secret = new Set(secretSettings(await this.manifestOf(pluginId)))
    const rows = await this.deps.store.storageEntries(pluginId)
    return Object.fromEntries(rows.filter((row) => !secret.has(row.key)).map((row) => [row.key, JSON.parse(row.value) as unknown]))
  }

  /** What a client may read: declared settings, without secrets or the plugin's other stored data. */
  async settings(pluginId: string): Promise<Record<string, unknown>> {
    const declared = (await this.manifestOf(pluginId))?.settings_schema?.properties ?? {}
    return Object.fromEntries(Object.entries(await this.config(pluginId)).filter(([key]) => Object.hasOwn(declared, key)))
  }

  async setConfig(pluginId: string, config: unknown): Promise<void> {
    await this.requireRow(pluginId)
    if (config !== null && typeof config === 'object') {
      const secret = secretSettings(await this.manifestOf(pluginId))
      if (secret.some((key) => Object.hasOwn(config, key))) throw new InternalError('A secret setting cannot be stored with the other settings')
      await this.deps.store.storageSetMany(pluginId, Object.entries(config).map(([key, value]) => [key, JSON.stringify(value)]))
    }
    await this.settingsChanged(pluginId)
  }

  /** Stores a secret where this engine runs. Nothing here returns one to a client. */
  async setSecret(pluginId: string, key: string, value: string | null): Promise<void> {
    await this.requireRow(pluginId)
    if (!secretSettings(await this.manifestOf(pluginId)).includes(key)) throw new InternalError(`Plugin ${pluginId} has no secret setting with this name`)
    if (value !== null && (typeof value !== 'string' || !value || Buffer.byteLength(value) > MAX_SECRET_BYTES)) throw new InternalError('Invalid secret value')
    const secrets = this.deps.secrets(pluginId)
    if (value === null) await secrets.delete(key)
    else await secrets.set(key, value)
    // An earlier release may have left a copy in storage that would come back at the next start.
    await this.deps.store.storageDelete(pluginId, key)
    await this.settingsChanged(pluginId)
  }

  /** Plugins read `config` as the whole of their settings, and look up secrets again themselves. */
  private async settingsChanged(pluginId: string): Promise<void> {
    this.deps.events.emit('settings.changed', { pluginId, config: await this.config(pluginId) })
  }

  canInvoke(pluginId: string, commandId: string): boolean {
    return this.hosts.get(pluginId)?.hasCommand(commandId) ?? false
  }

  invoke(pluginId: string, commandId: string, args: unknown): Promise<unknown> {
    const host = this.hosts.get(pluginId)
    if (!host) return Promise.reject(new Error(t('errors.pluginManager.providerNotAvailable')))
    return host.invokeCommand(commandId, args)
  }

  replayUi(): void {
    for (const host of this.hosts.values()) host.replayUi()
  }

  localeChanged(): void {
    const locale = this.deps.locale()
    for (const host of this.hosts.values()) host.setLocale(locale)
  }
}
