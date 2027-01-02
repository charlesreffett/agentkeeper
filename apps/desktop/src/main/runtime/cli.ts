import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import {
  adminDisable,
  adminEnable,
  adminList,
  DATA_DIR_ENV,
  enableOwnLinger,
  ensurePrivateDirectory,
  forceRestartService,
  formatStatus,
  installRoot,
  installService,
  InvalidProfileError,
  launchdPlist,
  systemdAdminTemplate,
  systemdUserUnits,
  openControl,
  outdatedProcess,
  PROTOCOL_VERSION,
  readStatus,
  resolveInstance,
  RUNTIME_METHODS,
  runningRuntime,
  runStdioBridge,
  runtimeSocketPath,
  serviceInstalled,
  serviceManagerAvailable,
  serviceState,
  serviceStatus,
  startInstalledService,
  uninstallService,
  upgradeHold,
  upgradeInstall,
  UpgradeDeclinedError,
  type InstancePaths,
  type Launcher,
} from '@agentkeeper/runtime'
import { runEnvironmentCommand } from './cli-environments'
import { call, DEVICE_USAGE, devicesCommand, pairCommand } from './cli-devices'
import { CLI } from './cli-name'
import { PROJECT_USAGE, projectCommand } from './cli-projects'
import { RELAY_USAGE, relayCommand, relayServerCommand } from './cli-relay'
import { approveStop, formatAccess, formatService, readAccess, UP_USAGE, upCommand } from './cli-up'
import { RUNTIME_ENV } from './daemon-env'
import { describeRepairs, repairHarnessFolders } from './harness-folders'

// Everything here is a command-line tool for server operators; its output
// is English, like the systemd and SSH tooling around it.

const script = fileURLToPath(import.meta.url)

function version(): string {
  if (process.env[RUNTIME_ENV.version]) return process.env[RUNTIME_ENV.version]!
  for (const candidate of [path.join(path.dirname(script), '..', '..', 'package.json'), path.join(path.dirname(script), '..', 'package.json')]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { version?: string }
      if (parsed.version) return parsed.version
    } catch { /* next */ }
  }
  return 'development'
}

// i18n-ignore: operator CLI output
const USAGE = `Usage: ${CLI} <command> [options]   (ak is short for agentkeeperd)

Commands:
${UP_USAGE}
  run [--profile P]                     Run this account's runtime in the foreground
  connect --stdio [--profile P]         Bridge stdin/stdout to the runtime, starting it if needed (used over SSH)
  status [--profile P] [--json]         Show the runtime, its service, and how devices reach it
  start [--profile P]                   Start the runtime in the background (through its service if installed)
  stop [--profile P]                    Ask the running runtime to shut down
${PROJECT_USAGE}
${DEVICE_USAGE}
${RELAY_USAGE}
  service install|uninstall|status [--profile P]
  service restart [--yes] [--profile P] Restart the runtime; asks first if sessions are open
  service print --out DIR [--bin PATH]  Write the unit files without installing them
                                        Manage the per-user systemd units (Linux) or LaunchAgent (macOS)
  admin enable|disable <user> [--linger]
  admin list                            As root: run a user's runtime from the system template agentkeeperd@.service
  upgrade TARBALL [--yes] [--sha256 HEX] [--root DIR]
                                        Replace this install, restart the runtimes that use it, and roll back on failure
  env list [--json]                     Disposable environments of the running runtime
  env create <recipe> --project DIR [--name N]
  env check|suspend|resume|connect|forget <id>
  env destroy <id> [--yes]              Shows unsaved work first; --yes confirms what was shown
  env orphans <recipe> --project DIR    Find provider resources without a record
  version                               Print the version and protocol

Profiles give one account several runtimes (for example work and personal),
each with its own data folder and socket. Without --profile the default
profile is used.`

interface Args { command: string[]; flags: Map<string, string | true> }

const VALUE_FLAGS = new Set(['profile', 'out', 'bin', 'root', 'sha256', 'scopes', 'access', 'project', 'name', 'domain', 'port', 'listen', 'data', 'relay', 'into'])

