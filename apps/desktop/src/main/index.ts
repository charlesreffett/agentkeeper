import './electron-runtime-environment'
import './log-capture'
import { allowPermission } from './renderer-security-policy'
import { systemPreferences, app, powerMonitor, BrowserWindow, dialog, ipcMain } from 'electron'
// DEV ONLY: enable CDP for agent-browser testing. NODE_ENV is commonly unset in
// packaged apps, so use Electron's packaged-state flag as the source of truth.
// The port remains overridable so concurrent development instances can run.
if (!app.isPackaged) {
  app.commandLine.appendSwitch(
    'remote-debugging-port',
    process.env['AGENTKEEPER_DEBUG_PORT'] ?? '9223',
  )
}
app.name = 'AgentKeeper'
import path from 'node:path'
import * as net from 'node:net'
import * as fsp from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerIpcHandlers } from './ipc'
import { clientSettings } from './client-settings'
import type { WorkItemRegistryFull } from './plugins'
import { clientWorkItems, plugins, setPluginRuntimeConnection } from './desktop-plugins'
import { stopAllWatchers, removeSubscriber } from './watcher.js'
import { initializeAppUpdater } from './app-updater'
import { blockBrowserHost, isTrustedRendererNavigation } from './navigation-policy'
import { browserHost } from './browser'
import { forgetLinkWindow, openLink } from './links'
import { IPC_CHANNELS } from '../shared/ipc-contract'
import { RENDERER_SECURITY_WEB_PREFERENCES } from './renderer-security-policy'
import { onAppZoom, setAppZoom, stepUiFontSize } from './ui-scale'
import { getI18nState, initLocale, onLocaleChanged, t } from './i18n'
import { buildAppMenu } from './app-menu'
import { initialWindowAppearance } from './window-appearance'
import { forwardRuntimeEvent } from './runtime-event-forwarding'
import { runBrowserTool } from './browser-tools'
import { closeSessionTabs } from './browser'
import { handleVoiceRequest } from './voice/companion-port'
import { handleWindowTool } from './window-tools'
import { appWebContents } from './app-web-contents'
import { RuntimeStartupError, RuntimeSupervisor } from './runtime-process'
import { SshRuntime } from './runtime-ssh'
import { callSupported, outdatedRuntime } from './runtime-compatibility'
import { describeInstanceOwner } from './instance-owner'
import { currentRuntimePorts, RuntimePorts, runtimePortsId, setCurrentRuntimePorts } from './runtime-ports'
import { runtimeModule } from './runtime-link'
import type * as ClientFacade from './runtime/client-facade'
import { migrateClientSettings } from './client-settings'
import { resetRuntimeRevision } from './desktop-settings'
import { createEnvironment, prepareEnvironmentConnection } from './environments/connect'
import { normalizeRuntimeConnection } from './settings-normalize'
import type { LoggedEvent } from '@agentkeeper/runtime'
import { dispatchRuntimeEvent, setRuntimeTransport } from './runtime-link'
import type { RuntimeEvent } from './runtime/events'
import type { BrowserToolRequest } from '../shared/browser-tools'
import { CLIENT_CAPABILITIES, CLIENT_METHODS, type RuntimeSnapshot, type RuntimeStatus } from '../shared/runtime-protocol'
import type { CreateEnvironmentInput } from '../shared/environments'
import type { RuntimeConnectionInfo, RuntimeConnectionSetting } from '../shared/ipc-contract'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// Before anything reads client settings: the first start after the settings split.
if (migrateClientSettings()) console.log('[settings] moved client settings to client-settings.json')
initLocale()
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  console.error(describeInstanceOwner(app.getPath('userData')))
  app.quit()
}

// Interrupting a session tears down the claude subprocess mid-flight; the Agent
// SDK and node's child_process abort plumbing can surface a stray "operation
// aborted" AbortError that no local try/catch is positioned to catch. It is
// benign — swallow it. Registering any uncaughtException handler suppresses
// Electron's built-in crash dialog, so this one has to reproduce that dialog
// for every error that isn't a benign abort.
function isBenignAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}
process.on('uncaughtException', (err) => {
  if (isBenignAbort(err)) {
    console.warn('[main] ignored benign AbortError:', err.message)
    return
  }
  console.error('[main] uncaughtException:', err)
  dialog.showErrorBox(
    t('native.dialog.mainProcessError.title'),
    err?.stack ?? String(err),
  )
  app.exit(1)
})
process.on('unhandledRejection', (reason) => {
  if (isBenignAbort(reason)) {
    console.warn('[main] ignored benign AbortError rejection:', (reason as Error).message)
    return
  }
  throw reason
})

