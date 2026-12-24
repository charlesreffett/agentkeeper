import fs from 'node:fs'
import type {
  IssuedRemoteToken,
  IssueRemoteTokenInput,
  RemoteAccessState,
  RemoteClient,
  RemoteEndpointSettings,
} from '../../shared/ipc-contract'
import { mobileEndpoint, startMobilePushes } from '../mobile-server'
import { settingsStore } from '../settings'
import { t } from '../translate'
import type { RemoteEndpoint } from './endpoint'
import { effectiveEndpoint, normalizeRemoteEndpoint } from './endpoint-settings'
import { remoteHost } from './host'
import { lanInterfaces } from './listener'
import { mcpEndpoint } from './mcp-server'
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

/** Applies settings, token, and device changes to both listeners. */
export async function syncRemoteEndpoints(options: { force?: boolean } = {}): Promise<void> {
  await Promise.all((Object.keys(endpoints) as RemoteClient[]).map((client) => {
    const settings = endpointSettings(client)
    return endpoints[client].endpoint.sync(settings, { force: options.force === true && settings.tls.kind === 'self-signed' })
  }))
}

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
  await syncRemoteEndpoints()
}

export async function stopRemoteAccess(): Promise<void> {
  await Promise.all(Object.values(endpoints).map(({ endpoint }) => endpoint.stop()))
}

export function getRemoteAccessState(): RemoteAccessState {
  const { owner, host, plainHttpAllowed } = remoteHost()
  return {
    mobile: mobileEndpoint.status,
    mcp: mcpEndpoint.status,
    interfaces: lanInterfaces(),
    settings: { mobile: endpointSettings('mobile'), mcp: endpointSettings('mcp') },
    plainHttpAllowed,
    identity: `${owner}@${host}`,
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

export async function regenerateCertificate(): Promise<RemoteAccessState> {
  await regenerateTlsIdentity()
  await syncRemoteEndpoints({ force: true })
  return getRemoteAccessState()
}

/** After an app-settings reset nobody keeps access granted before it. */
export async function resetRemoteAccess(): Promise<void> {
  tokens.revokeAllTokens()
  forgetTlsIdentity()
  fs.rmSync(certificatePath(), { force: true })
  await syncRemoteEndpoints()
}
