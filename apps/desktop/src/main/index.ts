import './electron-runtime-environment'
import './log-capture'
import { pairDesktop, parseDesktopLink } from './runtime-network'
import { networkKey, checkKeyStore, storeNetworkKey, removeNetworkKey } from './network-key'
import { allowPermission } from './renderer-security-policy'
import { configureBackgroundMode, revealWindow } from './background-mode'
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
configureBackgroundMode()
app.name = 'AgentKeeper'
import fs from 'node:fs'
import path from 'node:path'
import * as net from 'node:net'
import * as fsp from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { requestMachineLink } from './machine-links'
import { registerIpcHandlers } from './ipc'
import { clientSettings } from './client-settings'
import type { WorkItemRegistryFull } from './plugins'
import { clientWorkItems, forgetPluginsOn, pluginsOn, startPlugins, stopPlugins } from './desktop-plugins'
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
import { attachInboxBadge } from './inbox-badge'
import { initialWindowAppearance } from './window-appearance'
import { forwardRuntimeEvent } from './runtime-event-forwarding'
import { runBrowserTool } from './browser-tools'
import { closeRuntimePorts, closeSessionTabs, openRuntimePorts } from './browser'
import { handleVoiceRequest } from './voice/companion-port'
import { handleWindowTool } from './window-tools'
import { appWebContents } from './app-web-contents'
import { RuntimeKeptError, RuntimeStartupError, RuntimeSupervisor } from './runtime-process'
import { askAboutRunningRuntime, keepRuntimeRunning, quitAndStopRuntime } from './runtime-background'
import { SshRuntime } from './runtime-ssh'
import { describeInstanceOwner } from './instance-owner'
import { runtimeModule } from './runtime-link'
import type * as ClientFacade from './runtime/client-facade'
import { migrateClientSettings } from './client-settings'
import { resetRuntimeRevision } from './desktop-settings'
import { RuntimeConnections, type HostCallbacks, type RuntimeHost } from './runtime-connections'
import { runtimeLabel, setRuntimeDirectory } from './runtime-router'
import { flushRuntimeCaches, forgetRuntimeCache } from './runtime-cache'
import { dispatchRuntimeEvent } from './runtime-link'
import { LOCAL_RUNTIME_ID, runtimeRef, type RuntimeId } from '../shared/runtime-identity'
import type { RuntimeEvent } from './runtime/events'
import type { BrowserToolRequest } from '../shared/browser-tools'
import { CLIENT_CAPABILITIES, CLIENT_METHODS } from '../shared/runtime-protocol'
import type { SavedRuntimeConnection, SshConnectionInput } from '../shared/ipc-contract'
import { connectEnvironment, createEnvironment, refreshEnvironments, reportUse, retryRuntime, setRuntimeEnabled, syncEnvironments } from './environments/connect'
import type { CreateEnvironmentInput, EnvironmentInfo } from '../shared/environments'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const runtimeScript = path.join(__dirname, 'agentkeeperd.js')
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
let mainWindow: BrowserWindow | null = null
let quitting = false

let connections: RuntimeConnections | null = null

function sendToRenderer(channel: string, payload: unknown): void {
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(channel, payload)
  }
}

function clientCapabilities(runtimeId: RuntimeId): string[] {
  return [
    CLIENT_CAPABILITIES.browser,
    CLIENT_CAPABILITIES.workItems,
    ...(clientSettings.get().browser.agentTools ? [CLIENT_CAPABILITIES.browserAgentTools] : []),
    // Another computer's runtime gets neither this screen nor this computer's speech keys.
    ...(runtimeId === LOCAL_RUNTIME_ID ? [CLIENT_CAPABILITIES.windowTools, CLIENT_CAPABILITIES.voice] : []),
  ]
}

function createHost(runtimeId: RuntimeId, connection: SavedRuntimeConnection | null, callbacks: HostCallbacks): RuntimeHost {
  const options = { capabilities: clientCapabilities(runtimeId), topics: ['*'], ...callbacks }
  const host = connection
    ? new SshRuntime({ connection, networkKey, ...options })
    : new RuntimeSupervisor({
      script: runtimeScript,
      electronBinary: process.execPath,
      userData: app.getPath('userData'),
      temp: app.getPath('temp'),
      version: app.getVersion(),
      packaged: app.isPackaged,
      ...(app.isPackaged ? {} : { builtAt: fs.statSync(runtimeScript).mtimeMs }),
      keepRunning: keepRuntimeRunning,
      keepAwake: () => clientSettings.get().keepComputerAwake,
      onConflict: askAboutRunningRuntime,
      ...options,
    })
  // `localhost` in a session on a server is that machine, not this one.
  if (host instanceof SshRuntime) openRuntimePorts({ id: runtimeId, label: () => runtimeLabel(runtimeId), connection: host.client })
  host.client.handle(CLIENT_METHODS.browserTool, (params, _peer, signal) => runBrowserTool(runtimeId, (params as [BrowserToolRequest])[0], signal))
  host.client.onNotification(CLIENT_METHODS.closeSessionTabs, (params) => {
    const [sessionLocalId, owner] = params as [string, 'user' | 'agent' | undefined]
    closeSessionTabs(runtimeRef(runtimeId, sessionLocalId), owner)
  })
  host.client.handle(CLIENT_METHODS.workItems, (params) => {
    const [op, ...args] = params as [keyof WorkItemRegistryFull, ...unknown[]]
    if (op === 'register' || op === 'unregister') throw new Error(`Unsupported work-item operation: ${op}`) // i18n-ignore: programming error
    // Only this desktop's own providers: the runtime already asked those it runs.
    return (clientWorkItems[op] as (...values: unknown[]) => unknown)(...args)
  })
  if (!connection) {
    host.client.handle(CLIENT_METHODS.windowTool, (params) => handleWindowTool(params))
    host.client.handle(CLIENT_METHODS.voice, (params, _peer, signal) => handleVoiceRequest(params, signal))
  }
  return host
}