let cliServer: net.Server | null = null
let runtime: RuntimeHost | null = null
let mainWindow: BrowserWindow | null = null
let quitting = false

type RuntimeHost = RuntimeSupervisor | SshRuntime
let runtimeState: RuntimeConnectionInfo['state'] = 'connecting'
let runtimeError: string | undefined
let runtimeFailure: RuntimeStatus['failure']

function sendRuntimeStatus(status: RuntimeStatus): void {
  runtimeState = status.state
  runtimeError = status.error
  runtimeFailure = status.failure
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.runtimeStatus, status)
  }
}

function clientCapabilities(): string[] {
  return [
    CLIENT_CAPABILITIES.browser,
    CLIENT_CAPABILITIES.workItems,
    ...(clientSettings.get().browser.agentTools ? [CLIENT_CAPABILITIES.browserAgentTools] : []),
    // Another computer's runtime gets neither this screen nor this computer's speech keys.
    ...(clientSettings.get().runtimeConnection.kind === 'local' ? [CLIENT_CAPABILITIES.windowTools, CLIENT_CAPABILITIES.voice] : []),
  ]
}

function runtimeInfo(): RuntimeConnectionInfo {
  const connection = clientSettings.get().runtimeConnection
  const instance = runtime?.client.server?.instance
  const hello = runtime?.client.server
  let label = t('shell.runtime.local')
  if (connection.kind === 'ssh') {
    label = instance
      ? `${instance.owner}@${instance.host}${instance.profile !== 'default' ? ` (${instance.profile})` : ''}`
      : `${connection.target}${connection.profile ? ` (${connection.profile})` : ''}`
  }
  const outdated = runtime ? outdatedRuntime(runtime.client, app.getVersion()) : undefined
  const error = runtimeError ?? (runtime instanceof SshRuntime ? runtime.error ?? undefined : undefined)
  return {
    connection,
    label,
    state: runtime?.client.state === 'connected' ? 'connected' : runtime?.client.state === 'failed' ? 'failed' : runtimeState,
    ...(error && runtime?.client.state !== 'connected' ? { error } : {}),
    ...(runtimeFailure && runtime?.client.state === 'failed' ? { failure: runtimeFailure } : {}),
    ...(outdated ? { outdated } : {}),
    ...(instance && hello ? { runtime: { owner: instance.owner, host: instance.host, profile: instance.profile, dataDir: instance.dataDir, version: hello.version, pid: hello.pid, protocol: hello.protocol } } : {}),
  }
}

function createRuntime(connection: RuntimeConnectionSetting): RuntimeHost {
  const callbacks = {
    capabilities: clientCapabilities(),
    topics: ['*'],
    onEvent: (event: LoggedEvent) => {
      forwardRuntimeEvent(event as unknown as RuntimeEvent)
      dispatchRuntimeEvent(event)
    },
    onSnapshot: (_snapshot: RuntimeSnapshot, _seq: number, initial: boolean) => {
      if (initial) return
      // Events were lost while disconnected. The renderer rebuilds every view
      // from fresh queries after a reload, which is the snapshot it needs.
      const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null
      if (wc && !wc.isDestroyed()) {
        wc.once('did-finish-load', () => sendRuntimeStatus({ state: 'resynced' }))
        wc.reload()
      }
    },
    onStatus: (status: RuntimeStatus) => {
      if (status.state !== 'connected') console.warn(`[runtime] ${status.state}${status.error ? `: ${status.error}` : ''}`)
      if (status.state === 'connected') runtimeReady()
      sendRuntimeStatus(status)
    },
  }
  const host: RuntimeHost = connection.kind === 'ssh'
    ? new SshRuntime({ connection, ...callbacks })
    : new RuntimeSupervisor({
      script: path.join(__dirname, 'agentkeeperd.js'),
      electronBinary: process.execPath,
      userData: app.getPath('userData'),
      temp: app.getPath('temp'),
      version: app.getVersion(),
      packaged: app.isPackaged,
      ...callbacks,
    })
  // `localhost` in a remote session is that machine, not this one.
  const ports = connection.kind === 'ssh'
    ? new RuntimePorts({ id: runtimePortsId(connection), label: () => runtimeInfo().label, connection: host.client })
    : null
  setCurrentRuntimePorts(ports)
  host.client.handle(CLIENT_METHODS.browserTool, (params, _peer, signal) => runBrowserTool((params as [BrowserToolRequest])[0], signal, ports))
  host.client.onNotification(CLIENT_METHODS.closeSessionTabs, (params) => {
    const [sessionLocalId, owner] = params as [string, 'user' | 'agent' | undefined]
    closeSessionTabs(sessionLocalId, owner)
  })
  host.client.handle(CLIENT_METHODS.workItems, (params) => {
    const [op, ...args] = params as [keyof WorkItemRegistryFull, ...unknown[]]
    if (op === 'register' || op === 'unregister') throw new Error(`Unsupported work-item operation: ${op}`) // i18n-ignore: programming error
    // Only this desktop's own providers: the runtime already asked those it runs.
    return (clientWorkItems[op] as (...values: unknown[]) => unknown)(...args)
  })
  if (connection.kind === 'local') {
    host.client.handle(CLIENT_METHODS.windowTool, (params) => handleWindowTool(params))
    host.client.handle(CLIENT_METHODS.voice, (params, _peer, signal) => handleVoiceRequest(params, signal))
  }
  setRuntimeTransport({ call: (method, params) => callSupported(host.client, method, params, (version) => t('settings.runtime.outdatedFeature', { version })) })
  return host
}

