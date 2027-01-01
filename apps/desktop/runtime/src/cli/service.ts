import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_PROFILE, type InstancePaths } from '../instance'

/** How to start agentkeeperd again from a unit file. */
export interface Launcher {
  /** Absolute program plus leading arguments, e.g. ['/opt/agentkeeper/bin/agentkeeperd']. */
  command: string[]
  /** Extra environment the program needs (ELECTRON_RUN_AS_NODE for an Electron binary). */
  env: Record<string, string>
}

export type Runner = (command: string, args: string[]) => string

export const defaultRunner: Runner = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function quoteSystemd(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `"${word.replace(/(["\\])/g, '\\$1')}"`
}

function environmentLines(env: Record<string, string>): string[] {
  return Object.entries(env).map(([key, value]) => `Environment=${quoteSystemd(`${key}=${value}`)}`)
}

// ─── systemd (Linux) ────────────────────────────────────────────────────────

export function userUnitName(profile: string): { service: string; socket: string } {
  return profile === DEFAULT_PROFILE
    ? { service: 'agentkeeperd.service', socket: 'agentkeeperd.socket' }
    : { service: `agentkeeperd@${profile}.service`, socket: `agentkeeperd@${profile}.socket` }
}

/**
 * Per-user units. The socket unit owns the listening socket (0600 in a 0700
 * directory under $XDG_RUNTIME_DIR), so the first `connect` starts the
 * runtime; the template pair serves named profiles.
 */
