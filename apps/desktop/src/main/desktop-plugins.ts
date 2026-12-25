import path from 'node:path'
import { IPC_CHANNELS, type RecentProject, type RemoteSource } from '../shared/ipc-contract'
import { RELAYED_PLUGIN_EVENTS, type PluginUiMessage } from '../shared/plugin-messages'
import { appWebContents } from './app-web-contents'
import { clientSettings } from './client-settings'
import { getI18nState, onLocaleChanged } from './i18n'
import { PluginEngine } from './plugin-engine'
import { filePluginStore } from './plugin-file-store'
import { PluginLibrary } from './plugin-library'
import { PluginManager } from './plugin-manager'
import { SandboxedPluginProcess } from './plugin-sandbox'
import type { PluginStore } from './plugin-store-types'
import { createPluginEventBus, WorkItemRegistryImpl } from './plugins'
import { callRuntime, onRuntimeEvent, runtimeModule } from './runtime-link'
import type * as ClientFacade from './runtime/client-facade'
import { runtimeInfo, runtimePaths } from './runtime/environment'
import type * as PluginService from './runtime/plugin-service'
import { createPluginSecrets } from './secrets'

const clientFacade = runtimeModule<typeof ClientFacade>('clientFacade')
const events = createPluginEventBus()
const folder = (...parts: string[]) => path.join(runtimePaths().userData, 'plugins', ...parts)

/** Work items from the plugins this desktop runs; the runtime asks for these. */
export const clientWorkItems = new WorkItemRegistryImpl()

function send(channel: string, ...args: unknown[]): void {
  for (const contents of appWebContents()) if (!contents.isDestroyed()) contents.send(channel, ...args)
}

const sendUi = (message: PluginUiMessage) => send('plugin:ui-contribution', message)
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
  // Projects are the connected runtime's, wherever the plugin runs.
  async projects() {
    const registered = await callRuntime(IPC_CHANNELS.projectsList) as RecentProject[]
    return Promise.all(registered.map(async (project) => {
      const detected = await callRuntime(IPC_CHANNELS.remotesDetect, [project.path]) as RemoteSource[]
      const remotes = detected.length > 0
        ? detected.map((remote) => ({ name: remote.remote, url: remote.url, provider: remote.type, repository: remote.repo }))
        : project.remotes
      return { path: project.path, name: project.name, remotes }
    }))
  },
  sendUi,
  locale() {
    const state = getI18nState()
    return { language: state.locale, format: state.formatLocale }
  },
  app: runtimeInfo,
})

let connection: () => { local: boolean; connected: boolean; label: string } = () => ({ local: true, connected: false, label: '' })

/** The connection belongs to index.ts, which starts and switches runtimes. */
export function setPluginRuntimeConnection(describe: typeof connection): void {
  connection = describe
}

export const plugins = new PluginManager({
  engine,
  store,
  packagesDir,
  library: new PluginLibrary(() => folder('library')),
  workItems: clientWorkItems,
  runtime: runtimeModule<typeof PluginService>('plugins'),
  runtimeStore: runtimeModule<PluginStore>('pluginStore'),
  localRuntimePackagesDir: () => folder('installed'),
  connection: () => connection(),
  language: () => getI18nState().locale,
  appVersion: () => runtimeInfo().version,
  developerMode: () => clientSettings.get().pluginDeveloperMode,
  sendUi,
})

for (const event of RELAYED_PLUGIN_EVENTS) events.on(event, (payload) => send(IPC_CHANNELS.pluginEvent, event, payload))
// Task cleanup runs in the runtime, which owns worktrees and sessions.
events.on('pullRequest.merged', (event) => { void clientFacade.pluginEvent('pullRequest.merged', event).catch(console.error) })
events.on('workItem.statusChanged', (event) => { void clientFacade.pluginEvent('workItem.statusChanged', event).catch(console.error) })
onLocaleChanged(() => engine.localeChanged())
onRuntimeEvent((event) => {
  if (event.topic === 'plugin.ui') plugins.noteRuntimeUi(event.payload)
  else if (event.topic === 'plugin.event') plugins.runtimePluginEvent(event.payload.event)
})