// The runtime renders some strings itself; it learns the language from its client.
const clientFacade = runtimeModule<typeof ClientFacade>('clientFacade')

function announceLocale(): void {
  const { locale, formatLocale } = getI18nState()
  void clientFacade.localeChanged(locale, formatLocale).catch((error: unknown) => console.warn('[runtime] locale update failed:', error))
}

function runtimeReady(): void {
  announceLocale()
  void plugins.runtimeConnected()
}

setPluginRuntimeConnection(() => {
  const { connection, label } = runtimeInfo()
  return { local: connection.kind === 'local', connected: runtime?.client.state === 'connected', label }
})

/** Starts the configured runtime. A remote one that is down does not block the window; it keeps retrying. */
async function startRuntime(): Promise<void> {
  const connection = clientSettings.get().runtimeConnection
  runtimeState = 'connecting'
  runtimeError = undefined
  runtimeFailure = undefined
  runtime = createRuntime(connection)
  if (runtime instanceof SshRuntime) {
    const connected = await runtime.start()
    if (!connected) {
      runtimeState = runtime.client.state === 'failed' ? 'failed' : 'reconnecting'
      runtimeError = runtime.error ?? undefined
      console.warn(`[runtime] ${connection.kind === 'ssh' ? connection.target : ''} is not reachable yet: ${runtimeError ?? 'timed out'}`)
      return
    }
  } else {
    await runtime.start()
  }
  runtimeState = 'connected'
  runtimeReady()
}

let switching: Promise<RuntimeConnectionInfo> | null = null

async function switchRuntime(connection: RuntimeConnectionSetting): Promise<RuntimeConnectionInfo> {
  const previous = runtime
  clientSettings.set({ runtimeConnection: connection })
  runtime = null
  const previousPorts = currentRuntimePorts()
  if (previousPorts) {
    browserHost.closeRuntime(previousPorts)
    setCurrentRuntimePorts(null)
    previousPorts.dispose()
  }
  setRuntimeTransport(null)
  resetRuntimeRevision()
  await plugins.runtimeChanged()
  await previous?.stop().catch((error: unknown) => console.error('[runtime] stopping the previous runtime failed:', error))
  try {
    await startRuntime()
  } catch (error) {
    runtimeState = 'failed'
    runtimeError = error instanceof Error ? error.message : String(error)
  }
  // Every view belongs to the runtime it was loaded from.
  const wc = mainWindow?.webContents
  if (wc && !wc.isDestroyed()) wc.reload()
  return runtimeInfo()
}

