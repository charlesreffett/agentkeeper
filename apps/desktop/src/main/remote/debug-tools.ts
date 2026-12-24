import { app, BrowserWindow } from 'electron'
import { runtimeModule } from '../runtime-link'
import { LOCAL_RUNTIME_ID } from '../../shared/runtime-identity'
import type * as ClientFacade from '../runtime/client-facade'
import { RemoteError } from './errors'

const MAX_SCREENSHOT_WIDTH = 1_600

const clientFacade = runtimeModule<typeof ClientFacade>('clientFacade', LOCAL_RUNTIME_ID)

export function getHarnessDiagnostics() {
  return clientFacade.harnessDiagnostics()
}

export function queryDatabase(sql: string, maxRows: number) {
  return clientFacade.queryDatabase(sql, maxRows)
}

export async function getAppState() {
  const runtime = await clientFacade.runtimeState()
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    uptimeSeconds: Math.round(process.uptime()),
    userData: app.getPath('userData'),
    windows: BrowserWindow.getAllWindows().length,
    settings: runtime.settings,
    activeRuntimes: runtime.activeRuntimes,
    runtimeProcess: { pid: runtime.pid, uptimeSeconds: runtime.uptimeSeconds },
  }
}

export async function screenshotWindow(): Promise<string> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) throw new RemoteError(409, 'AgentKeeper has no open window.') // i18n-ignore: agent-facing
  const image = await win.webContents.capturePage()
  if (image.isEmpty()) throw new RemoteError(409, 'The window is not visible, so nothing could be captured.') // i18n-ignore: agent-facing
  const sized = image.getSize().width > MAX_SCREENSHOT_WIDTH ? image.resize({ width: MAX_SCREENSHOT_WIDTH }) : image
  return sized.toPNG().toString('base64')
}