function parseArgs(argv: string[]): Args {
  const command: string[] = []
  const flags = new Map<string, string | true>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg.startsWith('--')) {
      const [name, inline] = arg.slice(2).split('=', 2) as [string, string | undefined]
      if (inline !== undefined) flags.set(name, inline)
      else if (VALUE_FLAGS.has(name) && argv[i + 1] && !argv[i + 1]!.startsWith('--')) flags.set(name, argv[++i]!)
      else flags.set(name, true)
    } else command.push(arg)
  }
  return { command, flags }
}

function profileOf(args: Args): string | undefined {
  const value = args.flags.get('profile')
  if (value === true) throw new InvalidProfileError('--profile needs a name')
  return value
}

function launcher(): Launcher {
  const bin = process.env['AGENTKEEPERD_BIN']
  if (bin) return { command: [bin], env: {} }
  const env: Record<string, string> = {}
  if (process.versions['electron']) env['ELECTRON_RUN_AS_NODE'] = '1'
  return { command: [process.execPath, script], env }
}

function fail(message: string, code = 1): never {
  process.stderr.write(`${CLI}: ${message}\n`)
  process.exit(code)
}

function socketWhenStarted(paths: InstancePaths): string {
  return process.platform === 'linux' && serviceInstalled(paths) ? paths.socketPath : runtimeSocketPath(paths.dataDir)
}

async function run(paths: InstancePaths): Promise<void> {
  const held = upgradeHold(installRoot())
  if (held) fail(held, 75)
  process.env[RUNTIME_ENV.userData] = paths.dataDir
  // logind deletes $XDG_RUNTIME_DIR when the account's last session ends, and
  // would take the socket of a runtime started outside one with it. Only a
  // socket systemd owns belongs there; clients read the path from the lock.
  const activated = process.env['LISTEN_PID'] === String(process.pid) && process.env['LISTEN_FDS'] === '1'
  process.env[RUNTIME_ENV.socketPath] = activated ? paths.socketPath : runtimeSocketPath(paths.dataDir)
  process.env[RUNTIME_ENV.profile] = paths.profile
  process.env[RUNTIME_ENV.version] = version()
  process.env[RUNTIME_ENV.temp] ||= os.tmpdir()
  // A terminal inside the desktop app inherits its runtime's environment.
  delete process.env[RUNTIME_ENV.localDesktop]
  await import('./daemon')
}

/** Starts the runtime detached, logging to the runtime folder, for `connect` without a service. */
function startDetached(paths: InstancePaths): Promise<ChildProcess | null> {
  if (serviceInstalled(paths)) {
    try {
      startInstalledService(paths)
      return Promise.resolve(null)
    } catch (error) {
      process.stderr.write(`${CLI}: could not start the service, starting directly: ${(error as Error).message}\n`) // i18n-ignore: operator CLI output
    }
  }
  fs.mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 })
  ensurePrivateDirectory(paths.runtimeDir)
  const log = fs.openSync(paths.logFile, 'a', 0o600)
  const { command, env } = launcher()
  const child = spawn(command[0]!, [...command.slice(1), 'run', '--profile', paths.profile], {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env, ...env },
    cwd: os.homedir(),
  })
  child.unref()
  fs.closeSync(log)
  return Promise.resolve(child)
}

async function startRuntime(paths: InstancePaths): Promise<number> {
  if (!runningRuntime(paths)) {
    const held = upgradeHold(installRoot())
    if (held) fail(held, 75)
    const child = await startDetached(paths)
    for (let i = 0; i < 300 && !runningRuntime(paths) && (child?.exitCode ?? null) === null; i++) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const lock = runningRuntime(paths)
  if (!lock) fail(`the runtime did not start; see ${paths.logFile}`) // i18n-ignore: operator CLI output
  return lock.pid
}

/** False when it was asked but is still there after 15 seconds. */
async function stopRuntime(paths: InstancePaths): Promise<boolean> {
  const lock = runningRuntime(paths)
  // A runtime whose socket is gone can still be asked to stop with a signal.
  const control = await openControl(paths).catch((error: NodeJS.ErrnoException) => {
    if (!lock || !['ENOENT', 'ECONNREFUSED'].includes(error.code ?? '')) throw error
    process.kill(lock.pid, 'SIGTERM')
    return { peer: null, close: () => {} }
  })
  if (!control || !lock) return true
  await control.peer?.request(RUNTIME_METHODS.shutdown, undefined, { timeoutMs: 5_000 }).catch(() => {})
  control.close()
  const gone = () => runningRuntime(paths)?.pid !== lock.pid
  for (let i = 0; i < 150 && !gone(); i++) await new Promise((resolve) => setTimeout(resolve, 100))
  return gone()
}

const ask = process.stdin.isTTY ? async (question: string) => {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout })
  try { return (await prompt.question(question)).trim() } finally { prompt.close() }
} : null