function registerRuntimeIpc(): void {
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized runtime IPC sender') // i18n-ignore: security guard
  }
  const connectTo = (connection: RuntimeConnectionSetting) => {
    switching = (switching ?? Promise.resolve(runtimeInfo())).catch(() => runtimeInfo()).then(() => switchRuntime(connection))
    return switching
  }
  ipcMain.handle(IPC_CHANNELS.runtimeInfo, (event) => { trusted(event); return runtimeInfo() })
  ipcMain.handle(IPC_CHANNELS.runtimeSetConnection, async (event, requested: unknown) => {
    trusted(event)
    const connection = normalizeRuntimeConnection(requested)
    if ((requested as { kind?: unknown } | null)?.kind === 'ssh' && connection.kind !== 'ssh') throw new Error(t('settings.runtime.invalidTarget'))
    return connectTo(connection)
  })
  ipcMain.handle(IPC_CHANNELS.runtimeRetry, (event) => { trusted(event); runtime?.retry() })
  // Sleep freezes backoff timers and can leave a dead connection that looks open.
  powerMonitor.on('resume', () => runtime?.client.wake())
  ipcMain.handle(IPC_CHANNELS.environmentsCreate, (event, input: CreateEnvironmentInput) => { trusted(event); return createEnvironment(input) })
  ipcMain.handle(IPC_CHANNELS.environmentsConnect, async (event, id: string) => { trusted(event); return connectTo(await prepareEnvironmentConnection(id)) })
  clientSettings.onChanged((_settings, changed) => {
    if (changed.browser && runtime) void runtime.client.updateClient({ name: 'desktop', capabilities: clientCapabilities() }).catch(() => {})
  })
}

// The renderer sends its own link clicks through `links.open`. What arrives
// here has no click we can vouch for, such as a plugin calling window.open.
async function routeUnattendedLink(win: BrowserWindow, url: string): Promise<void> {
  const result = await openLink(win, url, { invert: false, inAppAvailable: true, trusted: false })
  if (result === 'in-app' && !win.isDestroyed()) win.webContents.send(IPC_CHANNELS.linksOpenInApp, url)
}

async function startCliSocket(): Promise<void> {
  const userDataPath = app.getPath('userData')
  const sockPath = path.join(userDataPath, 'agentkeeper-cli.sock')
  // Remove stale socket
  await fsp.unlink(sockPath).catch(() => {})

  const server = net.createServer((socket) => {
    let buf = ''
    socket.on('data', (chunk) => {
      buf += chunk.toString()
      const nl = buf.indexOf('\n')
      if (nl === -1) return
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      let cmd: { cmd: string; dirPath?: string; pluginId?: string }
      try { cmd = JSON.parse(line) } catch { socket.write(JSON.stringify({ ok: false, error: 'invalid JSON' }) + '\n'); return } // i18n-ignore: dev control socket
      if (cmd.cmd === 'loadDev' && cmd.dirPath) {
        socket.write(JSON.stringify({ ok: false, error: 'Unpacked plugins must be loaded and reviewed in AgentKeeper Settings' }) + '\n') // i18n-ignore: dev control socket
      } else if (cmd.cmd === 'unloadDev' && cmd.pluginId) {
        plugins.unloadDev(cmd.pluginId)
          .then(() => socket.write(JSON.stringify({ ok: true }) + '\n'))
          .catch((err: Error) => socket.write(JSON.stringify({ ok: false, error: err.message }) + '\n'))
      } else {
        socket.write(JSON.stringify({ ok: false, error: `unknown command: ${cmd.cmd}` }) + '\n') // i18n-ignore: dev control socket
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(sockPath, () => {
      server.off('error', reject)
      server.on('error', (error) => console.error('[cli-socket] server error:', error))
      resolve()
    })
  })
  cliServer = server
}

function createWindow(): BrowserWindow {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const packagedRendererUrl = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href
  const rendererEntryUrl = devUrl ?? packagedRendererUrl
  const appearance = initialWindowAppearance()
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    // Matches the renderer's first paint so light themes don't flash a dark frame.
    backgroundColor: appearance.backgroundColor,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, ...(appearance.vibrancy ? { vibrancy: appearance.vibrancy } : {}) }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      ...RENDERER_SECURITY_WEB_PREFERENCES,
      // Browser tabs. BrowserHost refuses any <webview> it did not ask for.
      webviewTag: true,
    },
  })

  browserHost.attachWindow(win)
  onAppZoom(() => browserHost.applyZoom())
  blockBrowserHost(rendererEntryUrl)
  const debugPort = app.commandLine.getSwitchValue('remote-debugging-port')
  if (debugPort) blockBrowserHost(`http://127.0.0.1:${debugPort}/`)

  const wc = win.webContents
  wc.session.setPermissionCheckHandler(
    (sender, permission, origin, details) =>
      allowPermission(
        rendererEntryUrl,
        sender === wc && details.isMainFrame === true,
        details.requestingUrl || origin,
        permission,
        [details.mediaType ?? ''],
      ),
  )
  wc.session.setPermissionRequestHandler((sender, permission, callback, details) => {
    if (
      !allowPermission(
        rendererEntryUrl,
        sender === wc && details.isMainFrame,
        details.requestingUrl,
        permission,
        'mediaTypes' in details ? details.mediaTypes : undefined,
      )
    )
      return callback(false)
    if (permission !== 'media') return callback(true)
    if (process.platform === 'darwin')
      void systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false))
    else callback(true)
  })
  win.on('ready-to-show', () => win.show())
  win.webContents.on('did-finish-load', () => {
    setAppZoom(win.webContents, clientSettings.get().uiFontSize)
    if (!win.isVisible()) win.show()
  })
  win.webContents.on('zoom-changed', (_event, direction) => {
    stepUiFontSize(direction === 'in' ? 1 : -1)
  })
  win.webContents.on('did-fail-load', (_event, code, description) => {
    dialog.showErrorBox(t('native.dialog.loadFailed.title'), `${description} (${code})`)
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    void routeUnattendedLink(win, url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (isTrustedRendererNavigation(url, rendererEntryUrl)) return
    event.preventDefault()
    void routeUnattendedLink(win, url)
  })

  win.webContents.on('will-redirect', (event, url) => {
    if (isTrustedRendererNavigation(url, rendererEntryUrl)) return
    event.preventDefault()
    void routeUnattendedLink(win, url)
  })

  // Plugin views live in sandboxed srcdoc frames. A frame can normally
  // navigate itself even without allow-top-navigation, which would bypass its
  // document CSP and could become a network beacon. Keep every child frame on
  // its host-provided srcdoc/about:blank document.
  win.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame || details.url === 'about:srcdoc' || details.url === 'about:blank') return
    details.preventDefault()
  })

  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

