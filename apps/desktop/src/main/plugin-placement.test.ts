import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginBackendPlacement, PluginPermission } from '@agentkeeper/sdk'
import type { PluginUiMessage } from '../shared/plugin-messages'
import { PluginEngine } from './plugin-engine'
import { filePluginStore } from './plugin-file-store'
import { PluginLibrary } from './plugin-library'
import { PluginManager } from './plugin-manager'
import { copySettings, offerSettings } from './plugin-settings-copy'
import { NodePluginSandbox } from './plugin-node-sandbox'
import { sha256File } from './plugin-packages'
import type { PluginStore } from './plugin-store-types'
import { createPluginEventBus, WorkItemRegistryImpl } from './plugins'
import type { RemoteModule } from './runtime-link'
import { RuntimeMethodMissingError } from './runtime-link'
import type * as PluginService from './runtime/plugin-service'

process.env['AGENTKEEPER_SECRETS_BACKEND'] = 'file'

// Reports where it runs through everything a plugin can reach.
const SOURCE = `var AgentKeeperPluginModule = { default: {
  async activate(ctx) {
    const id = ctx.config.__id || '%ID%'
    ctx.commands.register({ id: id + '.where', label: 'Where', handler: async () => ({
      version: '%VERSION%',
      projects: (await ctx.projects.list()).map((project) => project.path),
      token: await ctx.secrets.get('token'),
      setting: await ctx.storage.get('setting'),
    }) })
    ctx.commands.register({ id: id + '.save', label: 'Save', handler: async (args) => { await ctx.secrets.set('token', args.token); await ctx.storage.set('setting', args.setting) } })
    ctx.workItems.register({ id, label: id, list: async () => [{ id: '1', source: id, externalRef: 'X-1', title: '%VERSION%', body: '', status: 'open', links: [] }], get: async () => undefined })
    ctx.ui.contribute('settingsPanels', { id: 'panel', label: 'Panel' })
  },
} }`

let root: string
const cleanup: Array<() => Promise<unknown>> = []

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-placement-')) })
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
  fs.rmSync(root, { recursive: true, force: true })
})

interface PackageOptions {
  id?: string
  version?: string
  placement?: PluginBackendPlacement
  permissions?: PluginPermission[]
  minAppVersion?: string
  source?: string
  settings?: { properties: Record<string, object>; required?: string[] }
}

function unpacked(options: PackageOptions = {}): string {
  const { id = 'probe', version = '1.0.0', placement, permissions = ['commands', 'projects', 'secrets', 'ui', 'workItems'], minAppVersion, source = SOURCE, settings } = options
  const dir = fs.mkdtempSync(path.join(root, 'package-'))
  fs.mkdirSync(path.join(dir, 'dist'))
  fs.writeFileSync(path.join(dir, 'dist', 'index.js'), source.replaceAll('%ID%', id).replaceAll('%VERSION%', version))
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    schema_version: 1, id, name: 'Probe', version, entry: 'dist/index.js', permissions,
    ...(placement ? { backend_placement: placement } : {}),
    ...(minAppVersion ? { min_app_version: minAppVersion } : {}),
    ...(settings ? { settings_schema: { type: 'object', ...settings } } : {}),
  }))
  return dir
}

function pack(options: PackageOptions = {}): string {
  const dir = unpacked(options)
  const zip = new AdmZip()
  zip.addLocalFolder(dir)
  const file = `${dir}.akp`
  zip.writeZip(file)
  return file
}

interface Machine { data: string; store: PluginStore; service: typeof PluginService; ui: PluginUiMessage[]; events: unknown[]; stop(): Promise<void> }

