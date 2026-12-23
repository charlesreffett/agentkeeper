import './electron-runtime-environment'
import './log-capture'
import { allowPermission } from './renderer-security-policy'
import { systemPreferences, app, BrowserWindow, dialog } from 'electron'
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
import { registerIpcHandlers, wirePluginEventRelay } from './ipc'
import { startRemoteAccess, stopRemoteAccess } from './remote'
import { settingsStore } from './settings'
import { activatePlugins, WorkItemRegistryImpl, type WorkItemRegistryFull } from './plugins'
import { unloadDevPlugin } from './plugin-manager.js'
import { deactivateAll, setWebContentsOnActiveHosts } from './plugin-loader.js'
import { stopAllWatchers, removeSubscriber } from './watcher.js'
import { initializeAppUpdater } from './app-updater'
import { blockBrowserHost, isTrustedRendererNavigation } from './navigation-policy'
import { browserHost } from './browser'
import { forgetLinkWindow, openLink } from './links'
import { IPC_CHANNELS } from '../shared/ipc-contract'
import { RENDERER_SECURITY_WEB_PREFERENCES } from './renderer-security-policy'
import { onAppZoom, setAppZoom, stepUiFontSize } from './ui-scale'
import { initLocale, onLocaleChanged, t } from './i18n'
import { buildAppMenu } from './app-menu'
import { initialWindowAppearance } from './window-appearance'
import { forwardRuntimeEvent } from './runtime-event-forwarding'
import { runBrowserTool } from './browser-tools'
import { closeSessionTabs } from './browser'
import { appWebContents } from './app-web-contents'
import { RuntimeStartupError, RuntimeSupervisor } from './runtime-process'
import { dispatchRuntimeEvent, setRuntimeTransport } from './runtime-link'
import type { RuntimeEvent } from './runtime/events'
import type { BrowserToolRequest } from '../shared/browser-tools'
import { CLIENT_CAPABILITIES, CLIENT_METHODS, type RuntimeStatus } from '../shared/runtime-protocol'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
initLocale()
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()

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
let runtime: RuntimeSupervisor | null = null
let mainWindow: BrowserWindow | null = null
let quitting = false

function sendRuntimeStatus(status: RuntimeStatus): void {
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.runtimeStatus, status)
  }
}

function createRuntime(registry: WorkItemRegistryFull): RuntimeSupervisor {
  const supervisor = new RuntimeSupervisor({
    script: path.join(__dirname, 'agentkeeperd.js'),
    electronBinary: process.execPath,
    userData: app.getPath('userData'),
    temp: app.getPath('temp'),
    version: app.getVersion(),
    packaged: app.isPackaged,
    capabilities: [CLIENT_CAPABILITIES.browser, CLIENT_CAPABILITIES.workItems],
    topics: ['*'],
    onEvent: (event) => {
      forwardRuntimeEvent(event as unknown as RuntimeEvent)
      dispatchRuntimeEvent(event)
    },
    onSnapshot: (_snapshot, _seq, initial) => {
      if (initial) return
      // Events were lost while disconnected. The renderer rebuilds every view
      // from fresh queries after a reload, which is the snapshot it needs.
      const wc = mainWindow?.webContents
      if (wc && !wc.isDestroyed()) {
        wc.once('did-finish-load', () => sendRuntimeStatus({ state: 'resynced' }))
        wc.reload()
      }
    },
    onStatus: (status) => {
      if (status.state !== 'connected') console.warn(`[runtime] ${status.state}${status.error ? `: ${status.error}` : ''}`)
      sendRuntimeStatus(status)
    },
  })
  supervisor.client.handle(CLIENT_METHODS.browserTool, (params) => runBrowserTool((params as [BrowserToolRequest])[0]))
  supervisor.client.onNotification(CLIENT_METHODS.closeSessionTabs, (params) => {
    const [sessionLocalId, owner] = params as [string, 'user' | 'agent' | undefined]
    closeSessionTabs(sessionLocalId, owner)
  })
  supervisor.client.handle(CLIENT_METHODS.workItems, (params) => {
    const [op, ...args] = params as [keyof WorkItemRegistryFull, ...unknown[]]
    if (op === 'register' || op === 'unregister') throw new Error(`Unsupported work-item operation: ${op}`) // i18n-ignore: programming error
    return (registry[op] as (...values: unknown[]) => unknown)(...args)
  })
  setRuntimeTransport({ call: (method, params) => supervisor.client.call(method, params) })
  return supervisor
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
        unloadDevPlugin(cmd.pluginId)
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
    setAppZoom(win.webContents, settingsStore.get().uiFontSize)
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
    await stopRemoteAccess().catch((error: unknown) => console.error('[quit] remote access:', error))
    await deactivateAll().catch((error: unknown) => console.error('[quit] plugins:', error))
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
  const registry = new WorkItemRegistryImpl()
  runtime = createRuntime(registry)
  await runtime.start()
  void startRemoteAccess().catch((error: unknown) => console.error('[remote] startup failed:', error))
  const win = createWindow()
  mainWindow = win
  const replaceMainRenderer = registerIpcHandlers(registry, win.webContents)
  await activatePlugins(registry, win.webContents)
  wirePluginEventRelay(win)
  initializeAppUpdater()
  setWebContentsOnActiveHosts(win.webContents)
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
      wirePluginEventRelay(reopened)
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
