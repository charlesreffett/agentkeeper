import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DATA_DIR_ENV, DEFAULT_PROFILE, normalizeProfile, resolveInstance } from '../instance'
import { launchAgentFile, launchdLabel, userUnitName } from './service'

// Replaces an agentkeeperd install while accounts are using it. Nothing is
// stopped until the new version has proved it can start, nothing can start
// the old one while files are swapped, and a runtime that does not come back
// puts the old install and its database back.

const CLI_SCRIPT = path.join('lib', 'out', 'main', 'agentkeeperd-cli.js')
const DAEMON_SCRIPT = path.join('lib', 'out', 'main', 'agentkeeperd.js')
const REQUIRED_FILES = ['VERSION', path.join('bin', 'agentkeeperd'), path.join('node', 'bin', 'node'), CLI_SCRIPT, DAEMON_SCRIPT]
const DATABASE = 'agentkeeper.db'

/** The install a packaged agentkeeperd runs from, or null in a source checkout. */
export function installRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  const bin = env['AGENTKEEPERD_BIN']
  return bin ? path.dirname(path.dirname(bin)) : null
}

function installedVersion(root: string): string | null {
  try { return fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim() || null } catch { return null }
}

// ─── Hold ───────────────────────────────────────────────────────────────────

const holdFile = (root: string) => `${root}.upgrading`

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Set while an upgrade replaces this install; nothing may start a runtime from it then. */
export function upgradeHold(root: string | null): string | null {
  if (!root) return null
  try {
    const pid = Number(fs.readFileSync(holdFile(root), 'utf8'))
    return Number.isInteger(pid) && pid > 0 && pidAlive(pid) ? `agentkeeperd is being upgraded (pid ${pid}); try again in a moment` : null
  } catch {
    return null
  }
}

// ─── Status ─────────────────────────────────────────────────────────────────

/** Why a running process no longer matches the files it was started from, or null. */
export function outdatedProcess(running: { version: string; startedAt: number; install?: string }, ownRoot: string | null): string | null {
  const root = running.install ?? ownRoot
  if (!root) return null
  const installed = installedVersion(root)
  if (!installed) return running.install ? `it runs from ${root}, which is gone` : null
  if (installed !== running.version) return `it runs version ${running.version}, but ${installed} is installed in ${root}`
  try {
    // Extracting a tarball keeps the build's mtime; ctime is when these files arrived.
    if (fs.statSync(path.join(root, DAEMON_SCRIPT)).ctimeMs > running.startedAt) return `the files in ${root} were replaced after it started`
  } catch { /* unreadable: nothing to compare */ }
  return null
}

// ─── Archive ────────────────────────────────────────────────────────────────

export function compareVersions(a: string, b: string): number {
  const parse = (version: string) => {
    const [core, pre] = version.split('-', 2) as [string, string | undefined]
    return { parts: core.split('.').map((part) => Number.parseInt(part, 10) || 0), pre }
  }
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < 3; i++) if ((left.parts[i] ?? 0) !== (right.parts[i] ?? 0)) return (left.parts[i] ?? 0) - (right.parts[i] ?? 0)
  if (left.pre === right.pre) return 0
  if (!left.pre) return 1
  if (!right.pre) return -1
  return left.pre < right.pre ? -1 : 1
}