/** A real plugin service, as agentkeeperd loads it, over its own data folder. */
async function machine(name: string, version = '1.0.0', prepare?: (store: PluginStore) => void): Promise<Machine> {
  const data = path.join(root, name)
  fs.mkdirSync(data, { recursive: true })
  const store = filePluginStore(path.join(data, 'db'))
  prepare?.(store)
  const ui: PluginUiMessage[] = []
  const events: unknown[] = []
  vi.resetModules()
  vi.doMock('./runtime/environment', () => ({ runtimePaths: () => ({ userData: data, temp: os.tmpdir() }), runtimeInfo: () => ({ version, packaged: true }) }))
  vi.doMock('./plugin-store', () => store)
  vi.doMock('./task-cleanup', () => ({ onPullRequestMerged: vi.fn(), onWorkItemStatusChanged: vi.fn() }))
  vi.doMock('./git', () => ({ detectRemoteSources: async () => [] }))
  vi.doMock('./store', () => ({ recentProjectsStore: { list: () => [{ path: `/${name}/project`, name: 'project', remotes: [] }] } }))
  vi.doMock('./runtime/events', () => ({ emit: (topic: string, payload: PluginUiMessage) => { events.push({ topic, payload }); if (topic === 'plugin.ui') ui.push(payload) } }))
  vi.doMock('./runtime/locale', () => ({ runtimePluginLocale: () => ({ language: 'en', format: 'en-US' }) }))
  const service = await import('./runtime/plugin-service')
  service.startPlugins()
  const stop = () => service.stopPlugins()
  cleanup.push(stop)
  return { data, store, service, ui, events, stop }
}

interface Connection { machine: Machine | null; local: boolean; label: string }

async function desktop(connection: Connection) {
  const data = path.join(root, 'desktop')
  const store = filePluginStore(path.join(data, 'client-data'))
  const workItems = new WorkItemRegistryImpl()
  const sent: PluginUiMessage[] = []
  const secrets = new Map<string, Map<string, string>>()
  const engine = new PluginEngine({
    side: 'client',
    store,
    packagesDir: () => path.join(data, 'plugins', 'client'),
    createSandbox: (id, source, startupId) => new NodePluginSandbox(id, source, startupId),
    workItems,
    events: createPluginEventBus(),
    secrets: (id) => {
      const values = secrets.get(id) ?? new Map<string, string>()
      secrets.set(id, values)
      return { get: async (key) => values.get(key), set: async (key, value) => { values.set(key, value) }, delete: async (key) => { values.delete(key) }, clear: async () => values.clear(), adoptLegacy: async () => {} }
    },
    projects: async () => [{ path: '/desktop/project', name: 'project', remotes: [] }],
    sendUi: (message) => { sent.push(message) },
    locale: () => ({ language: 'en', format: 'en-US' }),
    app: () => ({ version: '1.0.0', packaged: true }),
  })
  const remote = <T extends object>(pick: (machine: Machine) => T) => new Proxy({}, {
    get: (_target, name) => async (...args: unknown[]) => {
      if (!connection.machine) throw new Error('not connected')
      const fn = (pick(connection.machine) as Record<string | symbol, unknown>)[name]
      if (typeof fn !== 'function') throw new RuntimeMethodMissingError(`Method not found: ${String(name)}`)
      return fn(...args)
    },
  })
  const manager = new PluginManager({
    engine,
    store,
    packagesDir: () => path.join(data, 'plugins', 'client'),
    library: new PluginLibrary(() => path.join(data, 'plugins', 'library')),
    workItems,
    runtime: remote((target) => target.service) as RemoteModule<typeof PluginService>,
    runtimeStore: remote((target) => target.store) as RemoteModule<PluginStore>,
    localRuntimePackagesDir: () => path.join(root, 'local', 'plugins', 'installed'),
    connection: () => ({ local: connection.local, connected: connection.machine !== null, label: connection.label }),
    language: () => 'en',
    appVersion: () => '1.0.0',
    developerMode: () => true,
    sendUi: (message) => { sent.push(message) },
  })
  cleanup.push(() => manager.stop())
  await manager.start()
  const connect = async (next: Connection) => {
    Object.assign(connection, next)
    await manager.runtimeChanged()
    await manager.runtimeConnected()
  }
  const install = async (file: string) => manager.confirmInstall((await manager.prepareInstall({ filePath: file })).token)
  const where = (id = 'probe') => manager.invoke(id, `${id}.where`, {}) as Promise<{ version: string; projects: string[]; token?: string; setting?: string }>
  const record = async (id = 'probe') => (await manager.list()).find((plugin) => plugin.id === id)
  return { manager, engine, store, sent, data, connect, install, where, record }
}