export function systemdUserUnits(launcher: Launcher): Record<string, string> {
  const exec = launcher.command.map(quoteSystemd).join(' ')
  const service = (profileArg: string, description: string) => [
    '[Unit]',
    `Description=${description}`,
    'Documentation=https://github.com/charlesreffett/agentkeeper/blob/main/docs/runtime/running-a-server.md',
    '',
    '[Service]',
    'Type=simple',
    `ExecStart=${exec} run${profileArg}`,
    ...environmentLines(launcher.env),
    'Restart=on-failure',
    'RestartSec=2',
    // Harnesses and project actions run as children; stop them with the runtime.
    'KillMode=mixed',
    'TimeoutStopSec=15',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
  const socket = (name: string, description: string) => [
    '[Unit]',
    `Description=${description}`,
    '',
    '[Socket]',
    `ListenStream=%t/agentkeeper/${name}.sock`,
    'SocketMode=0600',
    'DirectoryMode=0700',
    '',
    '[Install]',
    'WantedBy=sockets.target',
    '',
  ].join('\n')
  return {
    'agentkeeperd.service': service('', 'AgentKeeper runtime'),
    'agentkeeperd.socket': socket('default', 'AgentKeeper runtime socket'),
    'agentkeeperd@.service': service(' --profile %i', 'AgentKeeper runtime (profile %i)'),
    'agentkeeperd@.socket': socket('%i', 'AgentKeeper runtime socket (profile %i)'),
  }
}

/** System template for `admin enable <user>`: one runtime per account, started at boot. */
export function systemdAdminTemplate(launcher: Launcher): string {
  const exec = launcher.command.map(quoteSystemd).join(' ')
  return [
    '[Unit]',
    'Description=AgentKeeper runtime for %i',
    'After=network-online.target',
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=simple',
    'User=%i',
    // systemd sets HOME, USER, and SHELL for User=; a login shell's profile is not read.
    'WorkingDirectory=~',
    `ExecStart=${exec} run`,
    ...environmentLines(launcher.env),
    'Restart=on-failure',
    'RestartSec=2',
    'KillMode=mixed',
    'TimeoutStopSec=15',
    'NoNewPrivileges=yes',
    'PrivateTmp=yes',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n')
}

export function userUnitDir(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env['XDG_CONFIG_HOME'] || path.join(home, '.config'), 'systemd', 'user')
}

export const ADMIN_UNIT_DIR = '/etc/systemd/system'
export const ADMIN_TEMPLATE = 'agentkeeperd@.service'

// ─── launchd (macOS) ────────────────────────────────────────────────────────

export function launchdLabel(profile: string): string {
  return profile === DEFAULT_PROFILE ? 'com.agentkeeper.agentkeeperd' : `com.agentkeeper.agentkeeperd.${profile}`
}

function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function launchdPlist(launcher: Launcher, paths: InstancePaths): string {
  const args = [...launcher.command, 'run', ...(paths.profile === DEFAULT_PROFILE ? [] : ['--profile', paths.profile])]
  const env = Object.entries(launcher.env)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key><string>${launchdLabel(paths.profile)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...args.map((arg) => `    <string>${xml(arg)}</string>`),
    '  </array>',
    ...(env.length ? ['  <key>EnvironmentVariables</key>', '  <dict>', ...env.map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`), '  </dict>'] : []),
    '  <key>RunAtLoad</key><true/>',
    '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
    `  <key>StandardOutPath</key><string>${xml(paths.logFile)}</string>`,
    `  <key>StandardErrorPath</key><string>${xml(paths.logFile)}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

export function launchAgentFile(profile: string, home = os.homedir()): string {
  return path.join(home, 'Library', 'LaunchAgents', `${launchdLabel(profile)}.plist`)
}

// ─── Commands ───────────────────────────────────────────────────────────────

export interface ServiceContext {
  launcher: Launcher
  paths: InstancePaths
  platform?: NodeJS.Platform
  run?: Runner
  home?: string
  log?: (line: string) => void
}

function writeIfChanged(file: string, content: string): boolean {
  try { if (fs.readFileSync(file, 'utf8') === content) return false } catch { /* new file */ }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, { mode: 0o644 })
  return true
}

/** True when this account has a service unit for the profile, so `connect` should start it through the service manager. */
export function serviceInstalled(paths: InstancePaths, platform: NodeJS.Platform = process.platform, home = os.homedir()): boolean {
  if (platform === 'linux') return fs.existsSync(path.join(userUnitDir(home), userUnitName(paths.profile).socket))
  if (platform === 'darwin') return fs.existsSync(launchAgentFile(paths.profile, home))
  return false
}

export const LINGER_DIR = '/var/lib/systemd/linger'

export interface ServiceState {
  /** `admin` is the system template that root manages. */
  kind: 'none' | 'user' | 'admin'
  /** When the service manager starts it without anyone connecting; `login` also means it stops at logout. */
  starts: 'boot' | 'login' | null
}

export interface ServiceStateContext {
  platform?: NodeJS.Platform
  home?: string
  user?: string
  unitDir?: string
  lingerDir?: string
}

export function serviceState(paths: InstancePaths, context: ServiceStateContext = {}): ServiceState {
  const platform = context.platform ?? process.platform
  const user = context.user ?? os.userInfo().username
  if (platform === 'linux' && paths.profile === DEFAULT_PROFILE) {
    try {
      // The link points into a folder that may be unreadable here, so only the link counts.
      fs.lstatSync(path.join(context.unitDir ?? ADMIN_UNIT_DIR, 'multi-user.target.wants', `agentkeeperd@${user}.service`))
      return { kind: 'admin', starts: 'boot' }
    } catch { /* not managed by root */ }
  }
  if (!serviceInstalled(paths, platform, context.home)) return { kind: 'none', starts: null }
  const lingers = platform === 'linux' && fs.existsSync(path.join(context.lingerDir ?? LINGER_DIR, user))
  return { kind: 'user', starts: lingers ? 'boot' : 'login' }
}

/** Containers and some SSH logins have no service manager for the account. */
export function serviceManagerAvailable(platform: NodeJS.Platform = process.platform, run: Runner = defaultRunner): boolean {
  try {
    if (platform === 'linux') run('systemctl', ['--user', 'show-environment'])
    else if (platform === 'darwin') run('launchctl', ['print', `gui/${process.getuid!()}`])
    else return false
    return true
  } catch {
    return false
  }
}

/** Lets this account's own services outlive its logins. False when the system wants an administrator for that. */
export function enableOwnLinger(run: Runner = defaultRunner): boolean {
  try { run('loginctl', ['--no-ask-password', 'enable-linger']); return true } catch { return false }
}

/** For a runtime that does not answer; one that does is asked to stop first. */
export function forceRestartService(paths: InstancePaths, platform: NodeJS.Platform = process.platform, run: Runner = defaultRunner): void {
  if (platform === 'linux') run('systemctl', ['--user', 'restart', userUnitName(paths.profile).service])
  else if (platform === 'darwin') run('launchctl', ['kickstart', '-k', `gui/${process.getuid!()}/${launchdLabel(paths.profile)}`])
}

export function startInstalledService(paths: InstancePaths, platform: NodeJS.Platform = process.platform, run: Runner = defaultRunner): void {
  if (platform === 'linux') run('systemctl', ['--user', 'start', userUnitName(paths.profile).socket, userUnitName(paths.profile).service])
  else if (platform === 'darwin') run('launchctl', ['kickstart', `gui/${process.getuid!()}/${launchdLabel(paths.profile)}`])
}

export function installService(context: ServiceContext): string[] {
  const { launcher, paths } = context
  const platform = context.platform ?? process.platform
  const run = context.run ?? defaultRunner
  const log = context.log ?? (() => {})
  if (platform === 'linux') {
    const dir = userUnitDir(context.home)
    for (const [name, content] of Object.entries(systemdUserUnits(launcher))) {
      if (writeIfChanged(path.join(dir, name), content)) log(`wrote ${path.join(dir, name)}`)
    }
    const unit = userUnitName(paths.profile)
    run('systemctl', ['--user', 'daemon-reload'])
    run('systemctl', ['--user', 'enable', '--now', unit.socket])
    // Started now as well, so `status` answers before the first client connects.
    run('systemctl', ['--user', 'enable', unit.service])
    run('systemctl', ['--user', 'start', unit.service])
    return [unit.socket, unit.service]
  }
  if (platform === 'darwin') {
    const file = launchAgentFile(paths.profile, context.home)
    fs.mkdirSync(paths.runtimeDir, { recursive: true, mode: 0o700 })
    writeIfChanged(file, launchdPlist(launcher, paths))
    log(`wrote ${file}`)
    const domain = `gui/${process.getuid!()}`
    try { run('launchctl', ['bootout', `${domain}/${launchdLabel(paths.profile)}`]) } catch { /* was not loaded */ }
    run('launchctl', ['bootstrap', domain, file])
    return [launchdLabel(paths.profile)]
  }
  throw new Error(`agentkeeperd service is not supported on ${platform}`)
}

export function uninstallService(context: Omit<ServiceContext, 'launcher'>): void {
  const { paths } = context
  const platform = context.platform ?? process.platform
  const run = context.run ?? defaultRunner
  if (platform === 'linux') {
    const unit = userUnitName(paths.profile)
    try { run('systemctl', ['--user', 'disable', '--now', unit.socket, unit.service]) } catch { /* not enabled */ }
    // The shared templates stay while another profile still uses them.
    const dir = userUnitDir(context.home)
    if (paths.profile === DEFAULT_PROFILE) {
      fs.rmSync(path.join(dir, 'agentkeeperd.service'), { force: true })
      fs.rmSync(path.join(dir, 'agentkeeperd.socket'), { force: true })
    }
    run('systemctl', ['--user', 'daemon-reload'])
    return
  }
  if (platform === 'darwin') {
    try { run('launchctl', ['bootout', `gui/${process.getuid!()}/${launchdLabel(paths.profile)}`]) } catch { /* not loaded */ }
    fs.rmSync(launchAgentFile(paths.profile, context.home), { force: true })
    return
  }
  throw new Error(`agentkeeperd service is not supported on ${platform}`)
}

export function serviceStatus(context: Omit<ServiceContext, 'launcher'>): string {
  const platform = context.platform ?? process.platform
  const run = context.run ?? defaultRunner
  const tolerant = (command: string, args: string[]) => {
    try { return run(command, args) } catch (error) { return String((error as { stdout?: string }).stdout ?? (error as Error).message) }
  }
  if (platform === 'linux') {
    const unit = userUnitName(context.paths.profile)
    return tolerant('systemctl', ['--user', 'status', '--no-pager', '--lines=5', unit.socket, unit.service])
  }
  if (platform === 'darwin') return tolerant('launchctl', ['print', `gui/${process.getuid!()}/${launchdLabel(context.paths.profile)}`])
  throw new Error(`agentkeeperd service is not supported on ${platform}`)
}

// ─── admin (root) ───────────────────────────────────────────────────────────

const USER_NAME = /^[a-z_][a-z0-9_-]{0,31}\$?$/

export function validateUserName(user: string): string {
  if (!USER_NAME.test(user)) throw new Error(`Invalid user name "${user}"`)
  return user
}

export interface AdminContext {
  launcher: Launcher
  run?: Runner
  unitDir?: string
  log?: (line: string) => void
}

export function adminEnable(context: AdminContext, user: string, options: { linger?: boolean } = {}): void {
  validateUserName(user)
  const run = context.run ?? defaultRunner
  const dir = context.unitDir ?? ADMIN_UNIT_DIR
  if (writeIfChanged(path.join(dir, ADMIN_TEMPLATE), systemdAdminTemplate(context.launcher))) {
    context.log?.(`wrote ${path.join(dir, ADMIN_TEMPLATE)}`)
    run('systemctl', ['daemon-reload'])
  }
  run('id', ['-u', user])
  if (options.linger) run('loginctl', ['enable-linger', user])
  run('systemctl', ['enable', '--now', `agentkeeperd@${user}.service`])
}

export function adminDisable(context: Omit<AdminContext, 'launcher'>, user: string, options: { linger?: boolean } = {}): void {
  validateUserName(user)
  const run = context.run ?? defaultRunner
  run('systemctl', ['disable', '--now', `agentkeeperd@${user}.service`])
  if (options.linger) run('loginctl', ['disable-linger', user])
}

export interface AdminEntry { user: string; enabled: boolean; active: string }

/** Derived from systemd; AgentKeeper keeps no list of its own. */
export function adminList(context: Omit<AdminContext, 'launcher'>): AdminEntry[] {
  const run = context.run ?? defaultRunner
  const entries = new Map<string, AdminEntry>()
  const safe = (args: string[]) => { try { return run('systemctl', args) } catch (error) { return String((error as { stdout?: string }).stdout ?? '') } }
  for (const line of safe(['list-units', '--all', '--no-legend', '--plain', 'agentkeeperd@*.service']).split('\n')) {
    const match = /^\s*agentkeeperd@([^.\s]+)\.service\s+\S+\s+(\S+)\s+(\S+)/.exec(line)
    if (match) entries.set(match[1]!, { user: match[1]!, enabled: false, active: `${match[2]}/${match[3]}` })
  }
  for (const line of safe(['list-unit-files', '--no-legend', '--plain', 'agentkeeperd@*.service']).split('\n')) {
    const match = /^\s*agentkeeperd@([^.\s]+)\.service\s+(\S+)/.exec(line)
    if (!match) continue
    const entry = entries.get(match[1]!) ?? { user: match[1]!, enabled: false, active: 'inactive' }
    entry.enabled = match[2] === 'enabled'
    entries.set(match[1]!, entry)
  }
  // Instances that are enabled but were never started show up only as symlinks.
  const wants = path.join(context.unitDir ?? ADMIN_UNIT_DIR, 'multi-user.target.wants')
  try {
    for (const file of fs.readdirSync(wants)) {
      const match = /^agentkeeperd@(.+)\.service$/.exec(file)
      if (!match) continue
      const entry = entries.get(match[1]!) ?? { user: match[1]!, enabled: true, active: 'inactive' }
      entry.enabled = true
      entries.set(match[1]!, entry)
    }
  } catch { /* no wants directory */ }
  return [...entries.values()].sort((a, b) => a.user.localeCompare(b.user))
}