function sha256(file: string): string {
  const hash = createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(1024 * 1024)
    for (let read = fs.readSync(fd, buffer); read > 0; read = fs.readSync(fd, buffer)) hash.update(buffer.subarray(0, read))
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

export function checkArchiveEntries(entries: string[]): void {
  const tops = new Set<string>()
  for (const entry of entries) {
    const parts = entry.replace(/^\.\//, '').split('/')
    if (path.isAbsolute(entry) || parts.includes('..')) throw new Error(`the archive contains an unsafe path: ${entry}`)
    if (parts[0]) tops.add(parts[0])
  }
  const [top] = tops
  if (tops.size !== 1 || !/^agentkeeperd-/.test(top ?? '')) throw new Error('this is not an agentkeeperd server package')
}

/** Unpacks next to the install, so the later swap is a rename, and checks that the result is a runnable agentkeeperd. */
export function stageArchive(tarball: string, stage: string, expectedSha256?: string): string {
  if (!fs.existsSync(tarball)) throw new Error(`no such file: ${tarball}`)
  const sidecar = `${tarball}.sha256`
  const expected = expectedSha256 ?? (fs.existsSync(sidecar) ? fs.readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0] : undefined)
  if (expected && sha256(tarball) !== expected.toLowerCase()) throw new Error('the archive does not match its SHA-256 checksum')
  let listing: string
  try {
    listing = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    throw new Error('the archive is damaged or is not a .tar.gz file')
  }
  checkArchiveEntries(listing.split('\n').filter(Boolean))
  fs.mkdirSync(stage, { mode: 0o755 })
  fs.chmodSync(stage, 0o755)
  execFileSync('tar', ['-xzpf', tarball, '-C', stage, '--strip-components=1', '--no-same-owner'], { stdio: ['ignore', 'ignore', 'pipe'] })
  for (const file of REQUIRED_FILES) if (!fs.existsSync(path.join(stage, file))) throw new Error(`the archive is incomplete: ${file} is missing`)
  const version = installedVersion(stage)!
  let reported: string
  try {
    reported = (JSON.parse(execFileSync(path.join(stage, 'bin', 'agentkeeperd'), ['version', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 })) as { version: string }).version
  } catch (error) {
    throw new Error(`the new agentkeeperd does not run on this machine (wrong platform or architecture?): ${String((error as { stderr?: string }).stderr || (error as Error).message).trim().split('\n')[0]}`)
  }
  if (reported !== version) throw new Error(`the archive says it is ${version}, but its agentkeeperd reports ${reported}`)
  return version
}

/** Starts the staged runtime on an empty data folder, so a broken build fails before anything is stopped. */
export async function trialRun(stage: string, timeoutMs = 60_000): Promise<void> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'akd-trial-'))
  const child = spawn(path.join(stage, 'bin', 'agentkeeperd'), ['run'], {
    env: { HOME: home, AGENTKEEPER_DATA_DIR: path.join(home, 'data'), PATH: '/usr/bin:/bin' },
    cwd: home,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const exited = new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.once('error', () => resolve()) })
  try {
    await new Promise<void>((resolve, reject) => {
      let output = ''
      const collect = (chunk: Buffer) => {
        output = (output + chunk.toString('utf8')).slice(-8_000)
        if (output.includes('agentkeeperd:ready')) resolve()
      }
      child.stdout.on('data', collect)
      child.stderr.on('data', collect)
      child.once('error', reject)
      child.once('exit', (code) => reject(new Error(`the new runtime does not start (exit ${code}): ${output.trim().split('\n').slice(-3).join(' | ')}`)))
      setTimeout(() => reject(new Error('the new runtime did not start in time')), timeoutMs).unref()
    })
  } finally {
    child.kill('SIGTERM')
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000)
    await exited
    clearTimeout(force)
    fs.rmSync(home, { recursive: true, force: true })
  }
}

// ─── Runtimes that use the install ──────────────────────────────────────────

export interface UpgradeTarget {
  uid: number
  user: string
  profile: string
  /** The environment the runtime had, so a restart finds the same data folder, PATH, and harness CLIs. */
  env: NodeJS.ProcessEnv
  /** Null when only its systemd socket is up. */
  pid: number | null
  unit: { manager: 'user' | 'system' | 'launchd'; names: string[] } | null
}

const DROPPED_ENV = /^(AGENTKEEPERD_BIN|LISTEN_|NOTIFY_SOCKET|INVOCATION_ID|JOURNAL_STREAM|MAINPID|MANAGERPID|SYSTEMD_EXEC_PID)/

export function parseEnvironment(block: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const entry of block.split('\0')) {
    const index = entry.indexOf('=')
    if (index > 0 && !DROPPED_ENV.test(entry)) env[entry.slice(0, index)] = entry.slice(index + 1)
  }
  return env
}

/** The unit a runtime belongs to, from /proc/<pid>/cgroup. */
export function unitFromCgroup(cgroup: string): UpgradeTarget['unit'] {
  const match = /\/(agentkeeperd(?:@[^/\s]+)?)\.service\s*$/m.exec(cgroup)
  if (!match) return null
  return /\/user@\d+\.service\//.test(cgroup)
    ? { manager: 'user', names: [`${match[1]}.socket`, `${match[1]}.service`] }
    : { manager: 'system', names: [`${match[1]}.service`] }
}

