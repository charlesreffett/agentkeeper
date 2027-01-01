import type { ServiceState, SessionCount } from '@agentkeeper/runtime'
import { IPC_CHANNELS, type RemoteAccessState, type RemoteDevice, type RemoteEndpointSettings } from '../../shared/ipc-contract'
import { parseRelayLink } from '../../shared/relay-link'
import type { CliArgs } from './cli-devices'

// i18n-ignore: operator CLI output
export const UP_USAGE = `  up [--lan|--no-lan] [--relay LINK|--no-relay] [--yes] [--profile P]
                                        Keep the runtime running as a service and choose how devices reach it;
                                        without options it asks. --yes asks nothing and opens nothing by itself`

type Ask = (question: string) => Promise<string>
type Call = <T>(channel: string, ...params: unknown[]) => Promise<T>

export interface UpHost {
  profile: string
  /** Null without a terminal. */
  ask: Ask | null
  out(text: string): void
  running(): boolean
  start(): Promise<void>
  stop(): Promise<boolean>
  sessions(): Promise<SessionCount | null>
  service(): ServiceState
  canInstall(): boolean
  install(): void
  /** False when only an administrator may let services outlive a login. */
  linger(): boolean
  call: Call
}

export interface AccessSummary {
  network: { enabled: boolean; mode: RemoteEndpointSettings['mode']; port: number; state: string; urls: string[]; error: string | null }
  /** Null without one; absent on runtimes that cannot use one. */
  relay?: RemoteAccessState['relay']
  devices: { paired: number; connected: number }
  /** The desktop app started this runtime. */
  desktop: boolean
}

const summarize = (state: RemoteAccessState, devices: RemoteDevice[]): AccessSummary => ({
  network: {
    enabled: state.settings.mobile.enabled,
    mode: state.settings.mobile.mode,
    port: state.settings.mobile.port,
    state: state.mobile.state,
    urls: state.mobile.urls,
    error: state.mobile.error,
  },
  ...(state.relay === undefined ? {} : { relay: state.relay }),
  devices: { paired: devices.length, connected: devices.filter((device) => device.connected).length },
  desktop: state.plainHttpAllowed,
})

/** Null when the runtime is too old to say. */
export async function readAccess(call: Call): Promise<AccessSummary | null> {
  try {
    const [state, devices] = await Promise.all([
      call<RemoteAccessState>(IPC_CHANNELS.remoteGetState),
      call<RemoteDevice[]>(IPC_CHANNELS.remoteListDevices),
    ])
    return summarize(state, devices)
  } catch {
    return null
  }
}

export function formatService(service: ServiceState, access: AccessSummary | null = null): string {
  const text = service.kind === 'admin' ? 'run by an administrator, starts at boot' // i18n-ignore: operator CLI output
    : service.kind === 'user' ? (service.starts === 'boot' ? 'installed, starts at boot' : 'installed, starts when you log in and stops when you log out') // i18n-ignore: operator CLI output
      : access?.desktop ? 'none, the desktop app runs it' // i18n-ignore: operator CLI output
        : 'not installed' // i18n-ignore: operator CLI output
  return `service:   ${text}`
}

function networkText({ enabled, mode, port, state, urls, error }: AccessSummary['network']): string {
  if (!enabled) return 'off'
  const where = mode === 'lan' ? 'on' : mode === 'proxy' ? 'behind a reverse proxy' : 'this machine only' // i18n-ignore: operator CLI output
  if (state === 'error') return `${where}, but not working: ${error ?? 'unknown error'}` // i18n-ignore: operator CLI output
  if (state === 'needs-token') return `${where}, port ${port} opens when you pair a device` // i18n-ignore: operator CLI output
  return urls[0] ? `${where}, ${urls[0]}` : where
}

export function formatAccess(access: AccessSummary | null): string[] {
  if (!access) return []
  const { relay, devices } = access
  return [
    `network:   ${networkText(access.network)}`,
    ...(relay === undefined ? [] : [`relay:     ${!relay ? 'none' : relay.error ? `${relay.domain}, but not working: ${relay.error}` : `${relay.domain}, ${relay.state === 'waiting' ? 'connects when you pair a device' : relay.state}`}`]), // i18n-ignore: operator CLI output
    `devices:   ${devices.paired} paired, ${devices.connected} connected`, // i18n-ignore: operator CLI output
  ]
}

