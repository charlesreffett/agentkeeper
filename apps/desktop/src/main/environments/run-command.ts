import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import { killTree, shellInvocation } from '../shell-command'
import { stripAnsi } from '../../shared/project-config'

const OUTPUT_TAIL = 16 * 1024
const RESULT_MAX = 64 * 1024

export interface RecipeCommandRun {
  command: string
  cwd: string
  env: Record<string, string>
  timeoutSec: number
  /** Where the command writes its JSON result (AGENTKEEPER_ENV_OUTPUT). */
  outputFile: string
  signal: AbortSignal
  onSpawn?: (process: { pid: number; startedAt: string } | null) => void
}

export interface RecipeCommandResult {
  outcome: 'exited' | 'timed-out' | 'cancelled'
  code: number | null
  tail: string
  /** Raw text of the result file, or null when the command wrote none. */
  output: string | null
}

/** Distinguishes our process from a later one that got the same pid. */
export function processStart(pid: number): string | null {
  if (process.platform === 'win32') return null
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

/** Stops a recipe command that outlived the runtime that started it. */
export async function stopLeftover(leftover: { pid: number; startedAt: string }, graceMs = 5_000): Promise<void> {
  const alive = () => processStart(leftover.pid) === leftover.startedAt
  if (!alive()) return
  try { process.kill(-leftover.pid, 'SIGTERM') } catch { return }
  const deadline = Date.now() + graceMs
  while (Date.now() < deadline) {
    if (!alive()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  try { process.kill(-leftover.pid, 'SIGKILL') } catch { /* already gone */ }
}

export function readResult(file: string): string | null {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > RESULT_MAX) return null
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/**
 * Runs one trusted command. Values reach it only as environment variables,
 * and its result comes back through a file, because a login shell may print
 * to stdout before the command does.
 */
export function runRecipeCommand(run: RecipeCommandRun): Promise<RecipeCommandResult> {
  fs.rmSync(run.outputFile, { force: true })
  const { file, args } = shellInvocation(run.command)
  return new Promise((resolve) => {
    let tail = ''
    let outcome: RecipeCommandResult['outcome'] = 'exited'
    let settled = false
    if (run.signal.aborted) return resolve({ outcome: 'cancelled', code: null, tail: '', output: null })
    const child = spawn(file, args, {
      cwd: run.cwd,
      env: { ...process.env, ...run.env, AGENTKEEPER_ENV_OUTPUT: run.outputFile },
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const onChunk = (chunk: Buffer) => { tail = (tail + chunk.toString('utf8')).slice(-OUTPUT_TAIL) }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    const stop = (reason: 'timed-out' | 'cancelled') => {
      if (outcome === 'exited') outcome = reason
      killTree(child)
    }
    const onAbort = () => stop('cancelled')
    run.signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => stop('timed-out'), run.timeoutSec * 1000)
    const settle = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      run.signal.removeEventListener('abort', onAbort)
      child.stdout.destroy()
      child.stderr.destroy()
      resolve({ outcome, code, tail: stripAnsi(tail), output: readResult(run.outputFile) })
    }
    child.once('error', (error) => { tail += `\n${error.message}`; settle(null) })
    child.once('close', (code) => settle(code))
    // Something the command left in the background may hold its pipes open.
    child.once('exit', (code) => { setTimeout(() => settle(code), 1_000) })
    if (child.pid && run.onSpawn) {
      const startedAt = processStart(child.pid)
      run.onSpawn(startedAt ? { pid: child.pid, startedAt } : null)
    }
  })
}
