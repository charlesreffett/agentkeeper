import { allowPermission } from './renderer-security-policy'
import { systemPreferences, app, BrowserWindow, shell, Menu, dialog } from 'electron'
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
import { warmAvailableModels } from './models'
import { warmCapabilities } from './capabilities'
import { initHarnessDefault, harnessRegistry } from './harness'
import { syncMobileServer, teardownMobileServer } from './mobile-server'
import { settingsStore } from './settings'
import { pruneExpiredIfEnabled } from './session-registry'
import { activatePlugins, pruneLegacyBundledPlugins, WorkItemRegistryImpl } from './plugins'
import { unloadDevPlugin, clearDevPluginRegistry } from './plugin-manager.js'
import { setWebContentsOnActiveHosts } from './plugin-loader.js'
import { restoreUsageHolds, setWorkItemRegistry } from './agent'
import { initPricing } from './pricing'
import { init as initCostLedger, flush as flushCostLedger } from './cost-ledger'
import { initDb } from './db/index'
import { describeDatabaseStartupFailure } from './db/startup-errors'
import { startUsageScanner, stopUsageScanner } from './usage/scanner'
import { runLegacyImport } from './db/legacy-import'
import { pruneOrphanedDrafts } from './drafts'
import { stopAllWatchers, removeSubscriber } from './watcher.js'
import { checkForAppUpdate, initializeAppUpdater } from './app-updater'
import { initializeHarnessUpdates } from './harness-updates'
import { isTrustedRendererNavigation, normalizeExternalUrl } from './navigation-policy'
import { RENDERER_SECURITY_WEB_PREFERENCES } from './renderer-security-policy'
import { uiZoomFactor } from '../shared/theme'
import { stepUiFontSize } from './ui-scale'
import { initialWindowAppearance } from './window-appearance'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const devUserDataPath = process.env['AGENTKEEPER_USER_DATA_DIR']
if (!app.isPackaged && devUserDataPath) {
  app.setPath('userData', path.resolve(devUserDataPath))
  console.info(`[startup] Using development data directory: ${app.getPath('userData')}`)
}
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
    'A JavaScript error occurred in the main process',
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
const externalPromptWindows = new Set<number>()
const externalPromptCooldowns = new Map<number, number>()
const EXTERNAL_PROMPT_COOLDOWN_MS = 10_000

async function confirmOpenExternal(win: BrowserWindow, requestedUrl: string): Promise<void> {
  const target = normalizeExternalUrl(requestedUrl)
  const now = Date.now()
  if (!target || win.isDestroyed() || externalPromptWindows.has(win.id)
    || now < (externalPromptCooldowns.get(win.id) ?? 0)) return

  externalPromptWindows.add(win.id)
  externalPromptCooldowns.set(win.id, now + EXTERNAL_PROMPT_COOLDOWN_MS)
  try {
    const parsed = new URL(target)
    const result = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Cancel', 'Open in browser'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Open external link?',
      message: `Open ${parsed.hostname} in your browser?`,
      detail: target,
    })
    if (result.response === 1) await shell.openExternal(target)
  } catch (error) {
    console.warn('[navigation] failed to open external URL:', error)
  } finally {
    externalPromptWindows.delete(win.id)
  }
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
      try { cmd = JSON.parse(line) } catch { socket.write(JSON.stringify({ ok: false, error: 'invalid JSON' }) + '\n'); return }
      if (cmd.cmd === 'loadDev' && cmd.dirPath) {
        socket.write(JSON.stringify({ ok: false, error: 'Unpacked plugins must be loaded and reviewed in AgentKeeper Settings' }) + '\n')
      } else if (cmd.cmd === 'unloadDev' && cmd.pluginId) {
        unloadDevPlugin(cmd.pluginId)
          .then(() => socket.write(JSON.stringify({ ok: true }) + '\n'))
          .catch((err: Error) => socket.write(JSON.stringify({ ok: false, error: err.message }) + '\n'))
      } else {
        socket.write(JSON.stringify({ ok: false, error: `unknown command: ${cmd.cmd}` }) + '\n')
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

// Replaces the stock viewMenu so zoom shortcuts drive the uiFontSize setting
// instead of an untracked Chromium zoom level.
function viewMenu(): Electron.MenuItemConstructorOptions {
  return {
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => stepUiFontSize('reset') },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => stepUiFontSize(1) },
      // Shift+= on most layouts; hidden so the menu shows one Zoom In entry.
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => stepUiFontSize(1) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => stepUiFontSize(-1) },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  }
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
    },
  })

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
    win.webContents.setZoomFactor(uiZoomFactor(settingsStore.get().uiFontSize))
    if (!win.isVisible()) win.show()
  })
  win.webContents.on('zoom-changed', (_event, direction) => {
    stepUiFontSize(direction === 'in' ? 1 : -1)
  })
  win.webContents.on('did-fail-load', (_event, code, description) => {
    dialog.showErrorBox('AgentKeeper could not load', `${description} (${code})`)
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    void confirmOpenExternal(win, url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (isTrustedRendererNavigation(url, rendererEntryUrl)) return
    event.preventDefault()
    void confirmOpenExternal(win, url)
  })

  win.webContents.on('will-redirect', (event, url) => {
    if (isTrustedRendererNavigation(url, rendererEntryUrl)) return
    event.preventDefault()
    void confirmOpenExternal(win, url)
  })

  // Plugin views live in sandboxed srcdoc frames. A frame can normally
  // navigate itself even without allow-top-navigation, which would bypass its
  // document CSP and could become a network beacon. Keep every child frame on
  // its host-provided srcdoc/about:blank document.
  win.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame || details.url === 'about:srcdoc' || details.url === 'about:blank') return
    details.preventDefault()
  })

  win.webContents.on('will-attach-webview', (event) => event.preventDefault())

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

