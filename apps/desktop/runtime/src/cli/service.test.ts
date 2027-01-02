import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveInstance } from '../instance'
import { adminEnable, adminList, enableOwnLinger, forceRestartService, installService, launchdPlist, serviceManagerAvailable, serviceState, systemdAdminTemplate, systemdUserUnits, validateUserName } from './service'

const launcher = { command: ['/opt/agentkeeper/bin/agentkeeperd'], env: {} }
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-svc-')); dirs.push(dir); return dir }

describe('service units', () => {
  it('socket-activates one runtime per profile in the user manager', () => {
    const units = systemdUserUnits(launcher)
    expect(units['agentkeeperd.socket']).toContain('ListenStream=%t/agentkeeper/default.sock')
    expect(units['agentkeeperd.socket']).toContain('SocketMode=0600')
    expect(units['agentkeeperd@.socket']).toContain('ListenStream=%t/agentkeeper/%i.sock')
    expect(units['agentkeeperd@.service']).toContain('ExecStart=/opt/agentkeeper/bin/agentkeeperd run --profile %i')
  })

  it('runs the admin template as the instance user', () => {
    const unit = systemdAdminTemplate({ command: ['/opt/agent keeper/bin/agentkeeperd'], env: { A: 'b c' } })
    expect(unit).toContain('User=%i')
    expect(unit).toContain('ExecStart="/opt/agent keeper/bin/agentkeeperd" run')
    expect(unit).toContain('Environment="A=b c"')
  })

  it('writes a LaunchAgent that logs to the runtime folder', () => {
    const paths = resolveInstance('work', { platform: 'darwin', env: {}, home: '/Users/a' })
    const plist = launchdPlist(launcher, paths)
    expect(plist).toContain('<string>com.agentkeeper.agentkeeperd.work</string>')
    expect(plist).toContain('<string>--profile</string>')
    expect(plist).toContain(paths.logFile)
  })

  it('installs user units and enables the profile', () => {
    const home = temp()
    const calls: string[] = []
    const paths = resolveInstance('work', { platform: 'linux', env: {}, home })
    const prev = process.env['XDG_CONFIG_HOME']
    delete process.env['XDG_CONFIG_HOME']
    try {
      installService({ launcher, paths, platform: 'linux', home, run: (command, args) => { calls.push([command, ...args].join(' ')); return '' } })
    } finally { if (prev !== undefined) process.env['XDG_CONFIG_HOME'] = prev }
    expect(fs.existsSync(path.join(home, '.config/systemd/user/agentkeeperd@.socket'))).toBe(true)
    expect(calls).toContain('systemctl --user enable --now agentkeeperd@work.socket')
  })

  it('enables a user through systemd and lists from systemd only', () => {
    const unitDir = temp()
    const calls: string[] = []
    adminEnable({ launcher, unitDir, run: (command, args) => { calls.push([command, ...args].join(' ')); return '' } }, 'alice', { linger: true })
    expect(calls).toEqual(['systemctl daemon-reload', 'id -u alice', 'loginctl enable-linger alice', 'systemctl enable --now agentkeeperd@alice.service'])
    const list = adminList({ unitDir, run: (_command, args) => args[0] === 'list-units'
      ? 'agentkeeperd@alice.service loaded active running AgentKeeper runtime for alice\n'
      : 'agentkeeperd@alice.service enabled enabled\nagentkeeperd@bob.service disabled enabled\n' })
    expect(list).toEqual([
      { user: 'alice', enabled: true, active: 'active/running' },
      { user: 'bob', enabled: false, active: 'inactive' },
    ])
    expect(() => validateUserName('alice; rm -rf /')).toThrow()
  })

  it('tells who runs the service and when it starts', () => {
    const home = temp(), unitDir = temp(), lingerDir = temp()
    const context = { platform: 'linux' as const, home, user: 'alice', unitDir, lingerDir }
    const paths = resolveInstance(null, { platform: 'linux', env: {}, home })
    const work = resolveInstance('work', { platform: 'linux', env: {}, home })
    const prev = process.env['XDG_CONFIG_HOME']
    delete process.env['XDG_CONFIG_HOME']
    try {
      expect(serviceState(paths, context)).toEqual({ kind: 'none', starts: null })
      installService({ launcher, paths, platform: 'linux', home, run: () => '' })
      expect(serviceState(paths, context)).toEqual({ kind: 'user', starts: 'login' })
      fs.writeFileSync(path.join(lingerDir, 'alice'), '')
      expect(serviceState(paths, context)).toEqual({ kind: 'user', starts: 'boot' })
      fs.mkdirSync(path.join(unitDir, 'multi-user.target.wants'))
      fs.symlinkSync('/nowhere/agentkeeperd@.service', path.join(unitDir, 'multi-user.target.wants', 'agentkeeperd@alice.service'))
      expect(serviceState(paths, context)).toEqual({ kind: 'admin', starts: 'boot' })
      // The admin template only runs the default profile.
      expect(serviceState(work, context).kind).not.toBe('admin')
    } finally { if (prev !== undefined) process.env['XDG_CONFIG_HOME'] = prev }
  })

  it('reports a missing service manager and a refused linger instead of throwing', () => {
    const refuse = () => { throw new Error('no bus') }
    expect(serviceManagerAvailable('linux', refuse)).toBe(false)
    expect(serviceManagerAvailable('linux', () => '')).toBe(true)
    expect(enableOwnLinger(refuse)).toBe(false)
    const calls: string[] = []
    const run = (command: string, args: string[]) => { calls.push([command, ...args].join(' ')); return '' }
    expect(enableOwnLinger(run)).toBe(true)
    forceRestartService(resolveInstance('work', { platform: 'linux', env: {}, home: '/home/a' }), 'linux', run)
    // Never asks for a password in the middle of another command.
    expect(calls).toEqual(['loginctl --no-ask-password enable-linger', 'systemctl --user restart agentkeeperd@work.service'])
  })
})
