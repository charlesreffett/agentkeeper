import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import type { KeepAwakeState } from '@agentkeeper/runtime'
import { findExecutable } from '../harness/bin'

export interface KeepAwakeCommand {
  file: string
  args: string[]
  /** The helper ends when its stdin does, for tools that cannot watch a pid. */
  endsWithStdin?: boolean
}

/**
 * A program that blocks idle sleep, but not display sleep, for as long as it
 * runs, and that ends by itself when process `pid` is gone, however it went.
 */
export function keepAwakeCommand(pid: number, platform: NodeJS.Platform = process.platform, find = findExecutable): KeepAwakeCommand | null {
  if (platform === 'darwin') return { file: '/usr/bin/caffeinate', args: ['-i', '-w', String(pid)] }
  if (platform === 'linux') {
    const file = find('systemd-inhibit')
    return file
      ? { file, args: ['--what=idle', '--mode=block', '--who=AgentKeeper', '--why=Agents are working', 'cat'], endsWithStdin: true }
      : null
  }
  if (platform === 'win32') {
    const script = [
      "$ErrorActionPreference = 'Stop'", // i18n-ignore: script
      `$k = Add-Type -PassThru -Name Power -Namespace AgentKeeper -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'`, // i18n-ignore: script
      // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held by this thread until the process ends.
      'if ($k::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }', // i18n-ignore: script
      `Wait-Process -Id ${pid}`, // i18n-ignore: script
    ].join('; ')
    return {
      file: path.win32.join(process.env['SystemRoot'] || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    }
  }
  return null
}

export interface KeepAwakeOptions {
  /** Whether something runs that sleep would stall. */
  working: () => boolean
  /** The helper failed, or works again. */
  onChanged: () => void
  command?: () => KeepAwakeCommand | null
}

const POLL_MS = 2_000
/** Outlasts the gap between back-to-back turns and between reconnect attempts. */
const RELEASE_MS = 20_000
const RETRY_MS = 60_000
/** A helper that lives this long does its job. */
const SETTLED_MS = 5_000

/** Blocks idle sleep of this computer while work runs, with one helper process at a time. */
export class KeepAwake {
  private enabled = false
  private helper: ChildProcess | null = null
  private helperSince = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private lastWork = 0
  private retryAt = 0
  private failed = false
  private logged = false

  constructor(private readonly options: KeepAwakeOptions) {}

  get state(): KeepAwakeState {
    if (!this.enabled) return 'off'
    return this.failed ? 'unavailable' : 'on'
  }

  set(enabled: boolean): KeepAwakeState {
    if (enabled === this.enabled) return this.state
    this.enabled = enabled
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.release()
    this.logged = false
    this.retryAt = 0
    // Known now, rather than when the first work starts.
    this.failed = enabled && !this.command()
    if (enabled) {
      this.timer = setInterval(() => this.check(), POLL_MS)
      this.timer.unref()
      this.check()
    }
    return this.state
  }

  private check(): void {
    const now = performance.now()
    if (this.isWorking()) {
      this.lastWork = now
      if (!this.helper && now >= this.retryAt) this.start(now)
    } else if (this.helper && now - this.lastWork >= RELEASE_MS) {
      this.release()
    }
    if (this.failed && this.helper && now - this.helperSince >= SETTLED_MS) this.setFailed(false)
  }

  private isWorking(): boolean {
    try {
      return this.options.working()
    } catch (error) {
      // Thrown from a timer, this would end the runtime.
      this.log(error)
      return false
    }
  }

  private command(): KeepAwakeCommand | null {
    return this.options.command ? this.options.command() : keepAwakeCommand(process.pid)
  }

  private start(now: number): void {
    const command = this.command()
    if (!command) return this.fail('no program for it was found') // i18n-ignore: log detail
    let child: ChildProcess
    try {
      child = spawn(command.file, command.args, { stdio: [command.endsWithStdin ? 'pipe' : 'ignore', 'ignore', 'ignore'], windowsHide: true })
    } catch (error) {
      return this.fail(error)
    }
    this.helper = child
    this.helperSince = now
    const ended = (reason: unknown) => {
      if (this.helper !== child) return
      this.helper = null
      this.fail(reason)
    }
    child.on('error', ended)
    child.once('exit', (code, signal) => ended(`${path.basename(command.file)} exited (${signal ?? code})`)) // i18n-ignore: log detail
    child.stdin?.on('error', () => {})
  }

  private release(): void {
    const child = this.helper
    this.helper = null
    child?.stdin?.end()
    child?.kill()
  }

  private fail(reason: unknown): void {
    this.retryAt = performance.now() + RETRY_MS
    this.log(reason)
    this.setFailed(true)
  }

  private log(reason: unknown): void {
    if (this.logged) return
    this.logged = true
    console.warn('[runtime] cannot keep the computer awake:', reason instanceof Error ? reason.message : reason)
  }

  private setFailed(failed: boolean): void {
    if (failed === this.failed) return
    this.failed = failed
    this.options.onChanged()
  }
}