/** The profile when `argv` is a runtime started from `root`, else null. */
export function runtimeProfile(argv: string[], root: string): string | null {
  const script = argv.indexOf(path.join(root, CLI_SCRIPT))
  if (script === -1 || argv[script + 1] !== 'run') return null
  const rest = argv.slice(script + 2)
  const index = rest.findIndex((arg) => arg === '--profile' || arg.startsWith('--profile='))
  const value = index === -1 ? undefined : rest[index]!.includes('=') ? rest[index]!.split('=')[1] : rest[index + 1]
  try { return normalizeProfile(value) } catch { return DEFAULT_PROFILE }
}

const selfUid = () => process.getuid?.() ?? -1

function account(uid: number): { user: string; home: string } {
  if (uid === selfUid()) return { user: os.userInfo().username, home: os.homedir() }
  const fields = execFileSync('getent', ['passwd', String(uid)], { encoding: 'utf8' }).trim().split(':')
  return { user: fields[0]!, home: fields[5]! }
}

const minimalEnv = (uid: number, who: { user: string; home: string }): NodeJS.ProcessEnv => ({
  HOME: who.home,
  USER: who.user,
  LOGNAME: who.user,
  PATH: process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
  ...(fs.existsSync(`/run/user/${uid}`) ? { XDG_RUNTIME_DIR: `/run/user/${uid}` } : {}),
})

/** Runs a program as the target's account. Root never passes the account's own environment to a program that is still root. */
function asAccount(uid: number, command: string, args: string[], options: { input?: string; timeoutMs?: number } = {}): { code: number | null; stdout: string; stderr: string } {
  const who = account(uid)
  const own = uid === selfUid()
  const env = own ? process.env : minimalEnv(uid, who)
  const result = spawnSync(own ? command : 'runuser', own ? args : ['-u', who.user, '--', command, ...args], {
    env,
    cwd: '/',
    encoding: 'utf8',
    input: options.input ?? '',
    timeout: options.timeoutMs ?? 60_000,
  })
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr || result.error?.message || '' }
}

/** `agentkeeperd <args>` from `root`, as the target's account and with the environment its runtime had. */
function agentkeeperd(root: string, target: UpgradeTarget, args: string[]) {
  return asAccount(target.uid, path.join(root, 'bin', 'agentkeeperd'), [...args, '--profile', target.profile, '--env-stdin'], { input: JSON.stringify(target.env) })
}

function systemctl(target: Pick<UpgradeTarget, 'uid' | 'unit'>, args: string[]) {
  return target.unit!.manager === 'system' ? asAccount(selfUid(), 'systemctl', args) : asAccount(target.uid, 'systemctl', ['--user', ...args])
}

function environmentOf(pid: number, uid: number): NodeJS.ProcessEnv {
  try {
    return parseEnvironment(fs.readFileSync(`/proc/${pid}/environ`, 'utf8'))
  } catch (error) {
    // Root in a container may lack CAP_SYS_PTRACE; the account's defaults find the usual data folder.
    if ((error as NodeJS.ErrnoException).code !== 'EACCES') throw error
    return minimalEnv(uid, account(uid))
  }
}

