import { emit } from './runtime/events'
import * as pty from 'node-pty'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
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
  emit('terminal.data', { id, data })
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

export function terminalCount(): number {
  return terminals.size
}

export function createTerminal(cwd: string): string {
  const shell = process.env['SHELL'] ?? (process.platform === 'win32' ? 'cmd.exe' : '/bin/bash')
  const safeCwd = existsSync(cwd) ? cwd : homedir()
  try {
    return spawnPty({ file: shell, args: [], cwd: safeCwd, env: process.env as Record<string, string> }).id
  } catch (err) {
    throw new Error(t('errors.terminal.failedToSpawnTerminal', { err }))
  }
}

/** Buffered output for replay; does not create or kill anything. */
export function attachTerminal(id: string): string {
  return outputBuffers.get(id) ?? ''
}

export function writeTerminal(id: string, data: string): void {
  terminals.get(id)?.write(data)
}

export function resizeTerminal(id: string, cols: number, rows: number): void {
  terminals.get(id)?.resize(cols, rows)
}

/** Terminates the PTY and drops its buffer; closing a panel only detaches. */
export function killTerminal(id: string): void {
  killPty(id)
  outputBuffers.delete(id)
}