const sessionCount = async (paths: InstancePaths) => (await readStatus(paths).catch(() => null))?.sessions ?? null

async function restart(paths: InstancePaths, args: Args): Promise<void> {
  const service = serviceState(paths)
  if (service.kind === 'admin') fail(`an administrator runs this service; restart it with: sudo systemctl restart agentkeeperd@${os.userInfo().username}.service`) // i18n-ignore: operator CLI output
  if (service.kind === 'none') fail(`no service is installed for this profile; "${CLI} up" installs one`) // i18n-ignore: operator CLI output
  const held = upgradeHold(installRoot())
  if (held) fail(held, 75)
  if (runningRuntime(paths)) {
    if (!await approveStop({ sessions: await sessionCount(paths), yes: args.flags.has('yes'), ask, out: (text) => process.stdout.write(text) })) fail('nothing was changed', 5) // i18n-ignore: operator CLI output
    if (!await stopRuntime(paths).catch(() => false)) forceRestartService(paths)
  }
  process.stdout.write(`running (pid ${await startRuntime(paths)})\n`) // i18n-ignore: operator CLI output
}

async function upgrade(tarball: string | undefined, args: Args): Promise<void> {
  if (!tarball) fail('upgrade needs the path of an agentkeeperd-*.tar.gz file', 2) // i18n-ignore: operator CLI output
  const rootFlag = args.flags.get('root')
  const checksum = args.flags.get('sha256')
  const root = typeof rootFlag === 'string' ? path.resolve(rootFlag) : installRoot()
  if (!root) fail('this agentkeeperd is not a packaged install; pass --root DIR', 2) // i18n-ignore: operator CLI output
  // An SSH session that drops halfway must not leave the install half replaced.
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.on(signal, () => {})
  process.stdout.on('error', () => {})
  process.stderr.on('error', () => {})
  try {
    const { from, to } = await upgradeInstall({
      tarball: path.resolve(tarball),
      root,
      yes: args.flags.has('yes'),
      ...(typeof checksum === 'string' ? { sha256: checksum } : {}),
      ...(ask ? { confirm: async (question: string) => /^y(es)?$/i.test(await ask(`${question} [y/N] `)) } : {}),
      log: (line) => process.stdout.write(`${line}\n`),
    })
    process.stdout.write(`upgraded ${root} from ${from} to ${to}\n`) // i18n-ignore: operator CLI output
  } catch (error) {
    fail(`upgrade: ${(error as Error).message}`, error instanceof UpgradeDeclinedError ? 5 : 1)
  }
}