// A runtime renders some strings itself; it learns the language from its client.
function announceLocale(runtimeId: RuntimeId): void {
  const { locale, formatLocale } = getI18nState()
  void runtimeModule<typeof ClientFacade>('clientFacade', runtimeId).localeChanged(locale, formatLocale)
    .catch((error: unknown) => console.warn(`[runtime] locale update for ${runtimeId} failed:`, error))
}

function createConnections(): RuntimeConnections {
  const created = new RuntimeConnections({
    createHost,
    saved: {
      get: () => clientSettings.get().runtimeConnections,
      set: (runtimeConnections) => { clientSettings.set({ runtimeConnections }) },
    },
    appVersion: app.getVersion(),
    localLabel: () => t('shell.runtime.local'),
    text: {
      duplicate: (label) => t('settings.runtime.duplicate', { label }),
      invalidTarget: () => t('settings.runtime.invalidTarget'),
      unsupported: (label, version) => t('settings.runtime.outdatedFeature', { label, version }),
    },
    onEvent: (event, runtimeId) => {
      forwardRuntimeEvent(event as unknown as RuntimeEvent, runtimeId)
      dispatchRuntimeEvent(event, runtimeId)
      if (event.topic === 'environments.changed') syncEnvironments(created, runtimeId, event.payload as EnvironmentInfo[])
    },
    onConnected: (runtimeId) => {
      announceLocale(runtimeId)
      void pluginsOn(runtimeId).runtimeConnected()
      void refreshEnvironments(created, runtimeId).catch((error: unknown) => console.warn(`[environments] listing those of ${runtimeId} failed:`, error))
        .finally(() => created.startEnvironments(runtimeId))
    },
    onStatus: (status) => sendToRenderer(IPC_CHANNELS.runtimeStatus, status),
    onChanged: (runtimes) => sendToRenderer(IPC_CHANNELS.runtimesChanged, runtimes),
    onClosed: closeRuntimePorts,
    onRemoved: (runtimeId) => {
      forgetRuntimeCache(runtimeId)
      forgetPluginsOn(runtimeId)
      resetRuntimeRevision(runtimeId)
    },
  })
  setRuntimeDirectory(created)
  return created
}