describe('plugin placement', () => {
  it('runs each plugin where its manifest says, and routes to it', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await app.install(pack({ id: 'mail' }))
    await app.install(pack({ id: 'probe', placement: 'runtime' }))
    await app.install(pack({ id: 'twin', placement: 'both' }))

    expect((await app.where('mail')).projects).toEqual(['/desktop/project'])
    expect((await app.where('probe')).projects).toEqual(['/server/project'])
    expect((await app.where('twin')).projects).toEqual(['/server/project'])
    expect((await server.store.registryList()).map((row) => row.id).sort()).toEqual(['probe', 'twin'])
    expect((await app.store.registryList()).map((row) => row.id).sort()).toEqual(['mail', 'twin'])
    expect(fs.existsSync(path.join(server.data, 'plugins', 'installed', 'probe@1.0.0', 'manifest.json'))).toBe(true)

    const items = await app.manager.workItems.list()
    expect(items.map((item) => item.source).sort()).toEqual(['mail', 'probe', 'twin'])
    expect(await app.manager.workItems.list('probe')).toHaveLength(1)
    expect((await app.manager.list()).map(({ id, placement, runtimeState, status }) => ({ id, placement, runtimeState, status })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'mail', placement: 'client', runtimeState: undefined, status: 'active' },
      { id: 'probe', placement: 'runtime', runtimeState: 'installed', status: 'active' },
      { id: 'twin', placement: 'both', runtimeState: 'installed', status: 'active' },
    ])
  }, 60_000)

  it('keeps secrets and storage on the runtime that runs the plugin', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await app.install(pack({ placement: 'runtime' }))
    await app.manager.invoke('probe', 'probe.save', { token: 'server-token', setting: 'on' })
    expect(await app.where()).toMatchObject({ token: 'server-token', setting: 'on' })
    expect(fs.readdirSync(path.join(server.data, 'runtime')).some((name) => name.startsWith('secrets'))).toBe(true)
    expect(fs.existsSync(path.join(app.data, 'client-data', 'storage', 'probe.json'))).toBe(false)
  }, 60_000)

  it('says when the connected runtime lacks a plugin or has an older one, and installs it there after a review', async () => {
    const local = await machine('local')
    const app = await desktop({ machine: local, local: true, label: 'This computer' })
    await app.install(pack({ placement: 'runtime', version: '1.1.0' }))

    const server = await machine('server')
    await app.connect({ machine: server, local: false, label: 'alice@server' })
    expect(await app.record()).toMatchObject({ runtimeState: 'missing', enabled: false, status: 'inactive', version: '1.1.0' })
    await expect(app.where()).rejects.toThrow('Probe is not installed on alice@server')

    const review = await app.manager.prepareRuntimeInstall('probe')
    expect(review.manifest.id).toBe('probe')
    await app.manager.confirmInstall(review.token)
    expect(await app.where()).toMatchObject({ version: '1.1.0', projects: ['/server/project'] })

    const old = await machine('old')
    const other = await desktop({ machine: old, local: false, label: 'old' })
    await other.install(pack({ placement: 'runtime', version: '1.0.0' }))
    // Another desktop with a newer package connects to the same runtime.
    await other.manager.stop()
    fs.rmSync(path.join(root, 'desktop'), { recursive: true, force: true })
    const newer = await desktop({ machine: local, local: true, label: 'This computer' })
    await newer.manager.uninstall('probe')
    await newer.install(pack({ placement: 'runtime', version: '1.2.0' }))
    await newer.connect({ machine: old, local: false, label: 'old' })
    expect(await newer.record()).toMatchObject({ runtimeState: 'older', version: '1.0.0', availableVersion: '1.2.0', enabled: true })
    await newer.manager.confirmInstall((await newer.manager.prepareRuntimeInstall('probe')).token)
    expect(await newer.record()).toMatchObject({ runtimeState: 'installed', version: '1.2.0', status: 'active' })
  }, 90_000)

  it('names a runtime that is too old for plugins or not connected', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: { ...server, service: {} as typeof PluginService }, local: false, label: 'server' })
    await expect(app.install(pack({ placement: 'runtime' }))).rejects.toThrow('The AgentKeeper runtime on server is too old to run plugins')
    await app.connect({ machine: null, local: false, label: 'server' })
    await expect(app.install(pack({ placement: 'runtime' }))).rejects.toThrow('server is not connected')
    // Desktop plugins do not depend on it.
    await app.install(pack({ id: 'mail' }))
    expect((await app.where('mail')).projects).toEqual(['/desktop/project'])
  }, 60_000)

  it('refuses a package that needs a newer runtime and leaves nothing behind', async () => {
    const server = await machine('server', '0.9.0')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await expect(app.install(pack({ placement: 'runtime', minAppVersion: '1.0.0' }))).rejects.toThrow(/needs an AgentKeeper runtime 1\.0\.0 or newer.*0\.9\.0/)
    expect(await server.store.registryList()).toEqual([])
    expect(await app.record()).toBeUndefined()
  }, 60_000)

  it('moves a desktop plugin to the local runtime with its settings, and gives a server a fresh copy to approve', async () => {
    const local = await machine('local')
    const app = await desktop({ machine: local, local: true, label: 'This computer' })
    await app.install(pack({ version: '1.0.0' }))
    await app.manager.setConfig('probe', { setting: 'kept' })

    const next = pack({ version: '2.0.0', placement: 'runtime' })
    const feed = { id: 'probe', releases: [{ version: '2.0.0', url: 'https://example.com/probe.akp', sha256: await sha256File(next) }] }
    const row = (await app.store.registryGet('probe'))!
    await app.store.registryUpdate('probe', { manifest: JSON.stringify({ ...JSON.parse(row.manifest), update_url: 'https://example.com/feed.json' }) })
    vi.stubGlobal('fetch', async (url: URL) => url.pathname.endsWith('.json') ? Response.json(feed) : new Response(fs.readFileSync(next)))
    try {
      const server = await machine('server')
      await app.connect({ machine: server, local: false, label: 'server' })
      expect(await app.manager.update('probe')).toMatchObject({ actionRequired: true })
      expect(await app.record()).toMatchObject({ version: '2.0.0', enabled: false, actionRequired: true, runtimeState: 'installed' })
      await app.manager.approve('probe')
      expect(await app.where()).toMatchObject({ version: '2.0.0', projects: ['/server/project'], setting: undefined })

      await app.connect({ machine: local, local: true, label: 'This computer' })
      expect(await app.where()).toMatchObject({ version: '1.0.0', projects: ['/desktop/project'], setting: 'kept' })
      expect(await app.manager.update('probe')).toMatchObject({ actionRequired: false })
      expect(await app.where()).toMatchObject({ version: '2.0.0', projects: ['/local/project'], setting: 'kept' })
      expect(await app.store.registryList()).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  }, 90_000)

  it('moves desktop plugins out of the local runtime\'s database once', async () => {
    const legacy = unpacked({ id: 'legacy' })
    const manifest = fs.readFileSync(path.join(legacy, 'manifest.json'), 'utf8')
    const installed = path.join(root, 'local', 'plugins', 'installed', 'legacy@1.0.0')
    fs.cpSync(legacy, installed, { recursive: true })
    const { permissions } = JSON.parse(manifest) as { permissions: string[] }
    const seed = (store: PluginStore) => {
      void store.registryInsert({ id: 'legacy', name: 'Probe', version: '1.0.0', enabled: 1, manifest, source: 'local', installed_at: 1, dev_path: null, granted_authority: JSON.stringify({ permissions, networkHosts: [], environmentVariables: [] }), action_required: 0 })
      void store.storageSet('legacy', 'setting', '"kept"')
    }
    const local = await machine('local', '1.0.0', seed)
    const app = await desktop({ machine: local, local: true, label: 'This computer' })
    expect(await app.where('legacy')).toMatchObject({ projects: ['/desktop/project'], setting: 'kept' })
    expect(await local.store.registryList()).toEqual([])
    expect(await local.store.storageEntries('legacy')).toEqual([])
    expect(fs.existsSync(installed)).toBe(false)

    // A server's rows are never this desktop's.
    const server = await machine('server', '1.0.0', seed)
    await app.connect({ machine: server, local: false, label: 'server' })
    expect(await server.store.registryList()).toHaveLength(1)
    expect((await app.manager.list()).map((plugin) => plugin.id)).toEqual(['legacy'])
    expect(await app.where('legacy')).toMatchObject({ projects: ['/desktop/project'] })
  }, 60_000)

  it('removes only the server\'s copy while connected to a server', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await app.install(pack({ placement: 'runtime' }))
    await app.manager.uninstall('probe')
    expect(await server.store.registryList()).toEqual([])
    expect(await app.record()).toMatchObject({ runtimeState: 'missing' })
    await app.manager.uninstall('probe')
    expect(await app.record()).toBeUndefined()
  }, 60_000)

  it('loads unpacked runtime plugins only on this computer', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    const dir = unpacked({ placement: 'runtime' })
    await expect(app.manager.prepareDev(dir)).rejects.toThrow('cannot be loaded on server')
    const local = await machine('local')
    await app.connect({ machine: local, local: true, label: 'This computer' })
    await app.manager.confirmInstall((await app.manager.prepareDev(dir)).token)
    expect((await app.where()).projects).toEqual(['/local/project'])
    await app.manager.stopAllDev()
    expect(await app.record()).toMatchObject({ status: 'inactive', enabled: false, source: 'dev' })
  }, 60_000)

  it('answers a view that asks while a new connection is still being read', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await app.install(pack({ placement: 'runtime' }))
    await app.manager.runtimeChanged()
    const reading = app.manager.runtimeConnected()
    await expect(app.where()).resolves.toMatchObject({ projects: ['/server/project'] })
    await reading
  }, 60_000)

  it('drops contributions the previous connection left behind', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    app.manager.noteRuntimeUi({ action: 'add', pluginId: 'gone', registrationId: 'r1', slot: 'settingsPanels', contribution: {} })
    await app.manager.runtimeConnected()
    expect(app.sent).toContainEqual({ action: 'remove', pluginId: 'gone', registrationId: 'r1' })
  }, 60_000)
})

