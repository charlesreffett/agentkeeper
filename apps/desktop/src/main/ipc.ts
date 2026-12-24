import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import type { EventMap, PluginManifest } from '@agentkeeper/sdk'
import path from 'node:path'
import fs from 'node:fs/promises'
import {
  IPC_CHANNELS,
  type Attachment,
  type PluginSource,
  type RecentProject,
  type ResetRequest,
  type ResetResult,
  type WorkItemCreateParams,
  type WorkItemStatus,
  type IssueRemoteTokenInput,
  type RemoteClient,
  type RemoteEndpointSettings,
} from '../shared/ipc-contract'
import { RUNTIME_CHANNEL_KEYS, TRUSTED_RUNTIME_CHANNEL_KEYS } from '../shared/runtime-protocol'
import { setAppZoom } from './ui-scale'
import { applyWindowAppearance } from './window-appearance'
import type { WorkItemRegistryFull } from './plugins'
import { getPluginConfig, getPluginEventBus, setPluginConfig } from './plugins'
import {
  cancelAkpInstall,
  checkForUpdates,
  confirmAkpInstall,
  disablePlugin,
  enablePlugin,
  approvePluginPermissions,
  listPlugins,
  isPendingDevInstall,
  prepareAkpInstall,
  prepareDevPluginInstall,
  stopAllDevPlugins,
  uninstallPlugin,
  unloadDevPlugin,
  updatePlugin,
  getPluginRendererBundle,
} from './plugin-manager.js'
import { getActiveHost, setWebContentsOnActiveHosts } from './plugin-loader.js'
import { installedPluginRoot, localizeManifestFromDirectory } from './plugin-l10n.js'
import { registerVoice } from './voice'
import { registerBrowserIpc } from './browser'
import { clientSettings } from './client-settings'
import { readRuntimeSettings, writeRuntimeSettings } from './desktop-settings'
import { getI18nState, setLocale, setRegionalFormat, t } from './i18n'
import { configureEndpoint, getRemoteAccessState, issueRemoteToken, regenerateCertificate, resetRemoteAccess, revokeRemoteToken } from './remote'
import { startWatching, stopWatching } from './watcher.js'
import { checkForAppUpdate, downloadAppUpdate, getAppUpdateState, installAppUpdate } from './app-updater'
import { InternalError } from './translate'
import { runtimeModule } from './runtime-link'
import { requireRuntimeId, routeRuntimeCall } from './runtime-router'
import type { RuntimeConnections } from './runtime-connections'
import { LOCAL_RUNTIME_ID, rawOf, runtimeOf, runtimeRef, type RuntimeId } from '../shared/runtime-identity'
import type { ClientSettings, RuntimeSettings } from '../shared/settings-ownership'
import type * as RemoteTokens from './remote/tokens'

const remoteTokens = runtimeModule<typeof RemoteTokens>('remoteTokens', LOCAL_RUNTIME_ID)

async function pickProject(): Promise<RecentProject | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const result = win
    ? await dialog.showOpenDialog(win, {
        properties: ['openDirectory'],
        title: t('native.dialog.openProject.title'),
      })
    : await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: t('native.dialog.openProject.title'),
      })
  if (result.canceled || result.filePaths.length === 0) return null
  return await routeRuntimeCall('projectsAdd', [runtimeRef(LOCAL_RUNTIME_ID, result.filePaths[0]!)]) as RecentProject
}

async function withPlainError<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    console.error(`[ipc] ${label} failed:`, err)
    throw new Error(err instanceof Error ? err.message : String(err))
  }
}

