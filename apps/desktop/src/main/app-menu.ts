import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { checkForAppUpdate } from './app-updater'
import { t } from './i18n'
import { clientSettings } from './client-settings'
import { quitAndStopRuntime } from './runtime-background'
import { binding } from '../shared/shortcuts'
import { stepUiFontSize } from './ui-scale'

const VOICE_STOP_ID = 'voice-stop'

// Electron's role menus (editMenu, windowMenu, …) carry hardcoded English
// labels, so every item names its role and supplies a translated label.
function editMenu(isMac: boolean): MenuItemConstructorOptions {
  return {
    label: t('native.menu.edit.title'),
    submenu: [
      { role: 'undo', label: t('native.menu.edit.undo') },
      { role: 'redo', label: t('native.menu.edit.redo') },
      { type: 'separator' },
      { role: 'cut', label: t('native.menu.edit.cut') },
      { role: 'copy', label: t('native.menu.edit.copy') },
      { role: 'paste', label: t('native.menu.edit.paste') },
      ...(isMac ? [{ role: 'pasteAndMatchStyle', label: t('native.menu.edit.pasteAndMatchStyle') } as const] : []),
      { role: 'delete', label: t('native.menu.edit.delete') },
      ...(isMac ? [] : [{ type: 'separator' } as const]),
      { role: 'selectAll', label: t('native.menu.edit.selectAll') },
      ...(isMac
        ? [
            { type: 'separator' } as const,
            {
              label: t('native.menu.edit.speech'),
              submenu: [
                { role: 'startSpeaking', label: t('native.menu.edit.startSpeaking') },
                { role: 'stopSpeaking', label: t('native.menu.edit.stopSpeaking') },
              ],
            } satisfies MenuItemConstructorOptions,
          ]
        : []),
    ],
  }
}

// Replaces the stock viewMenu so zoom shortcuts drive the uiFontSize setting
// instead of an untracked Chromium zoom level.
function viewMenu(): MenuItemConstructorOptions {
  // Dispatch in the focused renderer so terminal and recording rules also
  // apply to zoom. The native menu still shows the current accelerator.
  const keys = (id: 'actualSize' | 'zoomIn' | 'zoomOut') => ({
    accelerator: binding(id, clientSettings.shortcuts()).replace(/^Mod\+/, 'CmdOrCtrl+') || undefined,
    registerAccelerator: false,
  })
  return {
    label: t('native.menu.view.title'),
    submenu: [
      { role: 'reload', label: t('native.menu.view.reload') },
      { role: 'forceReload', label: t('native.menu.view.forceReload') },
      { role: 'toggleDevTools', label: t('native.menu.view.toggleDevTools') },
      { type: 'separator' },
      { label: t('native.menu.view.actualSize'), ...keys('actualSize'), click: () => stepUiFontSize('reset') },
      { label: t('native.menu.view.zoomIn'), ...keys('zoomIn'), click: () => stepUiFontSize(1) },
      { label: t('native.menu.view.zoomOut'), ...keys('zoomOut'), click: () => stepUiFontSize(-1) },
      { type: 'separator' },
      { role: 'togglefullscreen', label: t('native.menu.view.toggleFullScreen') },
    ],
  }
}

function windowMenu(isMac: boolean): MenuItemConstructorOptions {
  return {
    // The role keeps macOS's automatic open-window list under this menu.
    role: 'windowMenu',
    label: t('native.menu.window.title'),
    submenu: isMac
      ? [
          { role: 'minimize', label: t('native.menu.window.minimize') },
          { role: 'zoom', label: t('native.menu.window.zoom') },
          { type: 'separator' },
          { role: 'front', label: t('native.menu.window.bringAllToFront') },
        ]
      : [
          { role: 'minimize', label: t('native.menu.window.minimize') },
          { role: 'close', label: t('native.menu.window.close') },
        ],
  }
}

/** Rebuilt on every locale change; keeps the voice indicator's visibility. */
export function buildAppMenu(): void {
  const isMac = process.platform === 'darwin'
  const appName = app.name
  const voiceActive = Menu.getApplicationMenu()?.getMenuItemById(VOICE_STOP_ID)?.visible ?? false
  const stopVoice: MenuItemConstructorOptions = {
    id: VOICE_STOP_ID,
    label: t('native.menu.voice.active'),
    visible: voiceActive,
    submenu: [{
      label: t('native.menu.voice.stop'),
      click: () => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('voice:stop')),
    }],
  }
  // Plain Quit leaves the agents running then.
  const quitAndStop: MenuItemConstructorOptions[] = clientSettings.get().keepRuntimeRunning
    ? [{ label: t('native.menu.app.quitAndStop'), click: quitAndStopRuntime }]
    : []
  const template: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: appName,
          submenu: [
            { role: 'about', label: t('native.menu.app.about', { app: appName }) },
            { label: t('native.menu.app.checkForUpdates'), click: () => void checkForAppUpdate() },
            { type: 'separator' },
            { role: 'services', label: t('native.menu.app.services') },
            { type: 'separator' },
            { role: 'hide', label: t('native.menu.app.hide', { app: appName }) },
            { role: 'hideOthers', label: t('native.menu.app.hideOthers') },
            { role: 'unhide', label: t('native.menu.app.showAll') },
            { type: 'separator' },
            { role: 'quit', label: t('native.menu.app.quit', { app: appName }) },
            ...quitAndStop,
          ],
        },
        editMenu(true),
        viewMenu(),
        stopVoice,
        windowMenu(true),
      ]
    : [
        {
          label: t('native.menu.file.title'),
          submenu: [
            { role: 'quit', label: process.platform === 'win32' ? t('native.menu.file.exit') : t('native.menu.file.quit') },
            ...quitAndStop,
          ],
        },
        editMenu(false),
        viewMenu(),
        stopVoice,
        windowMenu(false),
      ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
