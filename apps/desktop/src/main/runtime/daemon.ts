import { fork } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  acquireRuntimeLock,
  DEFAULT_EVENT_LOG_CAPACITY,
  ensurePrivateDirectory,
  EventLog,
  LOCK_FILE,
  RPC_ERRORS,
  RpcError,
  RuntimeLockedError,
  RuntimeServer,
  runtimeDirectory,
  runtimeSocketPath,
  TOKEN_FILE,
  writeTokenFile,
  type RuntimeLock,
} from '@agentkeeper/runtime'
import { readDaemonConfig, RUNTIME_STDOUT, type RuntimeFatal } from './daemon-env'
import { configureRuntimeEnvironment } from './environment'
import { FORKED_WORKER_ENV } from './worker-port'
import { setWorkerLauncher, type RuntimeWorker } from './workers'

// The Electron binary runs this file with ELECTRON_RUN_AS_NODE=1 so native
// modules keep the Electron ABI. Configure paths before anything reads them.
const config = readDaemonConfig()
configureRuntimeEnvironment({
  paths: { userData: config.userData, temp: config.temp },
  info: { version: config.version, packaged: config.packaged },
})
const execPath = process.execPath
setWorkerLauncher((modulePath) => {
  const child = fork(modulePath, [], { execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', [FORKED_WORKER_ENV]: '1' }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  return {
    postMessage: (message) => { child.send(message as never) },
    on: (event, listener) => child.on(event, listener),
    once: (event, listener) => child.once(event, (code: number | null) => listener(code ?? 0)),
    kill: () => child.kill(),
  } satisfies RuntimeWorker
})
// Harnesses, terminals, and project actions inherit the environment; an app
// they start must not inherit Node mode, Electron apps included.
delete process.env['ELECTRON_RUN_AS_NODE']

function report(prefix: string, value: unknown): void {
  process.stdout.write(`${prefix}${JSON.stringify(value)}\n`)
}

function fatal(failure: RuntimeFatal, code: number): never {
  report(RUNTIME_STDOUT.fatal, failure)
  console.error(`[runtime] ${failure.title ?? 'startup failed'}: ${failure.detail}`) // i18n-ignore: log line
  process.exit(code)
}

function isBenignAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}
// See index.ts: interrupting a harness can surface a stray AbortError no
// local catch is positioned for. Anything else is a crash; the desktop
// restarts the runtime.
process.on('uncaughtException', (err) => {
  if (isBenignAbort(err)) {
    console.warn('[runtime] ignored benign AbortError:', err.message)
    return
  }
  console.error('[runtime] uncaughtException:', err)
  process.exit(1)
})
process.on('unhandledRejection', (reason) => {
  if (isBenignAbort(reason)) {
    console.warn('[runtime] ignored benign AbortError rejection:', (reason as Error).message)
    return
  }
  console.error('[runtime] unhandledRejection:', reason)
  process.exit(1)
})

async function main(): Promise<void> {
  const dir = runtimeDirectory(config.userData)
  ensurePrivateDirectory(dir)
  const socketPath = runtimeSocketPath(config.userData)
  let lock: RuntimeLock
  try {
    lock = acquireRuntimeLock(path.join(dir, LOCK_FILE), { pid: process.pid, socketPath, version: config.version, startedAt: Date.now() })
  } catch (error) {
    if (error instanceof RuntimeLockedError) fatal({ kind: 'locked', detail: error.message }, 3)
    throw error
  }

  // Imported after the environment is configured: these modules read runtime
  // paths and settings as they load.
  const { initRuntimeLocale } = await import('./locale')
  initRuntimeLocale()
  const { initDb } = await import('../db/index')
  try {
    await initDb(config.userData, config.version)
  } catch (error) {
    lock.release()
    const { describeDatabaseStartupFailure } = await import('../db/startup-errors')
    const failure = describeDatabaseStartupFailure(error, config.userData)
    if (failure) fatal({ kind: 'database', title: failure.title, detail: failure.detail }, 2)
    fatal({ kind: 'startup', detail: error instanceof Error ? error.stack ?? error.message : String(error) }, 1)
  }
  const services = await import('./daemon-services')
  const log = new EventLog({
    capacity: config.eventBuffer ?? DEFAULT_EVENT_LOG_CAPACITY,
    store: services.sqliteEventStore(),
    isTransient: (topic) => services.TRANSIENT_TOPICS.has(topic as never),
  })
  services.resumeSeq(log.lastSeq)

  const handlers = services.createRuntimeHandlers()
  const modules = services.exposedModules()
  const token = writeTokenFile(dir)
  let stopping: Promise<void> | null = null
  const server = new RuntimeServer({
    token,
    log,
    version: config.version,
    snapshot: services.buildRuntimeSnapshot,
    call: (method, params) => {
      const handler = handlers.get(method)
      if (handler) return handler(...params)
      const fn = services.internalFunction(modules, method)
      if (fn) return fn(...params)
      throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${method}`) // i18n-ignore: protocol error
    },
    onShutdownRequest: () => { void shutdown(0) },
  })
  services.subscribe((event) => server.publish(event))
  services.installClientPorts(server)
  await services.startRuntime(config.userData)
  await server.listen(socketPath)

  async function shutdown(code: number): Promise<void> {
    stopping ??= (async () => {
      console.log('[runtime] shutting down')
      try {
        await services.stopRuntime()
      } catch (error) {
        console.error('[runtime] shutdown cleanup failed:', error)
      }
      log.flush()
      await server.close().catch(() => {})
      fs.rmSync(path.join(dir, TOKEN_FILE), { force: true })
      lock.release()
      process.exit(code)
    })()
    return stopping
  }
  process.on('SIGTERM', () => { void shutdown(0) })
  process.on('SIGINT', () => { void shutdown(0) })
  if (config.exitWithParent) {
    process.stdin.on('end', () => { void shutdown(0) })
    process.stdin.on('error', () => { void shutdown(0) })
    process.stdin.resume()
  }

  report(RUNTIME_STDOUT.ready, { pid: process.pid, socketPath, seq: log.lastSeq })
  console.log(`[runtime] listening on ${socketPath} (seq ${log.lastSeq})`)
}

main().catch((error: unknown) => {
  fatal({ kind: 'startup', detail: error instanceof Error ? error.stack ?? error.message : String(error) }, 1)
})