export function registerIpcHandlers(registry: WorkItemRegistryFull, mainWebContents: Electron.WebContents, runtimes: Pick<RuntimeConnections, 'syncSaved'>) {
  const assertTrustedMainRenderer = (event: Electron.IpcMainInvokeEvent): void => {
    if (event.sender !== mainWebContents || event.senderFrame !== mainWebContents.mainFrame) {
      throw new InternalError('Unauthorized plugin IPC sender')
    }
  }
  registerVoice(assertTrustedMainRenderer, mainWebContents)
  registerBrowserIpc(assertTrustedMainRenderer)

  // Runtime-owned channels go to the runtime their refs name. Its errors
  // arrive as plain messages, as withPlainError produced before the split.
  const trusted = new Set<string>(TRUSTED_RUNTIME_CHANNEL_KEYS.map((key) => IPC_CHANNELS[key]))
  const routedHere = new Set<string>([IPC_CHANNELS.resetExecute])
  for (const key of RUNTIME_CHANNEL_KEYS) {
    const channel = IPC_CHANNELS[key]
    if (routedHere.has(channel)) continue
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (trusted.has(channel)) assertTrustedMainRenderer(event)
      return routeRuntimeCall(key, args)
    })
  }

  ipcMain.handle(IPC_CHANNELS.settingsGet, () => clientSettings.get())
  ipcMain.handle(IPC_CHANNELS.settingsGetRuntime, (_event, runtimeId: unknown) => readRuntimeSettings(requireRuntimeId(runtimeId)))
  ipcMain.handle(IPC_CHANNELS.settingsSetRuntime, (event, runtimeId: unknown, partial: Partial<RuntimeSettings>) => {
    assertTrustedMainRenderer(event)
    return writeRuntimeSettings(requireRuntimeId(runtimeId), partial ?? {})
  })
  ipcMain.handle(IPC_CHANNELS.settingsSet, (event, partial: Partial<ClientSettings>) => {
    assertTrustedMainRenderer(event)
    // Developer mode, language, remote access, and the runtime connections each have their own authority path.
    const { pluginDeveloperMode: _ignored, locale: _locale, localeChosen: _chosen, regionalFormat: _format, mobileServer: _mobile, mcpEndpoint: _mcp, runtimeConnections: _connections, ...safePartial } = partial ?? {}
    const updated = clientSettings.set(safePartial)
    if (partial.uiFontSize !== undefined) setAppZoom(event.sender, updated.uiFontSize)
    if (partial.theme !== undefined || partial.themes !== undefined || partial.translucentSidebar !== undefined) applyWindowAppearance(updated)
    return updated
  })
  ipcMain.handle(IPC_CHANNELS.resetExecute, async (_event, runtimeId: RuntimeId, request: ResetRequest) => {
    const result = await routeRuntimeCall('resetExecute', [runtimeId, request]) as ResetResult
    // Resetting a server leaves this desktop's own settings alone.
    if (result.appSettingsCleared && runtimeId === LOCAL_RUNTIME_ID) {
      clientSettings.reset()
      await resetRemoteAccess()
      await runtimes.syncSaved()
    }
    return result
  })

  ipcMain.handle(IPC_CHANNELS.appUpdatesGetState, () => getAppUpdateState())
  ipcMain.handle(IPC_CHANNELS.appUpdatesCheck, () => checkForAppUpdate())
  ipcMain.handle(IPC_CHANNELS.appUpdatesDownload, () => downloadAppUpdate())
  ipcMain.handle(IPC_CHANNELS.appUpdatesInstall, () => installAppUpdate())
  ipcMain.handle(IPC_CHANNELS.projectsReveal, (_event, projectPath: string) => {
    if (runtimeOf(projectPath) === LOCAL_RUNTIME_ID) shell.showItemInFolder(rawOf(projectPath))
  })
  ipcMain.handle(IPC_CHANNELS.projectsPickFolder, async () => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return result.canceled || result.filePaths.length === 0 ? null : runtimeRef(LOCAL_RUNTIME_ID, result.filePaths[0]!)
  })
  ipcMain.handle(IPC_CHANNELS.dialogOpenFiles, async (): Promise<Attachment[]> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    if (result.canceled || result.filePaths.length === 0) return []
    return Promise.all(
      result.filePaths.map(async (filePath) => {
        const name = path.basename(filePath)
        const buf = await fs.readFile(filePath)
        // Detect MIME from extension — good enough for images and common text files
        const ext = path.extname(filePath).toLowerCase()
        const imageExts: Record<string, string> = {
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.gif': 'image/gif',
          '.webp': 'image/webp',
        }
        const mimeType = imageExts[ext] ?? 'text/plain'
        const content = mimeType.startsWith('image/')
          ? buf.toString('base64')
          : buf.toString('utf-8')
        return { name, mimeType, content } satisfies Attachment
      }),
    )
  })
  ipcMain.handle(IPC_CHANNELS.projectPick, () => pickProject())
  ipcMain.handle(
    IPC_CHANNELS.pluginsGetRendererBundle,
    (event, pluginId: string, viewId: string) => { assertTrustedMainRenderer(event); return getPluginRendererBundle(pluginId, viewId) },
  )
  ipcMain.handle(IPC_CHANNELS.i18nGetState, () => getI18nState())
  ipcMain.handle(IPC_CHANNELS.i18nSetLocale, (event, locale: unknown) => {
    assertTrustedMainRenderer(event)
    return setLocale(locale)
  })
  ipcMain.handle(IPC_CHANNELS.i18nSetRegionalFormat, (event, tag: unknown) => {
    assertTrustedMainRenderer(event)
    return setRegionalFormat(tag)
  })
  ipcMain.handle(IPC_CHANNELS.i18nRelaunch, (event) => {
    assertTrustedMainRenderer(event)
    app.relaunch()
    app.quit()
  })
  ipcMain.handle(IPC_CHANNELS.pluginsConfigGet, (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    return getPluginConfig(pluginId)
  },
  )
  ipcMain.handle(
    IPC_CHANNELS.pluginsConfigSet,
    async (event, pluginId: string, config: unknown) => {
      assertTrustedMainRenderer(event)
      try {
        return await setPluginConfig(pluginId, config)
      } catch (err) {
        console.error('[ipc] plugins:config:set failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(IPC_CHANNELS.pluginsReplayUi, (event) => {
    assertTrustedMainRenderer(event)
    setWebContentsOnActiveHosts(event.sender)
  })
  ipcMain.handle(IPC_CHANNELS.pluginsList, async (event) => {
    assertTrustedMainRenderer(event)
    const rows = await listPlugins()
    return Promise.all(rows.map(async (row) => {
      const manifest = JSON.parse(row.manifest) as PluginManifest
      return {
        id: row.id,
        name: row.name,
        version: row.version,
        enabled: row.enabled === 1,
        source: row.source as PluginSource,
        pullRequestProvider: getActiveHost(row.id)?.supportsPullRequests(row.id) ?? false,
        status: getActiveHost(row.id) ? 'active' : (row.enabled === 1 && row.source === 'bundled' ? 'active' : 'inactive'),
        manifest: await localizeManifestFromDirectory(manifest, installedPluginRoot(manifest, row.dev_path)).catch(() => manifest),
        actionRequired: row.action_required === 1,
        grantedAuthority: JSON.parse(row.granted_authority),
        ...(row.dev_path ? { devPath: row.dev_path } : {}),
      }
    }))
  })
  ipcMain.handle(IPC_CHANNELS.pluginsPickAkpFile, async (event): Promise<string | null> => {
    assertTrustedMainRenderer(event)
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, {
          filters: [{ name: t('native.dialog.pluginFile.filterName'), extensions: ['akp'] }],
          properties: ['openFile'],
        })
      : await dialog.showOpenDialog({
          filters: [{ name: t('native.dialog.pluginFile.filterName'), extensions: ['akp'] }],
          properties: ['openFile'],
        })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC_CHANNELS.pluginsPrepareAkpInstall, async (event, opts: { filePath?: string; manifestUrl?: string }) => {
    assertTrustedMainRenderer(event)
    try {
      return await prepareAkpInstall(opts)
    } catch (err) {
      console.error('[ipc] plugins:prepareAkpInstall failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsConfirmAkpInstall, async (event, token: string) => {
    assertTrustedMainRenderer(event)
    try {
      const isDev = isPendingDevInstall(token)
      if (isDev && !clientSettings.get().pluginDeveloperMode) throw new Error(t('errors.ipc.pluginDeveloperModeIsDisabled'))
      const confirmation = await dialog.showMessageBox(BrowserWindow.fromWebContents(mainWebContents)!, {
        type: 'warning', buttons: [t('common.action.cancel'), t('common.action.install')], defaultId: 0, cancelId: 0,
        title: isDev ? t('native.dialog.pluginInstall.titleDev') : t('native.dialog.pluginInstall.title'),
        message: isDev ? t('native.dialog.pluginInstall.messageDev') : t('native.dialog.pluginInstall.message'),
        detail: t('native.dialog.pluginInstall.detail'),
      })
      if (confirmation.response !== 1) throw new Error(t('errors.ipc.pluginInstallationCancelled'))
      await confirmAkpInstall(token)
    } catch (err) {
      console.error('[ipc] plugins:confirmAkpInstall failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsDeveloperModeGet, (event) => {
    assertTrustedMainRenderer(event)
    return clientSettings.get().pluginDeveloperMode
  })
  ipcMain.handle(IPC_CHANNELS.pluginsDeveloperModeSet, async (event, enabled: boolean) => {
    assertTrustedMainRenderer(event)
    if (typeof enabled !== 'boolean') throw new InternalError('Developer mode must be a boolean')
    if (enabled) {
      const confirmation = await dialog.showMessageBox(BrowserWindow.fromWebContents(mainWebContents)!, {
        type: 'warning', buttons: [t('common.action.cancel'), t('native.dialog.developerMode.confirm')], defaultId: 0, cancelId: 0,
        title: t('native.dialog.developerMode.title'),
        message: t('native.dialog.developerMode.message'),
        detail: t('native.dialog.developerMode.detail'),
      })
      if (confirmation.response !== 1) return false
      clientSettings.setPluginDeveloperMode(true)
      return true
    }
    clientSettings.setPluginDeveloperMode(false)
    await stopAllDevPlugins()
    return false
  })
  ipcMain.handle(IPC_CHANNELS.pluginsCancelAkpInstall, (event, token: string) => {
    assertTrustedMainRenderer(event)
    cancelAkpInstall(token)
  })
  ipcMain.handle(IPC_CHANNELS.pluginsLoadDev, async (event, dirPath?: string) => {
    assertTrustedMainRenderer(event)
    if (!clientSettings.get().pluginDeveloperMode) throw new Error(t('errors.ipc.enablePluginDeveloperModeInSettings'))
    try {
      let resolvedPath = dirPath
      if (!resolvedPath) {
        const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
        const result = win
          ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
          : await dialog.showOpenDialog({ properties: ['openDirectory'] })
        if (result.canceled || !result.filePaths[0]) return
        resolvedPath = result.filePaths[0]
      }
      return await prepareDevPluginInstall(resolvedPath)
    } catch (err) {
      console.error('[ipc] plugins:loadDev failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsUnloadDev, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await unloadDevPlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:unloadDev failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsUninstall, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await uninstallPlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:uninstall failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsEnable, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await enablePlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:enable failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsApprovePermissions, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await approvePluginPermissions(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:approvePermissions failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsDisable, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      await disablePlugin(pluginId)
    } catch (err) {
      console.error('[ipc] plugins:disable failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsCheckUpdates, async (event) => {
    assertTrustedMainRenderer(event)
    try {
      const updates = await checkForUpdates()
      return updates.map(({ pluginId, currentVersion, availableVersion, releaseNotes }) => ({
        pluginId,
        currentVersion,
        availableVersion,
        releaseNotes,
      }))
    } catch (err) {
      console.error('[ipc] plugins:checkUpdates failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.pluginsUpdate, async (event, pluginId: string) => {
    assertTrustedMainRenderer(event)
    try {
      const updates = await checkForUpdates()
      const entry = updates.find((u) => u.pluginId === pluginId)
      if (!entry) throw new Error(t('errors.ipc.noUpdateAvailableForPlugin', { pluginId }))
      return await updatePlugin(pluginId, entry.release)
    } catch (err) {
      console.error('[ipc] plugins:update failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(
    IPC_CHANNELS.pluginsInvoke,
    async (event, pluginId: string, commandId: string, args?: unknown) => {
      assertTrustedMainRenderer(event)
      const host = getActiveHost(pluginId)
      if (!host) throw new Error(t('errors.ipc.providerNotAvailable'))
      return host.invokeCommand(commandId, args)
    },
  )
  ipcMain.handle(IPC_CHANNELS.sessionsExportMarkdown, async (event, text: string) => {
    assertTrustedMainRenderer(event)
    if (typeof text !== 'string' || !text.trim()) throw new InternalError('invalid conversation export')
    const result = await dialog.showSaveDialog({
      defaultPath: 'conversation.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (!result.canceled && result.filePath) await fs.writeFile(result.filePath, text, { mode: 0o600 })
  })
  ipcMain.handle(IPC_CHANNELS.fsWatchStart, (event, projectPath: string) => {
    // Only this computer's files can be watched; a server's views refresh on their own events.
    if (runtimeOf(projectPath) === LOCAL_RUNTIME_ID) startWatching(rawOf(projectPath), event.sender.id)
  })
  ipcMain.handle(IPC_CHANNELS.fsWatchStop, (event, projectPath: string) => {
    if (runtimeOf(projectPath) === LOCAL_RUNTIME_ID) stopWatching(rawOf(projectPath), event.sender.id)
  })
  ipcMain.handle(IPC_CHANNELS.workItemsList, async (_event, sourceId?: string) => {
    try {
      return await registry.list(sourceId)
    } catch (err) {
      console.error('[ipc] workItems:list failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(IPC_CHANNELS.workItemsGet, async (_event, reference: { sourceId: string; itemId: string }) => {
    try {
      return await registry.get(reference)
    } catch (err) {
      console.error('[ipc] workItems:get failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(
    IPC_CHANNELS.workItemsUpdateStatus,
    async (_event, reference: { sourceId: string; itemId: string }, status: WorkItemStatus) => {
      try {
        return await registry.updateStatus(reference, status)
      } catch (err) {
        console.error('[ipc] workItems:updateStatus failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(IPC_CHANNELS.workItemsGetTransitions, async (_event, reference: { sourceId: string; itemId: string }) => {
    try {
      return await registry.getTransitions(reference)
    } catch (err) {
      console.error('[ipc] workItems:getTransitions failed:', err)
      throw new Error(err instanceof Error ? err.message : String(err))
    }
  })
  ipcMain.handle(
    IPC_CHANNELS.workItemsTransition,
    async (_event, reference: { sourceId: string; itemId: string }, name: string) => {
      try {
        return await registry.transition(reference, name)
      } catch (err) {
        console.error('[ipc] workItems:transition failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.workItemsCreate,
    async (_event, sourceId: string, params: WorkItemCreateParams) => {
      try {
        return await registry.create(sourceId, params)
      } catch (err) {
        console.error('[ipc] workItems:create failed:', err)
        throw new Error(err instanceof Error ? err.message : String(err))
      }
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.notificationsTrigger,
    (_event, sessionLocalId: string, sessionTitle: string, silent: boolean) => {
      if (!Notification.isSupported()) return
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return
      const n = new Notification({
        title: t('native.notification.sessionComplete'),
        body: sessionTitle || sessionLocalId,
        silent,
      })
      n.on('click', () => {
        win.show()
        win.focus()
        win.webContents.send(IPC_CHANNELS.notificationsNavigate, sessionLocalId)
      })
      n.show()
    },
  )
  ipcMain.handle(IPC_CHANNELS.remoteGetState, (event) => { assertTrustedMainRenderer(event); return getRemoteAccessState() })
  ipcMain.handle(IPC_CHANNELS.remoteConfigure, (event, client: RemoteClient, settings: RemoteEndpointSettings) => {
    assertTrustedMainRenderer(event)
    return configureEndpoint(client, settings)
  })
  ipcMain.handle(IPC_CHANNELS.remoteRegenerateCertificate, (event) => { assertTrustedMainRenderer(event); return regenerateCertificate() })
  ipcMain.handle(IPC_CHANNELS.remoteListTokens, (event) => { assertTrustedMainRenderer(event); return remoteTokens.listTokens() })
  ipcMain.handle(IPC_CHANNELS.remoteIssueToken, (event, input: IssueRemoteTokenInput) => { assertTrustedMainRenderer(event); return issueRemoteToken(input) })
  ipcMain.handle(IPC_CHANNELS.remoteRevokeToken, (event, id: string) => { assertTrustedMainRenderer(event); return revokeRemoteToken(String(id)) })
  ipcMain.handle(IPC_CHANNELS.remoteListAudit, (event, limit?: number) => { assertTrustedMainRenderer(event); return remoteTokens.listAudit(limit) })
  ipcMain.handle(IPC_CHANNELS.remoteChoosePemFile, async (event) => {
    assertTrustedMainRenderer(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = { properties: ['openFile'] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  // macOS can recreate the main window without restarting the process.
  // Keep the global handler checks bound to exactly one live renderer.
  return (replacement: Electron.WebContents) => {
    if (!mainWebContents.isDestroyed()) throw new InternalError('Main window is still active')
    mainWebContents = replacement
    registerVoice(assertTrustedMainRenderer, replacement)
  }
}

export function wirePluginEventRelay(win: BrowserWindow): void {
  const bus = getPluginEventBus()
  if (!bus) return
  const events: (keyof EventMap)[] = [
    'plugin.healthy',
    'plugin.unhealthy',
    'plugin.activated',
    'plugin.deactivated',
    'plugin.updated',
    'plugin.uninstalled',
    'task.selected',
    'job.started',
    'job.completed',
    'job.failed',
    'session.started',
    'session.completed',
    'settings.changed',
  ]
  const dispose = events.map(event => bus.on(event, (payload) => {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.pluginEvent, event, payload)
  }))
  win.once('closed', () => dispose.forEach(unsubscribe => unsubscribe()))
}
