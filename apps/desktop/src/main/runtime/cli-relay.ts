import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { InstancePaths } from '@agentkeeper/runtime'
import { IPC_CHANNELS, type RemoteAccessState } from '../../shared/ipc-contract'
import { formatRelayLink, relayDomain, type RelayLink } from '../../shared/relay-link'
import { startRelay } from '../relay/server'
import { certificateFingerprint, createSelfSignedIdentity, identityMatches, type TlsIdentity } from '../remote/certificate'
import { call, type CliArgs } from './cli-devices'
import { CLI } from './cli-name'

// i18n-ignore: operator CLI output
export const RELAY_USAGE = `  relay serve --domain NAME [--port 443] [--listen ADDRESS] [--data DIR]
                                        Run a relay that other runtimes connect through; NAME and *.NAME must point here
  relay link [--data DIR] [--new-key]   Print the link runtimes use; --new-key makes earlier links stop working
  relay use <link> | off | status       Make this account's runtime reachable through a relay, or stop`

interface RelayFile extends TlsIdentity { domain: string; port: number; accessKey: string }

const newKey = () => randomBytes(32).toString('base64url')

/** systemd sets STATE_DIRECTORY for a unit with StateDirectory=. */
function relayFile(args: CliArgs): string {
  const data = args.flags.get('data')
  if (data === true) throw new Error('--data needs a folder') // i18n-ignore: operator CLI output
  return path.join(data ?? process.env['STATE_DIRECTORY'] ?? path.join(os.homedir(), '.agentkeeper', 'relay'), 'relay.json')
}

function read(file: string): RelayFile | null {
  let text: string
  try { text = fs.readFileSync(file, 'utf8') } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  // Replacing a damaged file would cut off every runtime that uses it, so that is left to a person.
  let saved: RelayFile | null = null
  try { saved = JSON.parse(text) as RelayFile } catch { /* reported below */ }
  if (!saved || !identityMatches(saved) || !/^[\w-]{43}$/.test(saved.accessKey)) throw new Error(`${file} is damaged; restore it, or delete it and give every runtime the new link`) // i18n-ignore: operator CLI output
  return saved
}

function write(file: string, saved: RelayFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const next = `${file}.${process.pid}`
  fs.writeFileSync(next, JSON.stringify(saved), { mode: 0o600 })
  // `sudo agentkeeperd relay link --new-key` must leave the file readable for the service's own account.
  if (process.getuid?.() === 0) {
    const { uid, gid } = fs.statSync(path.dirname(file))
    fs.chownSync(next, uid, gid)
  }
  fs.renameSync(next, file)
}

const linkOf = ({ domain, port, cert, accessKey }: RelayFile): RelayLink => ({ domain, port, fingerprint: certificateFingerprint(cert), key: accessKey })

async function serve(args: CliArgs, out: (text: string) => void): Promise<void> {
  const file = relayFile(args)
  const saved = read(file)
  const named = args.flags.get('domain') ?? saved?.domain
  const domain = typeof named === 'string' ? relayDomain(named) : null
  if (!domain) throw new Error('relay serve needs --domain with a name such as relay.example.com') // i18n-ignore: operator CLI output
  const port = Number(args.flags.get('port') ?? saved?.port ?? 443)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('--port needs a number from 1 to 65535') // i18n-ignore: operator CLI output
  const listen = args.flags.get('listen')
  if (listen === true) throw new Error('--listen needs an address') // i18n-ignore: operator CLI output
  const settings: RelayFile = { ...(saved ?? { ...createSelfSignedIdentity([domain]), accessKey: newKey() }), domain, port }
  write(file, settings)
  const relay = await startRelay({
    domain, port, identity: settings, key: settings.accessKey, ...(listen ? { listen } : {}), log: (line) => out(`${line}\n`),
  })
  out(`relay for ${domain} listening on port ${relay.port}\n`) // i18n-ignore: operator CLI output
  // Service logs are kept and read by others, so the secret goes to a terminal only.
  const hint = `Paste this link in AgentKeeper under Settings > Connections > Sharing & access > Relay, or run\n"${CLI} relay use <link>" on a server. Anyone who has it can use this relay.` // i18n-ignore: operator CLI output
  out(process.stdout.isTTY ? `\n${hint}\n\n${formatRelayLink(linkOf(settings))}\n\n` : `run "${CLI} relay link" with the same data folder to see the link\n`) // i18n-ignore: operator CLI output
  await new Promise<void>((resolve) => { for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resolve()) })
  await relay.close()
}

export function formatRelayStatus({ relay }: Pick<RemoteAccessState, 'relay'>): string {
  if (!relay) return 'no relay\n' // i18n-ignore: operator CLI output
  return `${relay.domain}  ${relay.state}${relay.state === 'waiting' ? ' for a paired device' : ''}\n${relay.url}\n${relay.error ? `${relay.error}\n` : ''}` // i18n-ignore: operator CLI output
}

/** What the relay's own machine runs; needs no runtime. */
export async function relayServerCommand(args: CliArgs, out: (text: string) => void): Promise<void> {
  if (args.command[1] === 'serve') return serve(args, out)
  const file = relayFile(args)
  const saved = read(file)
  if (!saved) throw new Error(`no relay is set up in ${path.dirname(file)}; start one with "${CLI} relay serve --domain NAME"`) // i18n-ignore: operator CLI output
  if (args.flags.has('new-key')) {
    saved.accessKey = newKey()
    write(file, saved)
    process.stderr.write('Restart the relay to apply the new key. Every runtime then needs this link.\n') // i18n-ignore: operator CLI output
  }
  out(`${formatRelayLink(linkOf(saved))}\n`)
}

export async function relayCommand(paths: InstancePaths, args: CliArgs, out: (text: string) => void): Promise<void> {
  const [, sub = 'status', link] = args.command
  if (sub !== 'use' && sub !== 'off' && sub !== 'status') throw new Error(`unknown relay command "${sub}"`) // i18n-ignore: operator CLI output
  if (sub === 'use' && !link) throw new Error('relay use needs the link that the relay printed') // i18n-ignore: operator CLI output
  const state = sub === 'status'
    ? await call<RemoteAccessState>(paths, IPC_CHANNELS.remoteGetState)
    : await call<RemoteAccessState>(paths, IPC_CHANNELS.remoteSetRelay, sub === 'use' ? link : null)
  out(args.flags.has('json') ? `${JSON.stringify(state.relay ?? null)}\n` : formatRelayStatus(state))
}