app.on('before-quit', () => {
  pruneExpiredIfEnabled()
  stopAllWatchers()
  flushCostLedger()
  stopUsageScanner()
  clearDevPluginRegistry()
  for (const adapter of harnessRegistry.list()) void adapter.dispose?.()
  void teardownMobileServer()
  cliServer?.close()
  cliServer = null
})

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  const stopVoice = {
    id: 'voice-stop',
    label: '● Voice active',
    visible: false,
    submenu: [{
      label: 'Stop Voice Conversation',
      click: () => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('voice:stop')),
    }],
  }
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {
        label: 'AgentKeeper',
        submenu: [
          { role: 'about' },
          {
            label: 'Check for Updates…',
            click: () => void checkForAppUpdate(),
          },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      viewMenu(),
      stopVoice,
      { role: 'windowMenu' },
    ]))
  } else {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'fileMenu' },
      { role: 'editMenu' },
      viewMenu(),
      stopVoice,
      { role: 'windowMenu' },
    ]))
    app.setAboutPanelOptions({
      applicationName: 'AgentKeeper',
      applicationVersion: app.getVersion(),
      version: '',
      credits: '',
      copyright: 'Copyright © 2024',
    })
  }
  const userData = app.getPath('userData')
  await initDb(userData, app.getVersion())
  // Legacy sessions are imported without their ambiguous provider references.
  runLegacyImport(userData)
  pruneOrphanedDrafts()
  initPricing()
  initCostLedger(userData)
  pruneLegacyBundledPlugins()
  const registry = new WorkItemRegistryImpl()
  setWorkItemRegistry(registry)
  initHarnessDefault(settingsStore.get().harnessId)
  warmAvailableModels()
  warmCapabilities()
  syncMobileServer(settingsStore.get())
  startUsageScanner()
  const win = createWindow()
  const replaceMainRenderer = registerIpcHandlers(registry, win.webContents)
  restoreUsageHolds()
  wirePluginEventRelay(win)
  await activatePlugins(registry, win.webContents)
  initializeAppUpdater()
  initializeHarnessUpdates()
  setWebContentsOnActiveHosts(win.webContents)
  // win and its webContents are already destroyed when this fires; reading
  // their ids then throws, so capture them up front.
  const winId = win.id
  const webContentsId = win.webContents.id
  win.webContents.on('destroyed', () => {
    externalPromptWindows.delete(winId)
    externalPromptCooldowns.delete(winId)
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
      replaceMainRenderer(reopened.webContents)
    }
  })
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  console.error('[startup] Failed to initialize AgentKeeper:', error)
  const databaseFailure = describeDatabaseStartupFailure(error, app.getPath('userData'))
  if (databaseFailure) dialog.showErrorBox(databaseFailure.title, databaseFailure.detail)
  else {
    dialog.showErrorBox(
      'AgentKeeper could not start',
      `The application failed during startup.\n\n${message}`,
    )
  }
  app.quit()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
