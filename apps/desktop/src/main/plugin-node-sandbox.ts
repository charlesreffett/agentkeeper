import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { HostToPluginMessage } from '@agentkeeper/sdk'
import { PLUGIN_NODE_SANDBOX_SOURCE, PLUGIN_NODE_SANDBOX_STUB } from './plugin-node-sandbox-source.js'
import { PLUGIN_WORKER_RUNTIME_SOURCE } from './plugin-sandbox-runtime.js'
import { MAX_PLUGIN_ENTRY_BYTES, type PluginSandbox } from './plugin-sandbox-types.js'

const HEAP_LIMIT_MB = 512
const START_TIMEOUT_MS = 10_000

/** `--permission` with no grants denies files, subprocesses, threads, native addons, WASI, and the inspector. */
export const PLUGIN_NODE_FLAGS = [
  '--permission',
  '--disallow-code-generation-from-strings',
  '--no-warnings',
  `--max-old-space-size=${HEAP_LIMIT_MB}`,
]

export interface OsConfinement {
  kind: 'seatbelt' | 'user-namespace' | 'none'
  command: string | null
  args: string[]
}

function seatbeltProfile(execPath: string): string {
  const quote = (value: string) => `"${value.replace(/(["\\])/g, '\\$1')}"`
  // The app itself may be installed under the home folder.
  const program = execPath.includes('.app/') ? execPath.slice(0, execPath.indexOf('.app/') + 4) : path.dirname(path.dirname(execPath))
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny file-write*)',
    '(deny process-fork)',
    '(deny signal (target others))',
    `(deny file-read-data (subpath ${quote(fs.realpathSync(os.homedir()))}))`,
    `(allow file-read-data (subpath ${quote(program)}))`,
  ].join('')
}

let confinement: OsConfinement | null = null

/**
 * A second, kernel-enforced layer where the platform offers one without extra
 * installs. Containers and hardened kernels often refuse user namespaces, so
 * its absence is logged and the in-process lockdown stands alone.
 */
export function osConfinement(execPath = fs.realpathSync(process.execPath)): OsConfinement {
  if (confinement) return confinement
  const candidate: OsConfinement | null = process.platform === 'darwin'
    ? { kind: 'seatbelt', command: '/usr/bin/sandbox-exec', args: ['-p', seatbeltProfile(execPath)] }
    : process.platform === 'linux'
      ? { kind: 'user-namespace', command: 'unshare', args: ['--user', '--net', '--'] }
      : null
  const none: OsConfinement = { kind: 'none', command: null, args: [] }
  if (!candidate) return confinement = none
  const probe = spawnSync(candidate.command!, [...candidate.args, '/usr/bin/true'], { stdio: 'ignore', timeout: 5_000 })
  if (probe.status === 0) return confinement = candidate
  console.warn(`[plugin-sandbox] ${candidate.kind} confinement is not available here; plugins run with the Node lockdown only`)
  return confinement = none
}

/** A plugin backend in its own Node process, for a runtime that has no Chromium. */
export class NodePluginSandbox implements PluginSandbox {
  private child: ChildProcess | null = null
  private exited = false
  private started = false
  private stderr = ''
  private messageListener: (message: unknown) => void = () => {}
  private exitListener: (code: number | null, detail?: string) => void = () => {}

  constructor(
    private readonly pluginId: string,
    private readonly pluginSource: string,
    private readonly startupId: string,
  ) {}

  onMessage(listener: (message: unknown) => void): void { this.messageListener = listener }
  onExit(listener: (code: number | null, detail?: string) => void): void { this.exitListener = listener }

  start(): Promise<void> {
    if (Buffer.byteLength(this.pluginSource) > MAX_PLUGIN_ENTRY_BYTES) {
      return Promise.reject(new Error(`Plugin backend bundle must be no larger than ${MAX_PLUGIN_ENTRY_BYTES} bytes`))
    }
    const execPath = fs.realpathSync(process.execPath)
    const confined = osConfinement(execPath)
    const node = [execPath, ...PLUGIN_NODE_FLAGS, '--eval', PLUGIN_NODE_SANDBOX_STUB]
    const [command, ...args] = confined.command ? [confined.command, ...confined.args, ...node] : node
    const child = spawn(command!, args, {
      cwd: path.parse(execPath).root,
      env: sandboxEnvironment(),
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'advanced',
      windowsHide: true,
    })
    this.child = child
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString('utf8')).slice(-2_048) })

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error('Plugin sandbox did not start in time')), START_TIMEOUT_MS)
      const fail = (error: Error) => {
        clearTimeout(timer)
        this.kill()
        reject(error)
      }
      child.on('error', (error) => {
        if (this.started) console.warn(`[plugin-sandbox:${this.pluginId}] ${error.message}`)
        else fail(error)
      })
      child.once('exit', (code) => {
        if (!this.started) fail(new Error(`Plugin sandbox exited during startup${this.stderr ? `: ${this.stderr.trim()}` : ''}`))
        this.finish(code)
      })
      child.on('message', (envelope: unknown) => {
        const message = envelope as { ready?: true; failed?: unknown; m?: unknown } | null
        if (!this.started) {
          if (message?.ready !== true) { fail(new Error(`Plugin sandbox could not be locked down: ${String(message?.failed ?? 'unknown reason')}`)); return }
          this.started = true
          clearTimeout(timer)
          resolve()
          return
        }
        if (!this.exited) this.messageListener(message?.m)
      })
      child.send({ boot: PLUGIN_NODE_SANDBOX_SOURCE }, () => {})
    })
  }

  startPlugin(): void {
    this.post({ type: 'sandbox.runtime', source: PLUGIN_WORKER_RUNTIME_SOURCE })
    this.post({ type: 'sandbox.bootstrap', pluginSource: this.pluginSource, startupId: this.startupId, placement: 'runtime' })
  }

  postMessage(message: HostToPluginMessage): void { this.post(message) }

  private post(message: unknown): void {
    const child = this.child
    if (!child?.connected) throw new Error('Plugin sandbox is not running')
    child.send({ m: message } as never, () => {})
  }

  kill(): boolean {
    const child = this.child
    this.child = null
    this.exited = true
    // The process holds nothing worth a graceful exit, and a busy loop would ignore one.
    return child ? child.kill('SIGKILL') : false
  }

  private finish(code: number | null): void {
    if (this.exited) return
    this.exited = true
    this.child = null
    this.exitListener(code, this.stderr.trim() || undefined)
  }
}

function sandboxEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' }
  for (const name of ['TZ', 'SYSTEMROOT', 'WINDIR', 'LD_LIBRARY_PATH']) if (process.env[name] !== undefined) env[name] = process.env[name]
  return env
}
