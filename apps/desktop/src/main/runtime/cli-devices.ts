import { openControl, type InstancePaths } from '@agentkeeper/runtime'
import { renderUnicodeCompact } from 'uqr'
import { CLONE_TIMEOUT_MS, IPC_CHANNELS, type AccessLevel, type DeviceScope, type PairingCode, type RemoteAccessState, type RemoteDevice } from '../../shared/ipc-contract'
import { CLI } from './cli-name'

export interface CliArgs { command: string[]; flags: Map<string, string | true> }

// i18n-ignore: operator CLI output
export const DEVICE_USAGE = `  pair --computer [--enable] [--json]   Show a one-time link (5 minutes) that gives another computer's AgentKeeper the
                                        same control of this account as an SSH login
  pair [--scopes read,control|admin] [--access read|ask|edit] [--enable] [--json]
                                        Show a one-time code (5 minutes) that lets one device act as this account;
                                        --enable turns on encrypted access from the local network if it is off
  devices [list] [--json]               List paired devices
  devices revoke <id>                   Disconnect a device and refuse it from now on`

export async function call<T>(paths: InstancePaths, channel: string, ...params: unknown[]): Promise<T> {
  const control = await openControl(paths)
  if (!control) throw new Error(`the runtime is not running; start it with "${CLI} up"`) // i18n-ignore: operator CLI output
  try {
    return await control.peer.request(channel, params, { timeoutMs: channel === IPC_CHANNELS.projectsClone ? CLONE_TIMEOUT_MS + 30_000 : 30_000 }) as T
  } finally {
    control.close()
  }
}

export function pairingInput(flags: CliArgs['flags']): { scopes: DeviceScope[]; maxAccess: AccessLevel; enable: boolean } {
  if (flags.has('computer')) {
    if (flags.has('scopes') || flags.has('access')) throw new Error('--computer already means full access; leave out --scopes and --access') // i18n-ignore: operator CLI output
    return { scopes: ['owner'], maxAccess: 'full', enable: flags.has('enable') }
  }
  const list = flags.get('scopes') ?? 'read,control'
  const access = flags.get('access') ?? 'ask'
  if (typeof list !== 'string') throw new Error('--scopes needs a comma-separated list: read, control, admin') // i18n-ignore: operator CLI output
  if (typeof access !== 'string') throw new Error('--access needs read, ask, or edit') // i18n-ignore: operator CLI output
  const scopes = list.split(',').map((scope) => scope.trim()).filter(Boolean) as DeviceScope[]
  return { scopes, maxAccess: scopes.includes('admin') ? 'full' : access as AccessLevel, enable: flags.has('enable') }
}

/** Terminals show names a device chose, so list only what cannot move the cursor. */
export function formatDevices(devices: RemoteDevice[]): string {
  if (!devices.length) return 'No paired devices.\n' // i18n-ignore: operator CLI output
  return `${devices.map((device) => [
    device.id,
    device.connected ? 'connected' : 'offline  ',
    `${device.scopes.join(',')} (max ${device.maxAccess})`.padEnd(32), // i18n-ignore: operator CLI output
    device.name.replace(/\p{C}/gu, ''),
  ].join('  ')).join('\n')}\n`
}

export async function pairCommand(paths: InstancePaths, args: CliArgs, out: (text: string) => void): Promise<void> {
  const input = pairingInput(args.flags)
  if (!input.enable && !(await call<RemoteAccessState>(paths, IPC_CHANNELS.remoteGetState)).settings.mobile.enabled) {
    throw new Error(`devices cannot reach this runtime yet. Choose how with "${CLI} up", or add --enable to allow the local network`) // i18n-ignore: operator CLI output
  }
  const code = await call<PairingCode>(paths, IPC_CHANNELS.remoteCreatePairingCode, input)
  if (args.flags.has('json')) { out(`${JSON.stringify(code)}\n`); return }
  const minutes = Math.max(1, Math.round((code.expiresAt - Date.now()) / 60_000))
  out([
    `This device will act as ${code.identity}`, // i18n-ignore: operator CLI output
    `scopes: ${code.scopes.join(', ')}; sessions up to "${code.maxAccess}" access`, // i18n-ignore: operator CLI output
    '',
    ...(code.scopes.includes('owner') ? ['Paste this in the other computer: Settings > Connections > Add Runtime'] : [renderUnicodeCompact(code.link)]), // i18n-ignore: operator CLI output
    '',
    code.link,
    '',
    `Valid once, for ${minutes} minutes. Anyone who has it can use it, so don't share it.`, // i18n-ignore: operator CLI output
    '',
  ].join('\n'))
}

export async function devicesCommand(paths: InstancePaths, args: CliArgs, out: (text: string) => void): Promise<void> {
  const [, sub = 'list', target] = args.command
  if (sub === 'list') {
    const devices = await call<RemoteDevice[]>(paths, IPC_CHANNELS.remoteListDevices)
    out(args.flags.has('json') ? `${JSON.stringify(devices)}\n` : formatDevices(devices))
    return
  }
  if (sub !== 'revoke') throw new Error(`unknown devices command "${sub}"`) // i18n-ignore: operator CLI output
  if (!target) throw new Error(`devices revoke needs a device id from "${CLI} devices"`) // i18n-ignore: operator CLI output
  if (!await call<boolean>(paths, IPC_CHANNELS.remoteRevokeDevice, target)) throw new Error(`no paired device has the id ${target}`) // i18n-ignore: operator CLI output
  out('revoked\n')
}
