import '../log-capture'
import { runtimeInstanceId } from './instance-id'
import { fork } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  acquireRuntimeLock,
  DEFAULT_EVENT_LOG_CAPACITY,
  DesktopLease,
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
  type RuntimeInstanceInfo,
  type RuntimeLock,
} from '@agentkeeper/runtime'
import { describeRepairs, repairHarnessFolders } from './harness-folders'
import { outliveOutputPipes } from './detached-output'
import { withRequestSignal } from './request-context'
import { readDaemonConfig, RUNTIME_ENV, RUNTIME_STDOUT, type RuntimeFatal } from './daemon-env'
import { configureRuntimeEnvironment } from './environment'
import { CLIENT_METHODS } from '../../shared/runtime-protocol'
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
  const child = fork(modulePath, [], { execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', [FORKED_WORKER_ENV]: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  // Not inherited: these streams move to a log file when the desktop quits.
  child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(chunk))
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk))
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
delete process.env[RUNTIME_ENV.localDesktop]
delete process.env[RUNTIME_ENV.keepRunning]
const redirectOutput = config.exitWithParent ? outliveOutputPipes(path.join(runtimeDirectory(config.userData), 'agentkeeperd.log')) : () => {}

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
  // systemd socket activation hands over a listening socket as fd 3.
  const activated = process.env['LISTEN_PID'] === String(process.pid) && process.env['LISTEN_FDS'] === '1'
  const socketPath = config.socketPath ?? runtimeSocketPath(config.userData)
  let lock: RuntimeLock
  try {
    lock = acquireRuntimeLock(path.join(dir, LOCK_FILE), { pid: process.pid, socketPath, version: config.version, startedAt: Date.now() })
  } catch (error) {
    if (error instanceof RuntimeLockedError) fatal({ kind: 'locked', detail: error.message }, 3)
    throw error
  }
  // A runtime killed with SIGKILL leaves its token behind; a client must not
  // pair that token with this runtime's socket while startup is under way.
  fs.rmSync(path.join(dir, TOKEN_FILE), { force: true })
  for (const line of describeRepairs(repairHarnessFolders())) console.warn(line)

  // Imported after the environment is configured: these modules read runtime
  // paths and settings as they load.
  const { initRuntimeLocale } = await import('./locale')
  initRuntimeLocale()
  const { initDb, getRawSqlite } = await import('../db/index')
  try {
    await initDb(config.userData, config.version)
  } catch (error) {
    lock.release()
    const { describeDatabaseStartupFailure } = await import('../db/startup-errors')
    const failure = describeDatabaseStartupFailure(error, config.userData)
    if (failure) fatal({ kind: 'database', title: failure.title, detail: failure.detail }, 2)
    fatal({ kind: 'startup', detail: error instanceof Error ? error.stack ?? error.message : String(error) }, 1)
  }
  const { startStorageMaintenance, upgradeStorageOnStop } = await import('../db/storage')
  const stopMaintenance = startStorageMaintenance(getRawSqlite())
  const services = await import('./daemon-services')
  const log = new EventLog({
    capacity: config.eventBuffer ?? DEFAULT_EVENT_LOG_CAPACITY,
    store: services.sqliteEventStore(),
    isTransient: (topic) => services.TRANSIENT_TOPICS.has(topic as never),
  })
  services.resumeSeq(log.lastSeq)

  const handlers = services.createRuntimeHandlers()
  services.countUse(handlers)
  if (config.labMethods) for (const [method, handler] of services.labHandlers()) handlers.set(method, handler)
  services.setDeviceRuntimeHandlers(handlers)
  const modules = services.exposedModules()
  const advertised = [...handlers.keys(), ...services.internalMethods(modules)]
  const token = writeTokenFile(dir)
  let stopping: Promise<void> | null = null
  const user = os.userInfo()
  const instance: RuntimeInstanceInfo = {
    instanceId: runtimeInstanceId(dir),
    owner: user.username,
    uid: user.uid >= 0 ? user.uid : null,
    host: os.hostname(),
    profile: config.profile,
    dataDir: config.userData,
    socketPath,
  }
  const desktop = config.localDesktop
    ? new DesktopLease({ keepRunning: config.keepRunning, onExpired: () => { void shutdown(0) } })
    : null
  // Only for a desktop's own runtime: a server decides about its sleep itself.
  const keepAwake = desktop
    ? new services.KeepAwake({
      working: services.isWorking,
      onChanged: () => {
        for (const connection of server.connections()) if (connection.client?.name === 'desktop') connection.notify(CLIENT_METHODS.lifetimeChanged)
      },
    })
    : null
  const server = new RuntimeServer({
    token,
    log,
    version: config.version,
    instance,
    methods: () => advertised,
    ...(config.install ? { install: config.install } : {}),
    ...(config.protocolOverride ? { protocol: config.protocolOverride } : {}),
    snapshot: services.buildRuntimeSnapshot,
    call: (method, params, _connection, signal) => withRequestSignal(signal, () => {
      const handler = handlers.get(method)
      if (handler) return handler(...params)
      const fn = services.internalFunction(modules, method)
      if (fn) return fn(...params)
      throw new RpcError(RPC_ERRORS.methodNotFound, `Method not found: ${method}`) // i18n-ignore: protocol error
    }),
    ...(desktop ? { desktop } : {}),
    ...(keepAwake ? { keepAwake: (enabled: boolean) => keepAwake.set(enabled) } : {}),
    work: services.runtimeWork,
    onShutdownRequest: () => { void shutdown(0) },
    onForwardedTraffic: services.noteUse,
    onConnectionsChanged: () => services.notifyDesktopChanged(),
  })
  services.configureRemoteHost({ instanceId: instance.instanceId, owner: instance.owner, host: instance.host, profile: instance.profile, plainHttpAllowed: config.localDesktop })
  services.subscribe(services.noteUseOfEvent)
  services.subscribe((event) => { if (!services.INTERNAL_TOPICS.has(event.topic)) server.publish(event) })
  services.installClientPorts(server)
  services.setOwnerServer((stream, guard) => server.serve(stream, guard))
  await services.startRuntime(config.userData)
  if (activated) await server.listenHandle({ fd: 3 })
  else await server.listen(socketPath)

  async function shutdown(code: number): Promise<void> {
    stopping ??= (async () => {
      console.log('[runtime] shutting down')
      stopMaintenance()
      keepAwake?.set(false)
      try {
        await services.stopRuntime()
      } catch (error) {
        console.error('[runtime] shutdown cleanup failed:', error)
      }
      log.flush()
      await server.close().catch(() => {})
      try {
        upgradeStorageOnStop(getRawSqlite())
      } catch (error) {
        console.warn('[db] storage upgrade deferred', error)
      }
      fs.rmSync(path.join(dir, TOKEN_FILE), { force: true })
      lock.release()
      console.log('[runtime] stopped')
      process.exit(code)
    })()
    return stopping
  }
  process.on('SIGTERM', () => { void shutdown(0) })
  process.on('SIGINT', () => { void shutdown(0) })
  if (config.exitWithParent) {
    const parentGone = () => {
      redirectOutput()
      if (desktop) desktop.parentGone()
      else void shutdown(0)
    }
    process.stdin.on('end', parentGone)
    process.stdin.on('error', parentGone)
    process.stdin.resume()
  }

  report(RUNTIME_STDOUT.ready, { pid: process.pid, socketPath, seq: log.lastSeq })
  console.log(`[runtime] listening on ${socketPath} (seq ${log.lastSeq})`)
}

main().catch((error: unknown) => {
  fatal({ kind: 'startup', detail: error instanceof Error ? error.stack ?? error.message : String(error) }, 1)
})
