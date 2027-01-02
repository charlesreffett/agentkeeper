import { describe, expect, it } from 'vitest'
import type { ServiceState } from '@agentkeeper/runtime'
import { IPC_CHANNELS, type RemoteAccessState, type RemoteDevice, type RemoteEndpointSettings } from '../../shared/ipc-contract'
import { formatRelayLink } from '../../shared/relay-link'
import { approveStop, nextEndpoint, readChoices, upCommand, type UpHost } from './cli-up'

const LINK = formatRelayLink({ domain: 'relay.example.com', port: 443, fingerprint: 'a'.repeat(64), key: 'k'.repeat(43) })
const off: RemoteEndpointSettings = { enabled: false, port: 57372, mode: 'lan', lanAddress: '', tls: { kind: 'none' }, trustedProxies: [], allowedHosts: [] }
const lan: RemoteEndpointSettings = { ...off, enabled: true, tls: { kind: 'self-signed' } }
const loopback: RemoteEndpointSettings = { ...lan, mode: 'loopback' }
const flags = (entries: Record<string, string | true>) => new Map(Object.entries(entries))
const none = { before: false, after: false }

describe('nextEndpoint', () => {
  it('opens only what was chosen, always encrypted', () => {
    expect(nextEndpoint(off, true, none)).toEqual(lan)
    expect(nextEndpoint(off, undefined, { before: false, after: true })).toEqual(loopback)
    expect(nextEndpoint(off, undefined, none)).toBeNull()
  })

  it('closes the network but keeps what a relay needs', () => {
    expect(nextEndpoint(lan, false, { before: true, after: true })).toEqual(loopback)
    expect(nextEndpoint(lan, false, none)).toEqual({ ...lan, enabled: false })
    expect(nextEndpoint(loopback, undefined, { before: true, after: false })).toEqual({ ...loopback, enabled: false })
  })

  it('leaves settings alone that somebody made on purpose', () => {
    const custom: RemoteEndpointSettings = { ...lan, port: 9000, lanAddress: '10.0.0.2', tls: { kind: 'user', certPath: '/c', keyPath: '/k' } }
    expect(nextEndpoint(custom, true, none)).toBeNull()
    expect(nextEndpoint(loopback, false, none)).toBeNull()
    expect(nextEndpoint({ ...lan, mode: 'proxy' }, false, none)).toBeNull()
    expect(() => nextEndpoint({ ...lan, mode: 'proxy' }, true, none)).toThrow('reverse proxy')
  })
})

describe('readChoices', () => {
  it('reads each way separately and refuses contradictions', () => {
    expect(readChoices(flags({}))).toEqual({})
    expect(readChoices(flags({ 'no-lan': true, relay: LINK }))).toEqual({ lan: false, relay: LINK })
    expect(readChoices(flags({ 'no-relay': true }))).toEqual({ relay: null })
    expect(() => readChoices(flags({ lan: true, 'no-lan': true }))).toThrow('either')
    expect(() => readChoices(flags({ relay: true }))).toThrow('whole link')
    expect(() => readChoices(flags({ relay: 'https://relay.example.com' }))).toThrow('whole link')
  })
})

describe('approveStop', () => {
  const out = () => {}
  it('interrupts sessions only with consent', async () => {
    expect(await approveStop({ sessions: { open: 0, busy: 0 }, yes: false, ask: null, out })).toBe(true)
    await expect(approveStop({ sessions: { open: 1, busy: 0 }, yes: false, ask: null, out })).rejects.toThrow('--yes')
    await expect(approveStop({ sessions: null, yes: false, ask: null, out })).rejects.toThrow('--yes')
    expect(await approveStop({ sessions: { open: 1, busy: 1 }, yes: false, ask: async () => '', out })).toBe(false)
    expect(await approveStop({ sessions: { open: 1, busy: 1 }, yes: true, ask: null, out })).toBe(true)
  })
})

