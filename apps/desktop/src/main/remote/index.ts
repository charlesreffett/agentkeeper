import fs from 'node:fs'
import type {
  CreatePairingCodeInput,
  IssuedRemoteToken,
  IssueRemoteTokenInput,
  PairingCode,
  RemoteAccessState,
  RemoteDevice,
  RemoteClient,
  RemoteEndpointSettings,
} from '../../shared/ipc-contract'
import { mobileEndpoint, startMobilePushes } from '../mobile-server'
import { settingsStore } from '../settings'
import { t } from '../translate'
import { callingDevice } from './caller'
import { connectedDevices } from './device-server'
import * as devices from './devices'
import type { RemoteEndpoint } from './endpoint'
import { effectiveEndpoint, normalizeRemoteEndpoint } from './endpoint-settings'
import { RemoteError } from './errors'
import { remoteHost } from './host'
import { isLoopbackAddress, lanInterfaces } from './listener'
import { mcpEndpoint } from './mcp-server'
import { cancelAllCodes, cancelCode, createCode, onPairingEnded } from './pairing'
import { forgetRelay, loadRelay, relayStatus, relayUrl, setRelayLink, stopRelay, syncRelay } from './relay'
import { certificatePath, forgetTlsIdentity, regenerateTlsIdentity } from './tls-identity'
import * as tokens from './tokens'

const endpoints: Record<RemoteClient, { endpoint: RemoteEndpoint; key: 'mobileServer' | 'mcpEndpoint' }> = {
  mobile: { endpoint: mobileEndpoint, key: 'mobileServer' },
  mcp: { endpoint: mcpEndpoint, key: 'mcpEndpoint' },
}

function endpointSettings(client: RemoteClient): RemoteEndpointSettings {
  const settings = normalizeRemoteEndpoint(client, settingsStore.get()[endpoints[client].key])
  return effectiveEndpoint(settings, remoteHost().plainHttpAllowed)
}

/** Applies settings, token, and device changes to both listeners and the relay. */
export async function syncRemoteEndpoints(options: { force?: boolean } = {}): Promise<void> {
  await Promise.all((Object.keys(endpoints) as RemoteClient[]).map((client) => {
    const settings = endpointSettings(client)
    return endpoints[client].endpoint.sync(settings, { force: options.force === true && settings.tls.kind === 'self-signed' })
  }))
  await syncMobileRelay()
}

const syncMobileRelay = () => syncRelay({ running: mobileEndpoint.status.state === 'running', selfSigned: mobileEndpoint.status.selfSigned })

function migrateMobileSecret(): void {
  const { mobileServer } = settingsStore.get()
  if (!mobileServer?.secretKey) return
  tokens.adoptMobileSecret(mobileServer.secretKey, t('native.remote.migratedToken'))
  const { secretKey: _moved, ...rest } = mobileServer
  settingsStore.set({ mobileServer: rest })
}

export async function startRemoteAccess(): Promise<void> {
  migrateMobileSecret()
  startMobilePushes()
  onPairingEnded(() => { void syncRemoteEndpoints() })
  await loadRelay()
  await syncRemoteEndpoints()
}

export async function stopRemoteAccess(): Promise<void> {
  stopRelay()
  await Promise.all(Object.values(endpoints).map(({ endpoint }) => endpoint.stop()))
}

export function getRemoteAccessState(): RemoteAccessState {
  const { owner, host, plainHttpAllowed } = remoteHost()
  return {
    mobile: mobileEndpoint.status,
    mcp: mcpEndpoint.status,
    relay: relayStatus(),
    interfaces: lanInterfaces(),
    settings: { mobile: endpointSettings('mobile'), mcp: endpointSettings('mcp') },
    plainHttpAllowed,
    identity: `${owner}@${host}`,
    computerLinks: !callingDevice(),
    certificatePath: fs.existsSync(certificatePath()) ? certificatePath() : null,
  }
}