/** Whether sessions may be interrupted now. Throws when there is nobody to ask. */
export async function approveStop({ sessions, yes, ask, out }: { sessions: SessionCount | null; yes: boolean; ask: Ask | null; out(text: string): void }): Promise<boolean> {
  if (sessions && !sessions.open) return true
  out(sessions
    ? `The runtime has ${sessions.open} open session(s), ${sessions.busy} of them working. A restart stops them; they can be resumed afterwards.\n` // i18n-ignore: operator CLI output
    : 'The runtime did not say whether sessions are open. A restart stops any that are; they can be resumed afterwards.\n') // i18n-ignore: operator CLI output
  if (yes) return true
  if (!ask) throw new Error('pass --yes to restart it anyway')
  return /^y(es)?$/i.test(await ask('Restart it now? [y/N] ')) // i18n-ignore: operator CLI output
}

export interface Choices {
  /** Undefined leaves the setting as it is. */
  lan?: boolean
  /** Null stops using a relay. */
  relay?: string | null
}

export function readChoices(flags: CliArgs['flags']): Choices {
  for (const name of ['lan', 'relay']) {
    if (flags.has(name) && flags.has(`no-${name}`)) throw new Error(`choose either --${name} or --no-${name}`) // i18n-ignore: operator CLI output
  }
  const relay = flags.get('relay')
  if (relay !== undefined && (relay === true || !parseRelayLink(relay))) throw new Error('--relay needs the whole link that the relay printed, in quotes')
  return {
    ...(flags.has('lan') ? { lan: true } : flags.has('no-lan') ? { lan: false } : {}),
    ...(typeof relay === 'string' ? { relay } : flags.has('no-relay') ? { relay: null } : {}),
  }
}

/** The endpoint settings that fit the choices, or null when nothing has to change. */
export function nextEndpoint(current: RemoteEndpointSettings, lan: boolean | undefined, relay: { before: boolean; after: boolean }): RemoteEndpointSettings | null {
  if (current.enabled && current.mode === 'proxy') {
    if (lan) throw new Error('this runtime is set up behind a reverse proxy; change that in the desktop app under Sharing & access') // i18n-ignore: operator CLI output
    return null
  }
  const wasLan = current.enabled && current.mode === 'lan'
  const on = (mode: RemoteEndpointSettings['mode']): RemoteEndpointSettings => ({
    ...current, enabled: true, mode, tls: current.tls.kind === 'none' ? { kind: 'self-signed' } : current.tls,
  })
  if (lan ?? wasLan) return wasLan ? null : on('lan')
  // The relay hands connections to this endpoint, so it has to run without being open to the network.
  if (relay.after) return current.enabled && current.mode === 'loopback' ? null : on('loopback')
  // Somebody chose "this machine only" on purpose if no relay needed it.
  if (!current.enabled || (current.mode === 'loopback' && !relay.before)) return null
  return { ...current, enabled: false }
}

async function askChoices(ask: Ask, out: UpHost['out'], access: AccessSummary): Promise<Choices> {
  const choices: Choices = {}
  out('\nSSH logins work either way. Devices that connect without SSH must be paired first, and their traffic is encrypted.\n') // i18n-ignore: operator CLI output
  const { enabled, mode } = access.network
  if (!(enabled && mode === 'proxy')) {
    const on = enabled && mode === 'lan'
    for (;;) {
      const answer = await ask(`Let devices on the local network connect? [${on ? 'Y/n' : 'y/N'}] `) // i18n-ignore: operator CLI output
      if (answer && !/^(y(es)?|no?)$/i.test(answer)) continue
      if (answer) choices.lan = /^y/i.test(answer)
      break
    }
  }
  if (access.relay === undefined) return choices
  const question = access.relay
    ? `Relay: ${access.relay.domain}. Enter keeps it, "off" stops using it, or paste another link: ` // i18n-ignore: operator CLI output
    : 'To connect from other networks, paste a relay link (Enter to skip): ' // i18n-ignore: operator CLI output
  for (;;) {
    const answer = await ask(question)
    if (!answer) break
    if (access.relay && /^off$/i.test(answer)) { choices.relay = null; break }
    if (parseRelayLink(answer)) { choices.relay = answer; break }
    out('That is not a relay link. "agentkeeperd relay link" prints it on the relay\'s machine.\n') // i18n-ignore: operator CLI output
  }
  return choices
}