describe('agentkeeperd up', () => {
  function setup(options: { answers?: string[]; service?: ServiceState['kind']; running?: boolean; desktop?: boolean; open?: number; canInstall?: boolean; mobile?: RemoteEndpointSettings; linger?: boolean } = {}) {
    const log: string[] = []
    let text = ''
    let kind = options.service ?? 'none'
    let running = options.running ?? false
    let mobile = options.mobile ?? off
    let relay: RemoteAccessState['relay'] = null
    const state = () => ({
      mobile: { state: mobile.enabled ? 'needs-token' : 'off', urls: [], error: null }, relay, settings: { mobile }, plainHttpAllowed: options.desktop ?? false,
    }) as unknown as RemoteAccessState
    const host: UpHost = {
      profile: 'default',
      ask: options.answers ? async () => { if (!options.answers!.length) throw new Error('asked too much'); return options.answers!.shift()! } : null,
      out: (line) => { text += line },
      running: () => running,
      start: async () => { log.push('start'); running = true },
      stop: async () => { log.push('stop'); running = false; return true },
      sessions: async () => ({ open: options.open ?? 0, busy: 0 }),
      service: () => ({ kind, starts: kind === 'none' ? null : 'login' }),
      canInstall: () => options.canInstall ?? true,
      install: () => { log.push('install'); kind = 'user' },
      linger: () => options.linger ?? true,
      call: (async (channel: string, ...params: unknown[]) => {
        if (channel === IPC_CHANNELS.remoteListDevices) return [] as RemoteDevice[]
        if (channel === IPC_CHANNELS.remoteSetRelay) {
          log.push(params[0] ? 'relay on' : 'relay off')
          relay = params[0] ? { domain: 'relay.example.com', url: '', state: 'waiting', error: null } : null
        }
        if (channel === IPC_CHANNELS.remoteConfigure) { mobile = params[1] as RemoteEndpointSettings; log.push(`endpoint ${mobile.enabled ? mobile.mode : 'off'}`) }
        return state()
      }) as UpHost['call'],
    }
    return { log, text: () => text, up: (entries: Record<string, string | true> = {}) => upCommand({ command: ['up'], flags: flags(entries) }, host) }
  }

  it('asks, sets up what was chosen, and leaves pairing to its own command', async () => {
    const t = setup({ answers: ['', 'nonsense', LINK] })
    await t.up()
    expect(t.log).toEqual(['install', 'start', 'relay on', 'endpoint loopback'])
    expect(t.text()).toContain('not a relay link')
    expect(t.text()).toContain('Next: "agentkeeperd pair"')
    expect(t.text()).not.toContain('k'.repeat(43))
  })

  it('opens nothing with --yes alone', async () => {
    const t = setup()
    await t.up({ yes: true })
    expect(t.log).toEqual(['install', 'start'])
    expect(t.text()).toContain('Only SSH')
  })

  it('changes nothing when it can neither ask nor was told', async () => {
    const t = setup()
    await expect(t.up()).rejects.toThrow('no terminal')
    await expect(t.up({ relay: 'bad', yes: true })).rejects.toThrow('whole link')
    expect(t.log).toEqual([])
  })

  it('moves a running runtime under the service only when sessions may stop', async () => {
    const idle = setup({ running: true })
    await idle.up({ lan: true })
    expect(idle.log).toEqual(['stop', 'install', 'start', 'endpoint lan'])
    const open = setup({ running: true, open: 2 })
    await expect(open.up({ lan: true })).rejects.toThrow('--yes')
    expect(open.log).toEqual([])
    const declined = setup({ running: true, open: 2, answers: ['n', '', ''] })
    await declined.up()
    expect(declined.log).toEqual(['start'])
  })

  it('installs no service for the desktop app or without a service manager', async () => {
    const desktop = setup({ running: true, desktop: true })
    await desktop.up({ lan: true })
    expect(desktop.log).toEqual(['endpoint lan'])
    const container = setup({ canInstall: false })
    await container.up({ lan: true })
    expect(container.log).toEqual(['start', 'endpoint lan'])
    expect(container.text()).toContain('No service can be installed')
  })

  it('leaves a service alone that an administrator runs', async () => {
    const t = setup({ service: 'admin', running: true })
    await t.up({ lan: true })
    expect(t.log).toEqual(['endpoint lan'])
    await expect(setup({ service: 'admin' }).up({ lan: true })).rejects.toThrow('administrator')
  })

  it('says how to outlive a logout when it may not arrange it', async () => {
    const t = setup({ linger: false })
    await t.up({ yes: true })
    expect(t.text()).toContain('sudo loginctl enable-linger')
  })
})