export async function configureEndpoint(client: RemoteClient, input: RemoteEndpointSettings): Promise<RemoteAccessState> {
  if (!Object.hasOwn(endpoints, client)) throw new Error(t('errors.remote.invalidSettings'))
  const settings = effectiveEndpoint(normalizeRemoteEndpoint(client, input), remoteHost().plainHttpAllowed)
  const other = endpointSettings(client === 'mobile' ? 'mcp' : 'mobile')
  if (settings.enabled && other.enabled && other.port === settings.port) {
    throw new Error(t('errors.remote.portInUse', { port: String(settings.port) }))
  }
  settingsStore.set({ [endpoints[client].key]: settings })
  await endpoints[client].endpoint.sync(settings)
  await syncMobileRelay()
  return getRemoteAccessState()
}

export async function setRelay(link: string | null): Promise<RemoteAccessState> {
  await setRelayLink(link)
  await syncMobileRelay()
  return getRemoteAccessState()
}

export async function issueRemoteToken(input: IssueRemoteTokenInput): Promise<IssuedRemoteToken> {
  const issued = tokens.issueToken(input)
  await syncRemoteEndpoints()
  return issued
}

export async function revokeRemoteToken(id: string): Promise<void> {
  tokens.revokeToken(id)
  await syncRemoteEndpoints()
}

/**
 * Offers one device a place on this runtime. The link carries everything it
 * needs, so it is a secret until it is used or runs out.
 */
export async function createPairingCode(input: CreatePairingCodeInput): Promise<PairingCode> {
  const grant = devices.resolveGrant(input ?? {})
  const settings = endpointSettings('mobile')
  if (!settings.enabled) {
    if (input.enable !== true) throw new RemoteError(409, t('errors.remote.pairingOff'))
    await configureEndpoint('mobile', { ...settings, enabled: true, tls: settings.tls.kind === 'none' ? { kind: 'self-signed' } : settings.tls })
  }
  const code = createCode(grant, devices.grantedBy())
  // The port stays closed until something could use it, such as this code.
  await syncRemoteEndpoints()
  const { status } = mobileEndpoint
  if (status.state !== 'running' || !status.fingerprint) {
    cancelCode(code.id)
    throw new RemoteError(409, status.error ?? t('errors.remote.pairingNeedsTls'))
  }
  const { identity } = getRemoteAccessState()
  // Tried in order, so the direct ways come first. A loopback address is another machine's own elsewhere.
  const relay = status.selfSigned ? relayUrl() : null
  const urls = status.urls.filter((url) => url.startsWith('https:') && !(relay && isLoopbackAddress(new URL(url).hostname)))
  if (relay) urls.push(relay)
  const link = new URLSearchParams([
    ['v', '2'],
    ...urls.map((url): [string, string] => ['url', url]),
    ['fp', status.fingerprint],
    ['tls', status.selfSigned ? 'pinned' : 'system'],
    ['as', identity],
    // Shown before pairing; the runtime enforces its own record of the grant.
    ['scopes', grant.scopes.join(',')],
    ['access', grant.maxAccess],
    ['code', code.code],
  ])
  return { id: code.id, link: `agentkeeper://pair?${link}`, expiresAt: code.expiresAt, ...grant, identity }
}

export function cancelPairingCode(id: string): void {
  cancelCode(id)
}

export function listRemoteDevices(): RemoteDevice[] {
  const connected = connectedDevices()
  return devices.listDevices().map((device) => ({
    id: device.id,
    name: device.name,
    scopes: device.scopes,
    maxAccess: device.maxAccess,
    pairedBy: devices.pairedByDevice(device),
    createdAt: device.createdAt,
    lastUsedAt: device.lastUsedAt,
    connected: connected.has(device.id),
  }))
}

export async function revokeRemoteDevice(id: string): Promise<boolean> {
  const revoked = devices.revokeDevice(id)
  await syncRemoteEndpoints()
  return revoked
}

export async function regenerateCertificate(): Promise<RemoteAccessState> {
  await regenerateTlsIdentity()
  // Open offers name the old certificate.
  cancelAllCodes()
  await syncRemoteEndpoints({ force: true })
  return getRemoteAccessState()
}

/** After an app-settings reset nobody keeps access granted before it. */
export async function resetRemoteAccess(): Promise<void> {
  tokens.revokeAllTokens()
  devices.revokeAllDevices()
  cancelAllCodes()
  forgetTlsIdentity()
  forgetRelay()
  fs.rmSync(certificatePath(), { force: true })
  await syncRemoteEndpoints()
}
