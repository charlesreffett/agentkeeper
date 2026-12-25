import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { Duplex, type Readable, type Writable } from 'node:stream'
import { proveRuntime, RuntimeIdentityError, RuntimeProtocolError, type DialedRuntime } from './client'
import { decodeFrame, encodeFrame, LineDecoder } from './framing'
import type { InstancePaths } from './instance'
import { readRuntimeLock } from './lock'
import { RpcPeer } from './peer'
import { PROTOCOL_VERSION, protocolMismatchMessage, RUNTIME_METHODS, type BridgeError, type BridgeReady, type ServerHello } from './protocol'
import { LOCK_FILE, readTokenFile } from './socket'

export interface StdioBridgeOptions {
  paths: InstancePaths
  input: Readable
  output: Writable
  log?: (line: string) => void
  /** Starts this profile's runtime when none is running (service manager or a detached `run`). */
  start: () => Promise<void>
  startTimeoutMs?: number
  /** Why this profile's runtime must not be started now, e.g. while its install is being replaced. */
  hold?: () => string | null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function connectable(socketPath: string): Promise<net.Socket | null> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath)
    socket.once('connect', () => resolve(socket))
    socket.once('error', () => resolve(null))
  })
}

interface Reached { socket: net.Socket; token: string }

/**
 * Finds the running runtime, or starts it, and returns a connected socket
 * with the token of the start it belongs to. A socket-activated runtime has
 * no lock until systemd has started it, so connecting comes first there.
 */
async function reach(options: StdioBridgeOptions): Promise<Reached> {
  const { paths } = options
  const lockFile = path.join(paths.runtimeDir, LOCK_FILE)
  const deadline = Date.now() + (options.startTimeoutMs ?? 60_000)
  let started = false
  let activated: net.Socket | null = null
  while (Date.now() < deadline) {
    const held = options.hold?.()
    if (held) {
      activated?.destroy()
      throw Object.assign(new Error(held), { bridgeCode: 'upgrading' })
    }
    const lock = readRuntimeLock(lockFile)
    if (lock) {
      let token: string | null = null
      try { token = readTokenFile(paths.runtimeDir) } catch { /* written just after the lock */ }
      if (token) {
        const socket = activated ?? await connectable(lock.socketPath)
        if (socket) return { socket, token }
      }
    } else if (!started) {
      if (fs.existsSync(paths.socketPath)) activated = await connectable(paths.socketPath)
      if (!activated) {
        started = true
        options.log?.(`starting the runtime for profile ${paths.profile}`)
        await options.start()
      }
    }
    await sleep(100)
  }
  activated?.destroy()
  throw Object.assign(new Error(started ? 'The runtime did not start in time' : 'The runtime is not reachable'), { bridgeCode: started ? 'start-failed' : 'unreachable' })
}

function fail(output: Writable, error: BridgeError): void {
  output.write(encodeFrame({ jsonrpc: '2.0', method: RUNTIME_METHODS.bridgeError, params: error }))
}

/**
 * `agentkeeperd connect --stdio`: the SSH login already proved who the user
 * is, so the bridge reads the runtime token itself, checks that the socket
 * belongs to the real runtime (challenge/response), authenticates, and then
 * passes bytes through. The client never sees the token.
 */
export async function runStdioBridge(options: StdioBridgeOptions): Promise<number> {
  const { output } = options
  let reached: Reached
  try {
    reached = await reach(options)
  } catch (error) {
    const code = (error as { bridgeCode?: BridgeError['code'] }).bridgeCode ?? 'unreachable'
    fail(output, { code, message: (error as Error).message })
    return 3
  }
  let socket: net.Socket
  let onData: (chunk: Buffer) => void
  let peer: RpcPeer
  let hello: ServerHello
  const deadline = Date.now() + (options.startTimeoutMs ?? 60_000)
  for (;;) {
    socket = reached.socket
    const decoder = new LineDecoder()
    const current = new RpcPeer((frame) => { socket.write(frame) })
    peer = current
    onData = (chunk: Buffer) => { for (const line of decoder.push(chunk)) current.receive(line) }
    socket.on('data', onData)
    try {
      const { proof } = await proveRuntime(peer, reached.token)
      hello = await peer.request(RUNTIME_METHODS.authenticate, { proof }, { timeoutMs: 10_000 }) as ServerHello
      break
    } catch (error) {
      socket.destroy()
      if (error instanceof RuntimeProtocolError) {
        fail(output, { code: 'protocol-mismatch', message: error.message, runtimeProtocol: error.runtimeProtocol })
        return 4
      }
      // A runtime that just restarted may not have written its new token yet.
      if (Date.now() < deadline) {
        await sleep(250)
        try { reached = await reach(options) } catch { /* reported below */ }
        if (!reached.socket.destroyed) continue
      }
      fail(output, { code: 'auth-failed', message: error instanceof RuntimeIdentityError ? error.message : `Could not authenticate to the runtime: ${(error as Error).message}` })
      return 5
    }
  }
  const closed = new Promise<void>((resolve) => {
    if (socket.closed) resolve()
    else socket.once('close', () => resolve())
  })
  socket.off('data', onData)
  peer.close()
  const ready: BridgeReady = {
    protocol: hello.protocol,
    version: hello.version,
    pid: hello.pid,
    instance: hello.instance ?? { owner: '', uid: null, host: '', profile: options.paths.profile, dataDir: options.paths.dataDir, socketPath: options.paths.socketPath },
  }
  output.write(encodeFrame({ jsonrpc: '2.0', method: RUNTIME_METHODS.bridgeReady, params: ready }))
  options.input.pipe(socket)
  socket.pipe(output)
  options.input.once('end', () => socket.end())
  await closed
  return 0
}