function registerRuntimeIpc(runtimes: RuntimeConnections): void {
  const handle = (channel: string, run: (...args: never[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
        throw new Error('Unauthorized runtime IPC sender') // i18n-ignore: security guard
      }
      return run(...args as never[])
    })
  }
  handle(IPC_CHANNELS.machineLinksRequest, requestMachineLink)
  handle(IPC_CHANNELS.runtimesList, () => runtimes.list())
  async function saveRuntime(input: SshConnectionInput, id?: RuntimeId) {
    if (!input.pairingLink) return id ? runtimes.update(id, input) : runtimes.add(input)
    const link = parseDesktopLink(input.pairingLink)
    const existing = runtimes.list().find(item => item.id === id)?.connection
    if (id && (!existing?.instanceId || existing.environment)) throw new Error(t('settings.runtime.invalidTarget'))
    checkKeyStore()
    const answer = await dialog.showMessageBox({
      type: 'warning', message: t('settings.runtime.confirmPair', { identity: link.identity }),
      detail: link.urls.join('\n'), buttons: [t('common.action.cancel'), t('settings.runtime.connect')], defaultId: 0, cancelId: 0,
    })
    if (answer.response !== 1) throw new Error(t('common.action.cancel'))
    const credential = await pairDesktop(link, existing?.instanceId)
    const match = runtimes.list().find(item => (item.connection?.instanceId ?? item.runtime?.instanceId) === credential.instanceId)
    if (match && match.id !== id) throw new Error(t('settings.runtime.duplicate', { label: match.label }))
    const targets = [...new Set([input.target, ...input.alternateTargets ?? []].filter(target => target && !target.startsWith('https://')).concat(credential.urls))]
    const next = { ...input, pairingLink: undefined, target: targets[0]!, alternateTargets: targets.slice(1) }
    storeNetworkKey(credential)
    if (!id) return runtimes.add(next, credential.instanceId)
    const updated = await runtimes.update(id, next)
    await runtimes.reconnect(id)
    return updated
  }
  handle(IPC_CHANNELS.runtimesAdd, (input: SshConnectionInput) => saveRuntime(input))
  handle(IPC_CHANNELS.runtimesUpdate, (runtimeId: RuntimeId, input: SshConnectionInput) => saveRuntime(input, runtimeId))
  handle(IPC_CHANNELS.runtimesRemove, async (runtimeId: RuntimeId) => {
    const id = runtimes.list().find(item => item.id === runtimeId)?.connection?.instanceId
    await runtimes.remove(runtimeId)
    if (id) removeNetworkKey(id)
  })
  handle(IPC_CHANNELS.runtimesSetEnabled, (runtimeId: RuntimeId, enabled: boolean) => setRuntimeEnabled(runtimes, runtimeId, enabled === true))
  handle(IPC_CHANNELS.runtimesReconnect, (runtimeId: RuntimeId) => retryRuntime(runtimes, runtimeId))
  handle(IPC_CHANNELS.runtimesQuitAndStop, () => quitAndStopRuntime())
  handle(IPC_CHANNELS.runtimesReportUse, (runtimeId: RuntimeId) => reportUse(runtimes, runtimeId))
  powerMonitor.on('resume', () => runtimes.wake())
  handle(IPC_CHANNELS.environmentsCreate, (input: CreateEnvironmentInput) => createEnvironment(input))
  handle(IPC_CHANNELS.environmentsConnect, (ref: string) => connectEnvironment(runtimes, ref))
  clientSettings.onChanged((_settings, changed) => {
    if (changed.browser) runtimes.updateCapabilities(clientCapabilities)
    if (changed.shortcuts !== undefined) sendToRenderer(IPC_CHANNELS.settingsChanged, LOCAL_RUNTIME_ID)
    if (changed.keepRuntimeRunning !== undefined || changed.shortcuts !== undefined) buildAppMenu()
    if (changed.keepRuntimeRunning !== undefined || changed.keepComputerAwake !== undefined) void runtimes.updateLifetime()
  })
  onLocaleChanged(() => {
    for (const runtimeId of runtimes.connectedIds()) announceLocale(runtimeId)
    runtimes.refresh()
  })
}

// The renderer sends its own link clicks through `links.open`. What arrives
// here has no click we can vouch for, such as a plugin calling window.open. It
// names no machine either, so its `localhost` is this computer.
async function routeUnattendedLink(win: BrowserWindow, url: string): Promise<void> {
  const result = await openLink(win, url, { invert: false, inAppAvailable: true, trusted: false, runtimeId: LOCAL_RUNTIME_ID })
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
        pluginsOn(LOCAL_RUNTIME_ID).unloadDev(cmd.pluginId)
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

/** Chromium's code for a load that another one replaced. */
const ERR_ABORTED = -3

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
  attachInboxBadge(win)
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
  win.on('ready-to-show', () => revealWindow(win))
  win.webContents.on('did-finish-load', () => {
    setAppZoom(win.webContents, clientSettings.get().uiFontSize)
    revealWindow(win)
  })
  win.webContents.on('zoom-changed', (_event, direction) => {
    stepUiFontSize(direction === 'in' ? 1 : -1)
  })
  win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    // A plugin view replaced while it loads aborts its frame, which is not a failure of the app.
    if (!isMainFrame || code === ERR_ABORTED) return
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
    revealWindow(win, { focus: true })
    if (akp) win.webContents.send('plugin:open-file', akp)
  }
})

// Unless it is kept running, the runtime must finish its own shutdown (cost
// flush, run teardown) before this process exits, or it would be orphaned mid-write.
app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  event.preventDefault()
  stopAllWatchers()
  cliServer?.close()
  cliServer = null
  void (async () => {
    await stopPlugins().catch((error: unknown) => console.error('[quit] plugins:', error))
    await connections?.stopAll()
    flushRuntimeCaches()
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
  connections = createConnections()
  const runtimes = connections
  registerRuntimeIpc(runtimes)
  await runtimes.startLocal()
  runtimes.startSaved()
  const win = createWindow()
  mainWindow = win
  const replaceMainRenderer = registerIpcHandlers(win.webContents, runtimes)
  void startPlugins()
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
  if (error instanceof RuntimeKeptError) {
    quitting = true
    void Promise.resolve(connections?.stopAll()).finally(() => app.exit(0))
    return
  }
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
  void Promise.resolve(connections?.stopAll()).finally(() => app.exit(1))
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