async function keepRunning(host: UpHost, yes: boolean): Promise<void> {
  const before = host.service()
  const running = host.running()
  if (before.kind === 'admin') {
    if (!running) throw new Error('an administrator runs this service and it is stopped; ask them to start it') // i18n-ignore: operator CLI output
    return
  }
  if (before.kind === 'none') {
    // The app decides how long its own runtime lives, and a service would fight it for the data folder.
    if (running && (await readAccess(host.call))?.desktop) {
      host.out('The desktop app runs this runtime, so no service was installed. Settings > General can keep it running after you quit.\n') // i18n-ignore: operator CLI output
      return
    }
    if (!host.canInstall()) host.out('No service can be installed here, so the runtime runs only until it is stopped or the machine restarts.\n') // i18n-ignore: operator CLI output
    else if (!running || await approveStop({ sessions: await host.sessions(), yes, ask: host.ask, out: host.out })) {
      if (running && !await host.stop()) throw new Error('the runtime is still stopping; try again in a moment') // i18n-ignore: operator CLI output
      try {
        host.install()
        host.out('Installed the service.\n') // i18n-ignore: operator CLI output
      } catch (error) {
        host.out(`Could not install the service: ${(error as Error).message}\n`) // i18n-ignore: operator CLI output
      }
    } else host.out('Left the runtime as it is, without a service.\n') // i18n-ignore: operator CLI output
  }
  await host.start()
  const after = host.service()
  if (after.kind === 'user' && after.starts === 'login' && !host.linger()) {
    host.out('To keep it running after you log out, run: sudo loginctl enable-linger "$USER"\n') // i18n-ignore: operator CLI output
  }
}

export async function upCommand(args: CliArgs, host: UpHost): Promise<void> {
  const yes = args.flags.has('yes')
  let choices = readChoices(args.flags)
  const chosen = Object.keys(choices).length > 0
  if (!host.ask && !chosen && !yes) {
    throw new Error('there is no terminal to ask in. Choose with --lan or --no-lan and --relay LINK or --no-relay, or pass --yes to keep the current access') // i18n-ignore: operator CLI output
  }
  await keepRunning(host, yes)

  const state = await host.call<RemoteAccessState>(IPC_CHANNELS.remoteGetState)
  const devices = await host.call<RemoteDevice[]>(IPC_CHANNELS.remoteListDevices)
  const before = summarize(state, devices)
  if (host.ask && !chosen && !yes) {
    host.out(`\n${[formatService(host.service(), before), ...formatAccess(before)].join('\n')}\n`)
    choices = await askChoices(host.ask, host.out, before)
  }
  if (choices.relay && state.relay === undefined) throw new Error('the running runtime is too old for a relay; restart it with "agentkeeperd service restart"') // i18n-ignore: operator CLI output

  const relay = { before: !!state.relay, after: choices.relay === undefined ? !!state.relay : choices.relay !== null }
  const settings = nextEndpoint(state.settings.mobile, choices.lan, relay)
  if (choices.relay || (choices.relay === null && state.relay)) await host.call(IPC_CHANNELS.remoteSetRelay, choices.relay)
  if (settings) await host.call(IPC_CHANNELS.remoteConfigure, 'mobile', settings)

  const after = summarize(await host.call<RemoteAccessState>(IPC_CHANNELS.remoteGetState), devices)
  host.out(`\n${[formatService(host.service(), after), ...formatAccess(after)].join('\n')}\n\n`)
  const lostLan = before.network.enabled && before.network.mode === 'lan' && !(after.network.enabled && after.network.mode === 'lan')
  if (devices.length && (lostLan || (relay.before && !relay.after))) host.out('Devices that were paired through a way you turned off cannot connect until you turn it on again.\n') // i18n-ignore: operator CLI output
  const profile = host.profile === 'default' ? '' : ` --profile ${host.profile}`
  host.out(after.network.enabled
    ? `Next: "agentkeeperd pair${profile}" connects a phone, "agentkeeperd pair --computer${profile}" another computer.\n` // i18n-ignore: operator CLI output
    : `Only SSH can reach this runtime. To allow devices, run "agentkeeperd up --lan${profile}" or "agentkeeperd up --relay LINK${profile}".\n`) // i18n-ignore: operator CLI output
}