function linuxTargets(root: string): UpgradeTarget[] {
  const targets: UpgradeTarget[] = []
  const own = selfUid()
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const profile = runtimeProfile(fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0'), root)
      if (!profile) continue
      const { uid } = fs.statSync(`/proc/${entry}`)
      if (own !== 0 && uid !== own) continue
      targets.push({
        uid, profile, pid: Number(entry), user: account(uid).user,
        env: environmentOf(Number(entry), uid),
        unit: unitFromCgroup(fs.readFileSync(`/proc/${entry}/cgroup`, 'utf8')),
      })
    } catch (error) {
      if (!['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      // Exited while we looked.
    }
  }
  // A listening systemd socket starts the runtime on the next connection.
  for (const uidDir of own === 0 ? fs.existsSync('/run/user') ? fs.readdirSync('/run/user') : [] : [String(own)]) {
    const uid = Number(uidDir)
    let sockets: string[]
    try { sockets = fs.readdirSync(`/run/user/${uid}/agentkeeper`) } catch { continue }
    for (const socket of sockets) {
      const profile = /^([a-z0-9][a-z0-9_-]*)\.sock$/.exec(socket)?.[1]
      if (!profile || targets.some((t) => t.uid === uid && t.profile === profile)) continue
      const names = userUnitName(profile)
      const unit = { manager: 'user' as const, names: [names.socket] }
      if (systemctl({ uid, unit }, ['is-active', names.socket]).stdout.trim() !== 'active') continue
      if (!systemctl({ uid, unit }, ['show', '-p', 'ExecStart', names.service]).stdout.includes(`${root}/bin/agentkeeperd`)) continue
      const who = account(uid)
      targets.push({ uid, user: who.user, profile, pid: null, env: uid === own ? { ...process.env } : minimalEnv(uid, who), unit })
    }
  }
  return targets
}

function darwinTargets(root: string): UpgradeTarget[] {
  const targets: UpgradeTarget[] = []
  const own = selfUid()
  for (const line of execFileSync('ps', ['-axwwo', 'pid=,uid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!match) continue
    // ps joins arguments with spaces, so split only what follows the script path.
    const script = path.join(root, CLI_SCRIPT)
    const at = match[3]!.indexOf(`${script} run`)
    if (at === -1) continue
    const profile = runtimeProfile([script, ...match[3]!.slice(at + script.length + 1).trim().split(/\s+/)], root)
    const uid = Number(match[2])
    if (!profile || (own !== 0 && uid !== own)) continue
    if (uid !== own) throw new Error('on macOS, upgrade as the account that runs the runtime')
    const loaded = fs.existsSync(launchAgentFile(profile))
    targets.push({ uid, user: account(uid).user, profile, pid: Number(match[1]), env: { ...process.env }, unit: loaded ? { manager: 'launchd', names: [launchdLabel(profile)] } : null })
  }
  return targets
}

export function findTargets(root: string): UpgradeTarget[] {
  return process.platform === 'linux' ? linuxTargets(root) : darwinTargets(root)
}

// ─── Upgrade ────────────────────────────────────────────────────────────────

export interface SessionCount { open: number; busy: number }

/** Everything that touches processes, so the sequence and the rollback can be tested without them. */
export interface UpgradeSystem {
  targets(root: string): UpgradeTarget[]
  /** Null when the runtime could not say. */
  sessions(root: string, target: UpgradeTarget): SessionCount | null
  stop(root: string, target: UpgradeTarget): Promise<void>
  start(root: string, target: UpgradeTarget): void
  /** Version of the running runtime, or null while it does not answer. */
  runningVersion(root: string, target: UpgradeTarget): string | null
  /** Copies the database, replacing this upgrade's earlier copy only once the new one is complete. Returns where it is. */
  backup(target: UpgradeTarget): string
  /** Either puts the copy back or throws. The database is not touched until the copy fits next to it. */
  restore(target: UpgradeTarget): void
  discardBackup(target: UpgradeTarget): void
  trial(stage: string): Promise<void>
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (pidAlive(pid)) {
    if (Date.now() > deadline) return false
    await sleep(100)
  }
  return true
}

function readJsonStatus(root: string, target: UpgradeTarget): { running?: boolean; version?: string; sessions?: SessionCount } | null {
  const { stdout } = agentkeeperd(root, target, ['status', '--json'])
  try { return JSON.parse(stdout.trim().split('\n').pop()!) as { running?: boolean; version?: string } } catch { return null }
}

// One folder per upgrade: a copy kept after a failed restore must survive the next attempt.
const BACKUP_DIR = `runtime/upgrade-backup-${Date.now()}`

/** Runs as the account itself, inside its own data folder. */
function databaseScript(target: UpgradeTarget, script: string): string {
  const dataDir = resolveInstance(target.profile, { env: target.env, home: target.env['HOME'] ?? account(target.uid).home }).dataDir
  const result = asAccount(target.uid, 'sh', ['-c', `set -e; umask 077; ${script}`, 'sh', dataDir, BACKUP_DIR], { timeoutMs: 600_000 })
  if (result.code !== 0) throw new Error(`could not copy ${target.user}'s database: ${[...new Set(result.stderr.trim().split('\n'))].join(', ')}`)
  return path.join(dataDir, BACKUP_DIR)
}

// The -shm file is only an index of the -wal, and SQLite rebuilds it. The
// final rename marks the copy as complete, also when there is no database yet.
const BACKUP = `mkdir -p "$1/runtime"; cd "$1"; rm -rf "$2.new"; mkdir "$2.new"; trap 'rm -rf "$2.new"' EXIT
for f in ${DATABASE} ${DATABASE}-wal; do if [ -f "$f" ]; then cp -p "$f" "$2.new/$f"; fi; done
rm -rf "$2"; mv "$2.new" "$2"`

const RESTORE = `cd "$1"; if [ ! -d "$2" ]; then echo "there is no complete copy in $1/$2" >&2; exit 1; fi
trap 'rm -f ${DATABASE}.restoring ${DATABASE}-wal.restoring' EXIT
rm -f ${DATABASE}.restoring ${DATABASE}-wal.restoring
for f in ${DATABASE} ${DATABASE}-wal; do if [ -f "$2/$f" ]; then cp -p "$2/$f" "$f.restoring"; fi; done
rm -f ${DATABASE}-wal ${DATABASE}-shm
if [ -f ${DATABASE}.restoring ]; then mv -f ${DATABASE}.restoring ${DATABASE}; else rm -f ${DATABASE}; fi
if [ -f ${DATABASE}-wal.restoring ]; then mv -f ${DATABASE}-wal.restoring ${DATABASE}-wal; fi`

export const realSystem: UpgradeSystem = {
  targets: findTargets,
  sessions: (root, target) => (target.pid === null ? { open: 0, busy: 0 } : readJsonStatus(root, target)?.sessions ?? null),
  async stop(root, target) {
    if (target.unit?.manager === 'launchd') asAccount(target.uid, 'launchctl', ['bootout', `gui/${target.uid}/${target.unit.names[0]}`])
    else if (target.unit) {
      const result = systemctl(target, ['stop', ...target.unit.names])
      if (result.code !== 0) throw new Error(`could not stop ${target.unit.names.join(' ')} for ${target.user}: ${result.stderr.trim()}`)
    }
    // It may have been replaced since we looked, for instance by a client that reconnected.
    for (const running of findTargets(root).filter((t) => t.uid === target.uid && t.profile === target.profile && t.pid !== null)) {
      const pid = running.pid!
      agentkeeperd(root, target, ['stop'])
      if (await waitForExit(pid, 1_000)) continue
      process.kill(pid, 'SIGTERM')
      if (await waitForExit(pid, 15_000)) continue
      process.kill(pid, 'SIGKILL')
      if (!await waitForExit(pid, 5_000)) throw new Error(`the runtime of ${target.user} (pid ${pid}) does not stop`)
    }
  },
  start(root, target) {
    let result: { code: number | null; stderr: string }
    if (target.unit?.manager === 'launchd') result = asAccount(target.uid, 'launchctl', ['bootstrap', `gui/${target.uid}`, launchAgentFile(target.profile)])
    else if (target.unit) {
      systemctl(target, ['reset-failed', ...target.unit.names])
      result = systemctl(target, ['start', ...target.unit.names])
    } else {
      result = agentkeeperd(root, target, ['start'])
      // Rolling back to a version without `start`: a bridge with nothing to say starts the runtime and leaves.
      if (result.code !== 0 && /unknown command/.test(result.stderr)) result = agentkeeperd(root, target, ['connect', '--stdio'])
    }
    if (result.code !== 0) throw new Error(`could not start the runtime of ${target.user}: ${result.stderr.trim()}`)
  },
  runningVersion: (root, target) => {
    const status = readJsonStatus(root, target)
    return status?.running ? status.version ?? null : null
  },
  backup: (target) => databaseScript(target, BACKUP),
  restore: (target) => { databaseScript(target, RESTORE) },
  discardBackup: (target) => { databaseScript(target, 'rm -rf "$1/$2"') },
  trial: trialRun,
}

export interface UpgradeOptions {
  tarball: string
  root: string
  sha256?: string
  /** Skips the question about open sessions and allows an older version. */
  yes?: boolean
  confirm?: (question: string) => Promise<boolean>
  log: (line: string) => void
  system?: UpgradeSystem
  healthTimeoutMs?: number
}

export class UpgradeDeclinedError extends Error {
  override name = 'UpgradeDeclinedError'
}

const sameAccount = (a: UpgradeTarget, b: UpgradeTarget) => a.uid === b.uid && a.profile === b.profile
/** A socket-only target has default variables, so a process of the same account can use another folder. */
const sameData = (a: UpgradeTarget, b: UpgradeTarget) => sameAccount(a, b) && [DATA_DIR_ENV, 'XDG_DATA_HOME', 'HOME'].every((name) => a.env[name] === b.env[name])
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const nameOf = (target: UpgradeTarget) => `${target.user}${target.profile === DEFAULT_PROFILE ? '' : ` (${target.profile})`}`

export async function upgradeInstall(options: UpgradeOptions): Promise<{ from: string; to: string }> {
  const { log } = options
  const system = options.system ?? realSystem
  let root: string
  try { root = fs.realpathSync(options.root) } catch { throw new Error(`there is no install at ${options.root}`) }
  const from = installedVersion(root)
  if (!from || !fs.existsSync(path.join(root, CLI_SCRIPT))) throw new Error(`${root} is not a packaged agentkeeperd install`)
  try { fs.accessSync(path.dirname(root), fs.constants.W_OK) } catch { throw new Error(`cannot replace ${root} as this user; run it with sudo`) }
  const held = upgradeHold(root)
  if (held) throw new Error(held)

  const stage = `${root}.new-${process.pid}`
  const previous = `${root}.previous-${process.pid}`
  const hold = () => fs.writeFileSync(holdFile(root), String(process.pid), { mode: 0o644 })
  const release = () => fs.rmSync(holdFile(root), { force: true })
  try {
    log(`checking ${path.basename(options.tarball)}`)
    const to = stageArchive(options.tarball, stage, options.sha256)
    if (compareVersions(to, from) < 0 && !options.yes) throw new UpgradeDeclinedError(`${to} is older than the installed ${from}, and an older runtime may refuse the newer database. Pass --yes to install it anyway.`)
    await system.trial(stage)
    log(`version ${to} starts on this machine`)

    let targets = system.targets(root)
    const blocked = targets.find((target) => target.unit?.manager === 'system' && selfUid() !== 0)
    if (blocked) throw new Error(`${blocked.unit!.names[0]} is managed by an administrator; run the upgrade with sudo`)
    let asking = false
    for (const target of targets.filter((t) => t.pid !== null)) {
      const sessions = system.sessions(stage, target)
      if (sessions && !sessions.open) continue
      asking = true
      log(sessions
        ? `warning: ${nameOf(target)} has ${sessions.open} open session(s), ${sessions.busy} of them working. They stop now and can be resumed afterwards.`
        : `warning: the runtime of ${nameOf(target)} did not say whether sessions are open. Any that are stop now and can be resumed afterwards.`)
    }
    if (asking && !options.yes) {
      if (!options.confirm) throw new UpgradeDeclinedError('sessions are open. Pass --yes to stop them and upgrade.')
      if (!await options.confirm(`Stop them and upgrade ${from} to ${to}?`)) throw new UpgradeDeclinedError('nothing was changed')
    }

    let swapped = false
    // From here on the new version can have changed any database it could reach.
    let released = false
    const backups: { target: UpgradeTarget; location: string }[] = []
    const backup = (target: UpgradeTarget) => {
      const location = system.backup(target)
      const existing = backups.find((entry) => sameData(entry.target, target))
      if (existing) existing.location = location
      else backups.push({ target, location })
    }
    const discard = (keep: (target: UpgradeTarget) => boolean = () => false) => {
      for (const { target } of backups) if (!keep(target)) try { system.discardBackup(target) } catch { /* harmless leftovers */ }
    }
    const waitUntilRunning = async (target: UpgradeTarget, version: string) => {
      if (target.pid === null) return
      const deadline = Date.now() + (options.healthTimeoutMs ?? 60_000)
      let running: string | null
      while ((running = system.runningVersion(root, target)) !== version) {
        if (Date.now() > deadline) throw new Error(`the runtime of ${nameOf(target)} ${running ? `still runs ${running}` : 'did not come back'}`)
        await sleep(500)
      }
      log(`${nameOf(target)}: running ${version}`)
    }
    hold()
    try {
      for (const target of targets) { log(`stopping ${nameOf(target)}`); await system.stop(root, target) }
      // Socket-only targets too: a client can start them on the new version before the others are healthy.
      for (const target of targets) backup(target)
      fs.renameSync(root, previous)
      try { fs.renameSync(stage, root) } catch (error) { fs.renameSync(previous, root); throw error }
      swapped = true
      // A client whose agentkeeperd predates the hold can have started the old
      // code again before the rename; it would keep running deleted files.
      for (const late of system.targets(root).filter((target) => target.pid !== null)) {
        await system.stop(root, late)
        if (!targets.some((target) => sameAccount(target, late))) targets = [...targets, late]
        // It wrote to its database after any copy made above.
        backup(late)
      }
      released = true
      release()
      for (const target of targets) system.start(root, target)
      for (const target of targets) await waitUntilRunning(target, to)
    } catch (error) {
      const original = messageOf(error)
      log(`upgrade failed: ${original}`)
      hold()
      const problems: string[] = []
      /** Accounts whose database may still be the new version's; the old one must not open it. */
      const unsafe: UpgradeTarget[] = []
      const isUnsafe = (target: UpgradeTarget) => unsafe.some((other) => sameAccount(other, target))
      const giveUp = (target: UpgradeTarget, reason: string) => {
        unsafe.push(target)
        const kept = backups.filter((entry) => sameAccount(entry.target, target)).map((entry) => entry.location)
        problems.push(`the database of ${nameOf(target)} was not put back (${reason}), so that runtime was not started; ${kept.length ? `its backup is in ${kept.join(' and ')}` : 'there is no backup of it'}`)
      }
      if (swapped) {
        log(`putting ${from} back`)
        for (const target of targets) {
          try { await system.stop(root, target) } catch (stopError) {
            // Replacing a database under a running process would corrupt it.
            if (released) giveUp(target, messageOf(stopError))
            else log(messageOf(stopError))
          }
        }
        if (released) {
          // An account that was idle until now can have connected to the new version meanwhile.
          let newcomers: UpgradeTarget[] = []
          try { newcomers = system.targets(root).filter((found) => found.pid !== null && !targets.some((target) => sameAccount(target, found))) } catch (e) { log(messageOf(e)) }
          for (const target of newcomers) {
            let reason = `it was first started during the upgrade, on ${to}`
            try { await system.stop(root, target) } catch (stopError) { reason += `; ${messageOf(stopError)}` }
            giveUp(target, reason)
          }
        }
        try {
          fs.renameSync(root, stage)
          try { fs.renameSync(previous, root) } catch (e) { fs.renameSync(stage, root); throw e }
        } catch (swapError) {
          throw new Error(`${original}. ${from} could not be put back (${messageOf(swapError)}); it is in ${previous}, and no runtime was started.${backups.map((entry) => ` The backup of ${nameOf(entry.target)} is in ${entry.location}.`).join('')}`)
        }
        if (released) {
          const stillRunning = [...unsafe]
          for (const { target } of backups) {
            if (stillRunning.some((other) => sameAccount(other, target))) continue
            try { system.restore(target) } catch (restoreError) { giveUp(target, messageOf(restoreError)) }
          }
        }
      }
      release()
      const started: UpgradeTarget[] = []
      for (const target of targets.filter((candidate) => !isUnsafe(candidate))) {
        try { system.start(root, target); started.push(target) } catch (startError) { problems.push(messageOf(startError)) }
      }
      for (const target of started) {
        try { await waitUntilRunning(target, from) } catch (healthError) { problems.push(messageOf(healthError)) }
      }
      discard(isUnsafe)
      if (problems.length) throw new Error(`${original}. ${from} is installed again, but ${problems.join('; ')}.`)
      throw new Error(`${original}. ${from} is installed and running again.`)
    }
    discard()
    fs.rmSync(previous, { recursive: true, force: true })
    return { from, to }
  } finally {
    release()
    fs.rmSync(stage, { recursive: true, force: true })
  }
}