export interface StdioDialOptions {
  command: string
  args: string[]
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  /** Expected bridgeReady facts, checked before the stream is handed over. */
  onReady?: (ready: BridgeReady) => void
  onStderr?: (line: string) => void
}

export class BridgeFailedError extends Error {
  override name = 'BridgeFailedError'
  constructor(message: string, readonly code: BridgeError['code'] | 'exited' | 'timeout' | 'invalid', readonly exitCode: number | null = null) {
    super(message)
  }
}

/** Starts a bridge process (usually `ssh -T host agentkeeperd connect --stdio`) and waits for bridgeReady. */
export function dialStdioBridge(options: StdioDialOptions): Promise<DialedRuntime & { ready: BridgeReady; child: ChildProcess }> {
  const child = spawn(options.command, options.args, { env: options.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] })
  const stderr: string[] = []
  let stderrBuffer = ''
  child.stderr!.on('data', (chunk: Buffer) => {
    stderrBuffer += chunk.toString('utf8')
    let index: number
    while ((index = stderrBuffer.indexOf('\n')) !== -1) {
      const line = stderrBuffer.slice(0, index).trimEnd()
      stderrBuffer = stderrBuffer.slice(index + 1)
      if (!line) continue
      stderr.push(line)
      if (stderr.length > 20) stderr.shift()
      options.onStderr?.(line)
    }
  })
  child.stdin!.on('error', () => {})
  return new Promise((resolve, reject) => {
    let settled = false
    let head = Buffer.alloc(0)
    const settle = (error: Error | null, value?: DialedRuntime & { ready: BridgeReady; child: ChildProcess }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdout!.off('data', onData)
      if (error) { child.kill(); reject(error) } else resolve(value!)
    }
    const timer = setTimeout(() => settle(new BridgeFailedError('The runtime connection did not become ready in time', 'timeout')), options.timeoutMs ?? 60_000)
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk])
      const newline = head.indexOf(0x0a)
      if (newline === -1) {
        if (head.length > 1024 * 1024) settle(new BridgeFailedError('The remote command did not speak the runtime protocol', 'invalid'))
        return
      }
      const line = head.subarray(0, newline).toString('utf8')
      const rest = head.subarray(newline + 1)
      let frame: { method?: string; params?: unknown }
      try { frame = decodeFrame(line) as typeof frame } catch {
        return settle(new BridgeFailedError(`The remote command did not speak the runtime protocol: ${line.slice(0, 200)}`, 'invalid'))
      }
      if (frame.method === RUNTIME_METHODS.bridgeError) {
        const error = frame.params as BridgeError
        return settle(error.code === 'protocol-mismatch'
          ? new RuntimeProtocolError(error.message, error.runtimeProtocol ?? 0)
          : new BridgeFailedError(error.message, error.code))
      }
      if (frame.method !== RUNTIME_METHODS.bridgeReady) return settle(new BridgeFailedError('The remote command did not speak the runtime protocol', 'invalid'))
      const ready = frame.params as BridgeReady
      if (ready.protocol !== PROTOCOL_VERSION) {
        return settle(new RuntimeProtocolError(protocolMismatchMessage(PROTOCOL_VERSION, ready.protocol, ready.version), ready.protocol))
      }
      try { options.onReady?.(ready) } catch (error) { return settle(error as Error) }
      child.stdout!.pause()
      if (rest.length) child.stdout!.unshift(rest)
      const stream = Duplex.from({ readable: child.stdout!, writable: child.stdin! })
      child.once('exit', () => stream.destroy())
      stream.once('close', () => { if (child.exitCode === null) child.kill() })
      settle(null, { stream, ready, child, close: () => stream.destroy() })
    }
    child.stdout!.on('data', onData)
    child.once('error', (error) => settle(new BridgeFailedError(`Could not run ${options.command}: ${error.message}`, 'exited')))
    child.once('exit', (code, signal) => {
      const detail = stderr.slice(-5).join('\n') || `exit ${signal ?? code}`
      settle(new BridgeFailedError(detail, 'exited', code))
    })
  })
}