async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv)
  // `upgrade` run by root hands over an account's environment this way: as
  // variables of a process that is still root, LD_PRELOAD would run as root.
  if (args.flags.has('env-stdin')) Object.assign(process.env, JSON.parse(fs.readFileSync(0, 'utf8')) as NodeJS.ProcessEnv)
  const [command, sub, target] = args.command
  if (!command || args.flags.has('help') || command === 'help') {
    process.stdout.write(`${USAGE}\n`)
    return
  }
  if (command === 'version') {
    process.stdout.write(args.flags.has('json') ? `${JSON.stringify({ version: version(), protocol: PROTOCOL_VERSION })}\n` : `agentkeeperd ${version()} (protocol ${PROTOCOL_VERSION})\n`) // i18n-ignore: operator CLI output
    return
  }
  if (command === 'upgrade') return upgrade(sub, args)
  // A relay belongs to no account, and a service user may not even have a home folder.
  if (command === 'relay' && (sub === 'serve' || sub === 'link')) return relayServerCommand(args, (text) => process.stdout.write(text))
  if (command === 'admin') {
    if (process.getuid?.() !== 0) fail(`admin commands must run as root (sudo ${CLI} admin ...)`, 2) // i18n-ignore: operator CLI output
    const linger = args.flags.has('linger')
    if (sub === 'list') {
      const entries = adminList({})
      if (args.flags.has('json')) process.stdout.write(`${JSON.stringify(entries)}\n`)
      else process.stdout.write(entries.length ? `${entries.map((e) => `${e.user.padEnd(20)} ${e.enabled ? 'enabled ' : 'disabled'} ${e.active}`).join('\n')}\n` : 'No accounts have a system-managed runtime.\n') // i18n-ignore: operator CLI output
      return
    }
    if (!target) fail(`admin ${sub ?? ''} needs a user name`) // i18n-ignore: operator CLI output
    if (sub === 'enable') return adminEnable({ launcher: launcher(), log: (line) => process.stdout.write(`${line}\n`) }, target, { linger })
    if (sub === 'disable') return adminDisable({}, target, { linger })
    fail(`unknown admin command "${sub ?? ''}"`) // i18n-ignore: operator CLI output
  }

  let paths: InstancePaths
  try {
    paths = resolveInstance(profileOf(args))
  } catch (error) {
    fail((error as Error).message, 2)
  }

  switch (command) {
    case 'run':
      return run(paths)
    case 'connect': {
      if (!args.flags.has('stdio')) fail('connect needs --stdio')
      const code = await runStdioBridge({
        paths,
        input: process.stdin,
        output: process.stdout,
        start: async () => { await startDetached(paths) },
        hold: () => upgradeHold(installRoot()),
        log: (line) => process.stderr.write(`${CLI}: ${line}\n`),
      })
      process.exit(code)
    }
    // eslint-disable-next-line no-fallthrough
    case 'status': {
      const status = await readStatus(paths).catch((error: Error) => fail(`runtime at ${paths.socketPath} did not answer: ${error.message}`, 4)) // i18n-ignore: operator CLI output
      const service = serviceState(paths)
      if (!status) {
        if (args.flags.has('json')) process.stdout.write(`${JSON.stringify({ running: false, profile: paths.profile, dataDir: paths.dataDir, socketPath: socketWhenStarted(paths), service })}\n`)
        else process.stdout.write(`not running\nprofile:   ${paths.profile}\ndata dir:  ${paths.dataDir}\nsocket:    ${socketWhenStarted(paths)}\n${formatService(service)}\n`) // i18n-ignore: operator CLI output
        for (const line of describeRepairs(repairHarnessFolders({ dryRun: true }))) process.stderr.write(`${line}\n`)
        process.exit(3)
      }
      const outdated = outdatedProcess(status, installRoot())
      const access = await readAccess((channel, ...params) => call(paths, channel, ...params))
      process.stdout.write(args.flags.has('json')
        ? `${JSON.stringify({ running: true, ...status, outdated, service, access })}\n`
        : `${[formatStatus(status), formatService(service, access), ...formatAccess(access)].join('\n')}\n`)
      if (outdated) process.stderr.write(`warning: this runtime is older than the installed files: ${outdated}. Restart it with: ${service.kind === 'user' ? `${CLI} service restart` : `${CLI} stop && ${CLI} start`}${paths.profile === 'default' ? '' : ` (with --profile ${paths.profile})`}\n`) // i18n-ignore: operator CLI output
      for (const line of describeRepairs(repairHarnessFolders({ dryRun: true }))) process.stderr.write(`${line}\n`)
      return
    }
    case 'up':
      return upCommand(args, {
        profile: paths.profile,
        ask,
        out: (text) => process.stdout.write(text),
        running: () => !!runningRuntime(paths),
        start: async () => { await startRuntime(paths) },
        stop: () => stopRuntime(paths),
        sessions: () => sessionCount(paths),
        service: () => serviceState(paths),
        // A unit file would not carry the variable, so the service would run another data folder.
        canInstall: () => !process.env[DATA_DIR_ENV] && serviceManagerAvailable(),
        install: () => { installService({ launcher: launcher(), paths }) },
        linger: () => process.platform !== 'linux' || enableOwnLinger(),
        call: (channel, ...params) => call(paths, channel, ...params),
      })
    case 'start': {
      process.stdout.write(`running (pid ${await startRuntime(paths)})\n`) // i18n-ignore: operator CLI output
      return
    }
    case 'pair':
      return pairCommand(paths, args, (text) => process.stdout.write(text))
    case 'project':
      return projectCommand(args, {
        ask,
        cwd: process.cwd(),
        out: (text) => process.stdout.write(text),
        call: (channel, ...params) => call(paths, channel, ...params),
      })
    case 'devices':
      return devicesCommand(paths, args, (text) => process.stdout.write(text))
    case 'relay':
      return relayCommand(paths, args, (text) => process.stdout.write(text))
    case 'stop': {
      const lock = runningRuntime(paths)
      if (!lock) { process.stdout.write('not running\n'); return } // i18n-ignore: operator CLI output
      process.stdout.write(await stopRuntime(paths) ? 'stopped\n' : `runtime (pid ${lock.pid}) is still stopping\n`) // i18n-ignore: operator CLI output
      return
    }
    case 'env': {
      const text = (name: string) => { const value = args.flags.get(name); return typeof value === 'string' ? value : undefined }
      const control = await openControl(paths)
      if (!control) fail('no runtime is running for this profile', 3) // i18n-ignore: operator CLI output
      try {
        const code = await runEnvironmentCommand({
          call: (method, ...params) => control.peer.request(method, params),
          print: (line) => process.stdout.write(`${line}\n`),
          options: { json: args.flags.has('json'), yes: args.flags.has('yes'), project: text('project'), name: text('name') },
        }, sub, target)
        process.exitCode = code
      } finally {
        control.close()
      }
      return
    }
    case 'service': {
      const log = (line: string) => process.stdout.write(`${line}\n`)
      if (sub === 'install') {
        const units = installService({ launcher: launcher(), paths, log })
        log(`enabled ${units.join(', ')}`)
        if (process.platform === 'linux') log('To keep it running after you log out: sudo loginctl enable-linger $USER') // i18n-ignore: operator CLI output
        return
      }
      if (sub === 'restart') return restart(paths, args)
      if (sub === 'uninstall') { uninstallService({ paths }); log('removed'); return }
      if (sub === 'status') { process.stdout.write(serviceStatus({ paths })); return }
      if (sub === 'print') {
        // Writes the units `install` and `admin enable` would, for packaging or a manual install.
        const out = args.flags.get('out')
        const bin = args.flags.get('bin')
        if (typeof out !== 'string') fail('service print needs --out DIR') // i18n-ignore: operator CLI output
        const chosen: Launcher = typeof bin === 'string' ? { command: [bin], env: {} } : launcher()
        fs.mkdirSync(path.join(out, 'systemd', 'user'), { recursive: true })
        fs.mkdirSync(path.join(out, 'launchd'), { recursive: true })
        for (const [name, content] of Object.entries(systemdUserUnits(chosen))) fs.writeFileSync(path.join(out, 'systemd', 'user', name), content)
        fs.writeFileSync(path.join(out, 'systemd', 'agentkeeperd@.service'), systemdAdminTemplate(chosen))
        fs.writeFileSync(path.join(out, 'launchd', 'com.agentkeeper.agentkeeperd.plist'), launchdPlist(chosen, resolveInstance(null, { platform: 'darwin', env: {}, home: '/Users/USER' })))
        log(`wrote units to ${out}`) // i18n-ignore: operator CLI output
        return
      }
      fail(`unknown service command "${sub ?? ''}"`) // i18n-ignore: operator CLI output
    }
    // eslint-disable-next-line no-fallthrough
    default:
      fail(`unknown command "${command}"\n\n${USAGE}`) // i18n-ignore: operator CLI output
  }
}

main(process.argv.slice(2)).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)))
