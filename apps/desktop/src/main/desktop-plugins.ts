import path from 'node:path'
import { IPC_CHANNELS, type PluginSettingsOffer, type RecentProject, type RemoteSource } from '../shared/ipc-contract'
import { RELAYED_PLUGIN_EVENTS, relayedPluginPayload, type PluginUiMessage } from '../shared/plugin-messages'
import { appWebContents } from './app-web-contents'
import { clientSettings } from './client-settings'
import { getI18nState, onLocaleChanged } from './i18n'
import { PluginEngine } from './plugin-engine'
import { filePluginStore } from './plugin-file-store'
import { PluginLibrary } from './plugin-library'
import { PluginManager } from './plugin-manager'
import { SandboxedPluginProcess } from './plugin-sandbox'
import { copySettings, offerSettings } from './plugin-settings-copy'
import type { PluginStore } from './plugin-store-types'
import { createPluginEventBus, WorkItemRegistryImpl } from './plugins'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '../shared/runtime-identity'
import { callRuntime, onRuntimeEvent, runtimeModule } from './runtime-link'
import { connectedRuntimes, runtimeLabel, runtimeState } from './runtime-router'
import type * as ClientFacade from './runtime/client-facade'
import { runtimeInfo, runtimePaths } from './runtime/environment'
import type * as PluginService from './runtime/plugin-service'
import { createPluginSecrets } from './secrets'

const events = createPluginEventBus()
const folder = (...parts: string[]) => path.join(runtimePaths().userData, 'plugins', ...parts)

/** Work items from the plugins this desktop runs; the runtime asks for these. */
export const clientWorkItems = new WorkItemRegistryImpl()

function send(channel: string, ...args: unknown[]): void {
  for (const contents of appWebContents()) if (!contents.isDestroyed()) contents.send(channel, ...args)
}

/** `null` stands for the desktop's own backends, which no runtime runs. */
const sendUi = (message: PluginUiMessage, runtimeId: RuntimeId | null) => send('plugin:ui-contribution', message, runtimeId)
const store = filePluginStore(folder('client-data'))
const packagesDir = () => folder('client')

const engine = new PluginEngine({
  side: 'client',
  store,
  packagesDir,
  createSandbox: (pluginId, source, startupId) => new SandboxedPluginProcess(pluginId, source, startupId),
  workItems: clientWorkItems,
  events,
  secrets: createPluginSecrets,
  // A plugin that runs in the desktop works with this computer's projects.
  async projects() {
    const registered = await callRuntime(LOCAL_RUNTIME_ID, IPC_CHANNELS.projectsList) as RecentProject[]
    return Promise.all(registered.map(async (project) => {
      const detected = await callRuntime(LOCAL_RUNTIME_ID, IPC_CHANNELS.remotesDetect, [project.path]) as RemoteSource[]
      const remotes = detected.length > 0
        ? detected.map((remote) => ({ name: remote.remote, url: remote.url, provider: remote.type, repository: remote.repo }))
        : project.remotes
      return { path: project.path, name: project.name, remotes }
    }))
  },
  sendUi: (message) => sendUi(message, null),
  locale() {
    const state = getI18nState()
    return { language: state.locale, format: state.formatLocale }
  },
  app: runtimeInfo,
})

const library = new PluginLibrary(() => folder('library'))
const managers = new Map<RuntimeId, PluginManager>()

/** The plugins of one machine: what its runtime runs, next to what this desktop runs. */
export function pluginsOn(runtimeId: RuntimeId): PluginManager {
  const existing = managers.get(runtimeId)
  if (existing) return existing
  const manager = new PluginManager({
    engine,
    store,
    packagesDir,
    library,
    workItems: clientWorkItems,
    runtime: runtimeModule<typeof PluginService>('plugins', runtimeId),
    runtimeStore: runtimeModule<PluginStore>('pluginStore', runtimeId),
    localRuntimePackagesDir: () => folder('installed'),
    connection: () => ({ local: runtimeId === LOCAL_RUNTIME_ID, connected: runtimeState(runtimeId) === 'connected', label: runtimeLabel(runtimeId) }),
    engineReady: () => started,
    language: () => getI18nState().locale,
    appVersion: () => runtimeInfo().version,
    developerMode: () => clientSettings.get().pluginDeveloperMode,
    sendUi: (message) => sendUi(message, runtimeId),
  })
  managers.set(runtimeId, manager)
  return manager
}

let started: Promise<void> = Promise.resolve()

export function startPlugins(): Promise<void> {
  return started = pluginsOn(LOCAL_RUNTIME_ID).start()
}

export function stopPlugins(): Promise<void> {
  return engine.stop()
}

export function forgetPluginsOn(runtimeId: RuntimeId): void {
  void managers.get(runtimeId)?.runtimeChanged()
  managers.delete(runtimeId)
}

export function offerPluginSettings(runtimeId: RuntimeId, pluginId: string): Promise<PluginSettingsOffer> {
  return offerSettings(pluginsOn(LOCAL_RUNTIME_ID), pluginsOn(runtimeId), pluginId)
}

export function copyPluginSettings(runtimeId: RuntimeId, pluginId: string, keys: string[]): Promise<void> {
  return copySettings(pluginsOn(LOCAL_RUNTIME_ID), pluginsOn(runtimeId), pluginId, keys)
}

/** A review belongs to the machine it was started for. */
export function pluginInstallTarget(token: string): { runtimeId: RuntimeId; manager: PluginManager } | null {
  for (const [runtimeId, manager] of managers) if (manager.pendingInstall(token)) return { runtimeId, manager }
  return null
}

export async function stopAllDevPlugins(): Promise<void> {
  // Unpacked plugins load only on this computer.
  await pluginsOn(LOCAL_RUNTIME_ID).stopAllDev()
}

export async function replayPluginUi(): Promise<void> {
  engine.replayUi()
  await Promise.all(connectedRuntimes().map((runtimeId) => pluginsOn(runtimeId).replayRuntimeUi()
    .catch((error: unknown) => console.warn(`[plugins] replay from ${runtimeId} failed:`, error))))
}

/** Every runtime matches the event against its own repositories and sessions. */
function tellRuntimes(event: 'pullRequest.merged' | 'workItem.statusChanged', payload: unknown): void {
  for (const runtimeId of connectedRuntimes()) {
    void runtimeModule<typeof ClientFacade>('clientFacade', runtimeId).pluginEvent(event, payload).catch(console.error)
  }
}

for (const event of RELAYED_PLUGIN_EVENTS) events.on(event, (payload) => send(IPC_CHANNELS.pluginEvent, event, relayedPluginPayload(event, payload), null))
// Task cleanup runs in the runtime, which owns worktrees and sessions.
events.on('pullRequest.merged', (event) => tellRuntimes('pullRequest.merged', event))
events.on('workItem.statusChanged', (event) => tellRuntimes('workItem.statusChanged', event))
onLocaleChanged(() => engine.localeChanged())
onRuntimeEvent((event, runtimeId) => {
  if (event.topic === 'plugin.ui') pluginsOn(runtimeId).noteRuntimeUi(event.payload)
  else if (event.topic === 'plugin.event') pluginsOn(runtimeId).runtimePluginEvent(event.payload.event)
})