// macOS: .akp files opened via Finder before the window is ready
let pendingAkpPath: string | null = null
app.on('open-file', (_event, filePath) => {
  if (!filePath.endsWith('.akp')) return
  app.whenReady().then(() => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      win.webContents.send('plugin:open-file', filePath)
    } else {
      pendingAkpPath = filePath
    }
  })
})

// Windows/Linux: .akp passed as argv in second-instance
app.on('second-instance', (_event, argv) => {
  const akp = argv.find((a) => a.endsWith('.akp'))
  const win = BrowserWindow.getAllWindows()[0]
  if (win) {
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
    if (akp) win.webContents.send('plugin:open-file', akp)
  }
})

// The runtime must finish its own shutdown (cost flush, run teardown) before
// this process exits, or it would be orphaned mid-write.
app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  event.preventDefault()
  stopAllWatchers()
  cliServer?.close()
  cliServer = null
  void (async () => {
    await plugins.stop().catch((error: unknown) => console.error('[quit] plugins:', error))
    await runtime?.stop().catch((error: unknown) => console.error('[quit] runtime:', error))
    setRuntimeTransport(null)
    app.quit()
  })()
})

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  buildAppMenu()
  onLocaleChanged(buildAppMenu)
  if (process.platform !== 'darwin') {
    app.setAboutPanelOptions({
      applicationName: 'AgentKeeper',
      applicationVersion: app.getVersion(),
      version: '',
      credits: '',
      copyright: 'Copyright © 2024', // i18n-ignore: legal notice
    })
  }
  registerRuntimeIpc()
  await startRuntime()
  const win = createWindow()
  mainWindow = win
  const replaceMainRenderer = registerIpcHandlers(() => runtimeInfo().connection.kind === 'ssh' ? runtimeInfo().label : null, win.webContents)
  void plugins.start()
  initializeAppUpdater()
  // win and its webContents are already destroyed when this fires; reading
  // their ids then throws, so capture them up front.
  const winId = win.id
  const webContentsId = win.webContents.id
  win.webContents.on('destroyed', () => {
    forgetLinkWindow(winId)
    removeSubscriber(webContentsId)
  })
  await startCliSocket()

  // Flush any .akp path queued before the window existed (macOS open-file)
  if (pendingAkpPath) {
    const queued = pendingAkpPath
    pendingAkpPath = null
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('plugin:open-file', queued)
    })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const reopened = createWindow()
      mainWindow = reopened
      replaceMainRenderer(reopened.webContents)
    }
  })
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  console.error('[startup] Failed to initialize AgentKeeper:', error)
  const fatal = error instanceof RuntimeStartupError ? error.fatal : null
  if (fatal?.title) dialog.showErrorBox(fatal.title, fatal.detail)
  else {
    dialog.showErrorBox(
      t('native.dialog.startupFailed.title'),
      t('native.dialog.startupFailed.detail', { message: fatal?.detail ?? message }),
    )
  }
  quitting = true
  void runtime?.stop().finally(() => app.exit(1))
  if (!runtime) app.exit(1)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
