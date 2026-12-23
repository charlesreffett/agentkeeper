import { ipcMain } from 'electron'
import { appWebContents } from './app-web-contents'
import * as pty from 'node-pty'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { IPC_CHANNELS } from '../shared/ipc-contract'
import { t } from './translate'

const terminals = new Map<string, pty.IPty>()
const outputBuffers = new Map<string, string>()

const BUFFER_MAX = 50_000

function appendBuffer(id: string, data: string): void {
  const prev = outputBuffers.get(id) ?? ''
  const next = prev + data
  outputBuffers.set(id, next.length > BUFFER_MAX ? next.slice(next.length - BUFFER_MAX) : next)
}

function broadcastData(id: string, data: string): void {
  appendBuffer(id, data)
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.terminalData, id, data)
  }
}

export interface SpawnPtyOptions {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  discardOnExit?: boolean
  onData?: (data: string) => void
  onExit?: (exitCode: number, signal: number | undefined) => void
}

/** A PTY the renderer can attach to as a terminal tab, like one it created. */
export function spawnPty(options: SpawnPtyOptions): { id: string; pty: pty.IPty } {
  const id = randomUUID()
  const ptyProcess = pty.spawn(options.file, options.args, {
    name: 'xterm-color',
    cols: 120,
    rows: 30,
    cwd: options.cwd,
    env: options.env,
  })
  outputBuffers.set(id, '')
  ptyProcess.onData(data => {
    broadcastData(id, data)
    options.onData?.(data)
  })
  ptyProcess.onExit(({ exitCode, signal }) => {
    terminals.delete(id)
    if (options.discardOnExit) outputBuffers.delete(id)
    options.onExit?.(exitCode, signal)
  })
  terminals.set(id, ptyProcess)
  return { id, pty: ptyProcess }
}

/** Shows a line in an attached tab without sending it to the process. */
export function writeToPtyTab(id: string, data: string): void {
  broadcastData(id, data)
}

export function killPty(id: string): void {
  try { terminals.get(id)?.kill() } catch {}
  terminals.delete(id)
}

export function registerTerminalHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.terminalCreate, (_e, cwd: string) => {
    const shell = process.env['SHELL'] ?? (process.platform === 'win32' ? 'cmd.exe' : '/bin/bash')
    const safeCwd = existsSync(cwd) ? cwd : homedir()
    try {
      return spawnPty({ file: shell, args: [], cwd: safeCwd, env: process.env as Record<string, string> }).id
    } catch (err) {
      throw new Error(t('errors.terminal.failedToSpawnTerminal', { err }))
    }
  })

  // Returns buffered output for replay; does not create or kill anything.
  ipcMain.handle(IPC_CHANNELS.terminalAttach, (_e, id: string) => {
    return outputBuffers.get(id) ?? ''
  })

  ipcMain.handle(IPC_CHANNELS.terminalSendInput, (_e, id: string, data: string) => {
    terminals.get(id)?.write(data)
  })

  ipcMain.handle(IPC_CHANNELS.terminalResize, (_e, id: string, cols: number, rows: number) => {
    terminals.get(id)?.resize(cols, rows)
  })

  // Detach only — PTY keeps running.
  ipcMain.handle(IPC_CHANNELS.terminalDestroy, (_e, _id: string) => {
    // intentional no-op: panel close detaches, does not kill
  })

  // Actually terminates the PTY and clears state.
  ipcMain.handle(IPC_CHANNELS.terminalKill, (_e, id: string) => {
    killPty(id)
    outputBuffers.delete(id)
  })
}