describe('plugin setup on a server', () => {
  const settings = {
    required: ['url', 'token'],
    properties: {
      url: { type: 'string', kind: 'plain', title: 'Site URL' },
      mirror: { type: 'string', kind: 'plain' },
      proxy: { type: 'string', kind: 'plain' },
      cache: { type: 'string', kind: 'plain' },
      program: { type: 'string', kind: 'machine' },
      note: { type: 'string' },
      compact: { type: 'boolean' },
      token: { type: 'string', kind: 'secret', title: 'Token' },
    },
  }
  const SECRET = 'local-secret-value-1'
  const SERVER_SECRET = 'server-secret-value-2'

  async function both(options: PackageOptions = {}) {
    const local = await machine('local')
    const server = await machine('server')
    const here = await desktop({ machine: local, local: true, label: 'This computer' })
    const there = await desktop({ machine: server, local: false, label: 'server' })
    await here.install(pack({ placement: 'runtime', settings, ...options }))
    await there.manager.confirmInstall((await there.manager.prepareRuntimeInstall('probe')).token)
    return { local, server, here, there }
  }

  it('offers only settings declared plain, and names the rest without their values', async () => {
    const { here, there, server } = await both()
    await here.manager.setConfig('probe', {
      url: 'https://example.com', compact: false, note: 'typed-into-a-plain-field', program: 'tool', cache: '/Users/me/cache',
      mirror: 'http://localhost:8080/x', proxy: 'https://me:hunter2hunter2@proxy.example.com',
    })
    await here.manager.setSecret('probe', 'token', SECRET)
    // Everything else a plugin stores stays, whatever it is called.
    await here.manager.setConfig('probe', { projectMappings: [{ projectPath: '/Users/me/app' }] })

    const offer = await offerSettings(here.manager, there.manager, 'probe')
    expect(offer.copy).toEqual([{ key: 'url', title: 'Site URL', value: 'https://example.com' }, { key: 'compact', title: 'compact', value: false }])
    expect(Object.fromEntries(offer.leftOut.map(({ key, reason }) => [key, reason]))).toEqual({
      mirror: 'machine', proxy: 'secret', cache: 'machine', program: 'machine', note: 'unknown', token: 'secret',
    })
    expect(JSON.stringify(offer.leftOut)).not.toMatch(/hunter2|typed-into|Users|local-secret/)

    // The keys come from the renderer, so asking for more than was offered copies no more.
    await copySettings(here.manager, there.manager, 'probe', ['url', 'token', 'note', 'proxy', 'projectMappings'])
    expect(await server.store.storageEntries('probe')).toEqual([{ key: 'url', value: '"https://example.com"' }])
    expect((await there.where()).token).toBeUndefined()
    expect((await there.record())?.setup).toEqual({ missingSettings: [], secrets: { token: false }, signInFailed: false })

    await there.manager.setConfig('probe', { compact: true })
    expect((await offerSettings(here.manager, there.manager, 'probe')).copy).toEqual([])
  }, 60_000)

  it('follows the stricter declaration when the versions differ', async () => {
    const { here, there } = await both()
    await here.manager.setConfig('probe', { url: 'https://example.com', compact: true })
    const stricter = { properties: { ...settings.properties, url: { type: 'string', kind: 'secret' }, compact: { type: 'string', kind: 'plain' } } }
    await there.manager.uninstall('probe')
    await there.install(pack({ placement: 'runtime', version: '1.1.0', settings: stricter }))
    const offer = await offerSettings(here.manager, there.manager, 'probe')
    expect(offer.copy).toEqual([])
    expect(offer.leftOut.map(({ key, reason }) => [key, reason])).toEqual([['url', 'secret'], ['compact', 'unknown']])
  }, 60_000)

  it('sets a secret on one server only and never returns, logs, or announces it', async () => {
    const logged: unknown[][] = []
    for (const level of ['debug', 'info', 'log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args) })
    try {
      const { local, server, here, there } = await both()
      expect((await there.record())?.setup).toEqual({ missingSettings: ['url'], secrets: { token: false }, signInFailed: false })
      await there.manager.setSecret('probe', 'token', SERVER_SECRET)

      expect((await there.where()).token).toBe(SERVER_SECRET)
      expect((await here.where()).token).toBeUndefined()
      expect((await here.record())?.setup?.secrets).toEqual({ token: false })
      const visible = JSON.stringify([
        await there.manager.list(), await there.manager.getConfig('probe'), await server.service.list('en'), await server.service.getConfig('probe'),
        await offerSettings(here.manager, there.manager, 'probe'), server.events, local.events, logged.map((args) => args.map(String)),
      ])
      expect(visible).not.toContain(SERVER_SECRET)
      expect(server.events).toContainEqual({ topic: 'plugin.event', payload: { event: 'settings.changed', payload: { pluginId: 'probe' } } })
      expect(await server.store.storageEntries('probe')).toEqual([])

      await expect(there.manager.setConfig('probe', { token: SERVER_SECRET })).rejects.toThrow('A secret setting cannot be stored')
      await expect(there.manager.setSecret('probe', 'url', SERVER_SECRET)).rejects.toThrow('no secret setting')
      await expect(there.manager.setSecret('probe', 'token', '')).rejects.toThrow('Invalid secret value')
      await there.manager.setSecret('probe', 'token', null)
      expect((await there.record())?.setup?.secrets).toEqual({ token: false })
    } finally {
      vi.restoreAllMocks()
    }
  }, 60_000)

  it('moves a value out of storage once a release declares it secret', async () => {
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await app.install(pack({ placement: 'runtime' }))
    await app.manager.setConfig('probe', { token: SECRET, setting: 'on' })
    const update = async (options: PackageOptions) => {
      const next = pack({ placement: 'runtime', version: '1.1.0', settings, ...options })
      const bytes = new Uint8Array(fs.readFileSync(next))
      const upload = await server.service.beginUpload(bytes.length, await sha256File(next))
      await server.service.uploadChunk(upload, 0, bytes)
      await server.service.update(upload, { id: 'probe', version: '1.1.0' })
    }
    await expect(update({ source: 'var AgentKeeperPluginModule = { default: { activate() { throw new Error("no") } } }' })).rejects.toThrow('no')
    expect(await server.store.storageGet('probe', 'token')).toBe(JSON.stringify(SECRET))

    await update({})
    expect(await server.store.storageEntries('probe')).toEqual([{ key: 'setting', value: '"on"' }])
    expect(await app.where()).toMatchObject({ version: '1.1.0', token: SECRET })
    expect(JSON.stringify([await app.manager.getConfig('probe'), await app.manager.list()])).not.toContain(SECRET)
  }, 60_000)

  it('leaves the desktop\'s own copy alone when a server\'s settings change', async () => {
    const { here, there, server } = await both({ placement: 'both' })
    await there.manager.setConfig('probe', { url: 'https://server.example.com' })
    expect(await server.service.getConfig('probe')).toEqual({ url: 'https://server.example.com' })
    expect(await there.store.storageEntries('probe')).toEqual([])
    expect(await here.manager.getConfig('probe')).toEqual({})
    await server.service.uninstall('probe')
    await there.manager.list()
    await expect(there.manager.setSecret('probe', 'token', SERVER_SECRET)).rejects.toThrow('Probe is not installed on server')
    expect((await there.record())?.setup).toBeUndefined()
  }, 60_000)

  it('reports a failed sign-in until the plugin says it recovered', async () => {
    const source = `var AgentKeeperPluginModule = { default: { activate(ctx) {
      const check = async () => ctx.events.emit(await ctx.secrets.get('token') ? 'plugin.healthy' : 'plugin.unhealthy', { pluginId: 'probe', reason: 'auth' })
      ctx.events.on('settings.changed', check)
      return check()
    } } }`
    const server = await machine('server')
    const app = await desktop({ machine: server, local: false, label: 'server' })
    await app.install(pack({ placement: 'runtime', settings, source }))
    await vi.waitFor(async () => expect((await app.record())?.setup?.signInFailed).toBe(true))
    await app.manager.setSecret('probe', 'token', SERVER_SECRET)
    await vi.waitFor(async () => expect((await app.record())?.setup?.signInFailed).toBe(false))
  }, 60_000)
})

describe('runtime updates', () => {
  async function send(target: Machine, file: string): Promise<string> {
    const bytes = new Uint8Array(fs.readFileSync(file))
    const id = await target.service.beginUpload(bytes.length, await sha256File(file))
    await target.service.uploadChunk(id, 0, bytes)
    return id
  }
  const all: PluginPermission[] = ['commands', 'projects', 'secrets', 'ui', 'workItems']
  const approved = { permissions: all, networkHosts: [], environmentVariables: [] }

  it('goes back to the running version when the new one fails to start', async () => {
    const server = await machine('server')
    await server.service.install(await send(server, pack({ placement: 'runtime' })), { approved })
    const broken = pack({ placement: 'runtime', version: '2.0.0', source: 'var AgentKeeperPluginModule = { default: { activate() { throw new Error("no") } } }' })
    await expect(server.service.update(await send(server, broken), { id: 'probe', version: '2.0.0' })).rejects.toThrow('no')
    expect(await server.service.invoke('probe', 'probe.where', {})).toMatchObject({ handled: true, result: { version: '1.0.0' } })
    expect(fs.readdirSync(path.join(server.data, 'plugins', 'installed'))).toEqual(['probe@1.0.0'])
    await expect(server.service.update(await send(server, pack({ placement: 'runtime' })), { id: 'probe', version: '1.0.0' })).rejects.toThrow('must be newer')
  }, 60_000)

  it('narrows the grant when an update asks for less, and waits for approval when it asks for more', async () => {
    const server = await machine('server')
    await server.service.install(await send(server, pack({ placement: 'runtime' })), { approved })
    const quiet = 'var AgentKeeperPluginModule = { default: { activate() {} } }'
    await server.service.update(await send(server, pack({ placement: 'runtime', version: '1.1.0', permissions: ['commands'], source: quiet })), { id: 'probe', version: '1.1.0' })
    expect((await server.service.list('en')).plugins[0]).toMatchObject({ status: 'active', grantedAuthority: { permissions: ['commands'] } })
    const result = await server.service.update(await send(server, pack({ placement: 'runtime', version: '1.2.0', permissions: ['commands', 'nativeProcess'], source: quiet })), { id: 'probe', version: '1.2.0' })
    expect(result).toMatchObject({ actionRequired: true, addedAuthority: { permissions: ['nativeProcess'] } })
    expect((await server.service.list('en')).plugins[0]).toMatchObject({ status: 'inactive', enabled: false, actionRequired: true })
  }, 60_000)
})

describe('package transfer', () => {
  it('uses nothing until the size and digest match', async () => {
    const server = await machine('server')
    const file = pack({ placement: 'runtime' })
    const bytes = new Uint8Array(fs.readFileSync(file))
    const sha256 = await sha256File(file)
    const approved = { permissions: [], networkHosts: [], environmentVariables: [] }

    const short = await server.service.beginUpload(bytes.length, sha256)
    await server.service.uploadChunk(short, 0, bytes.subarray(0, 10))
    await expect(server.service.install(short, { approved })).rejects.toThrow('SHA-256 mismatch')

    const altered = await server.service.beginUpload(bytes.length, sha256)
    await server.service.uploadChunk(altered, 0, bytes.map((byte, index) => index === 40 ? byte ^ 1 : byte))
    await expect(server.service.install(altered, { approved })).rejects.toThrow('SHA-256 mismatch')

    const unordered = await server.service.beginUpload(bytes.length, sha256)
    await expect(server.service.uploadChunk(unordered, 5, bytes.subarray(5))).rejects.toThrow('out of order')
    await expect(server.service.install(unordered, { approved })).rejects.toThrow('expired')

    const oversized = await server.service.beginUpload(10, sha256)
    await expect(server.service.uploadChunk(oversized, 0, bytes)).rejects.toThrow('out of order')
    await expect(server.service.beginUpload(201 * 1024 * 1024, sha256)).rejects.toThrow('200 MiB')
    expect(await server.store.registryList()).toEqual([])
  }, 60_000)

  it('refuses desktop plugins and installs a package that asks for more than was approved disabled', async () => {
    const server = await machine('server')
    const send = async (file: string) => {
      const bytes = new Uint8Array(fs.readFileSync(file))
      const id = await server.service.beginUpload(bytes.length, await sha256File(file))
      await server.service.uploadChunk(id, 0, bytes)
      return id
    }
    const approved = { permissions: [], networkHosts: [], environmentVariables: [] }
    await expect(server.service.install(await send(pack()), { approved })).rejects.toThrow('does not run in the runtime')
    expect(await server.service.install(await send(pack({ placement: 'runtime' })), { approved })).toMatchObject({ actionRequired: true })
    expect((await server.service.list('en')).plugins[0]).toMatchObject({ enabled: false, actionRequired: true, status: 'inactive' })
    await expect(server.service.enable('probe')).rejects.toThrow('Review and approve')
    expect(await server.service.invoke('probe', 'probe.where', {})).toEqual({ handled: false })
  }, 60_000)
})

