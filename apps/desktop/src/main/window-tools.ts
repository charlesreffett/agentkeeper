import { app, BrowserWindow } from 'electron'
import type { DesktopWindowOp } from '../shared/runtime-protocol'
import { logBuffer, type LogQuery } from './log-buffer'

const MAX_SCREENSHOT_WIDTH = 1_600

async function screenshot(): Promise<string> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) throw new Error('AgentKeeper has no open window.') // i18n-ignore: agent-facing
  const image = await win.webContents.capturePage()
  if (image.isEmpty()) throw new Error('The window is not visible, so nothing could be captured.') // i18n-ignore: agent-facing
  const sized = image.getSize().width > MAX_SCREENSHOT_WIDTH ? image.resize({ width: MAX_SCREENSHOT_WIDTH }) : image
  return sized.toPNG().toString('base64')
}

const operations: Record<DesktopWindowOp, (arg: unknown) => unknown> = {
  appState: () => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    uptimeSeconds: Math.round(process.uptime()),
    userData: app.getPath('userData'),
    windows: BrowserWindow.getAllWindows().length,
  }),
  screenshot,
  logs: (query) => logBuffer.query(query as LogQuery),
}

/** Debug tools that need this desktop, asked for by the local runtime's MCP server. */
export function handleWindowTool(params: unknown): unknown {
  const [op, arg] = params as [DesktopWindowOp, unknown]
  if (!Object.hasOwn(operations, op)) throw new Error(`Unsupported window operation: ${op}`) // i18n-ignore: programming error
  return operations[op](arg)
}
