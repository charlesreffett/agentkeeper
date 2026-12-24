import fs from 'node:fs'
import type {
  AppSettings,
  IssuedRemoteToken,
  IssueRemoteTokenInput,
  RemoteAccessState,
  RemoteClient,
  RemoteEndpointSettings,
} from '../../shared/ipc-contract'
import { mobileEndpoint, startMobilePushes } from '../mobile-server'
import { normalizeRemoteEndpoint } from './endpoint-settings'
import { clientSettings } from '../client-settings'
import { t } from '../translate'
import type { RemoteEndpoint } from './endpoint'
import { lanInterfaces } from './listener'
import { mcpEndpoint } from './mcp-server'
import { certificatePath, forgetTlsIdentity, regenerateTlsIdentity } from './tls-identity'
import { remoteTokens } from './tokens-client'

const endpoints: Record<RemoteClient, { endpoint: RemoteEndpoint; key: 'mobileServer' | 'mcpEndpoint' }> = {
  mobile: { endpoint: mobileEndpoint, key: 'mobileServer' },
  mcp: { endpoint: mcpEndpoint, key: 'mcpEndpoint' },
}

/** Applies settings and token changes to both listeners. */
export async function syncRemoteEndpoints(settings: Pick<AppSettings, 'mobileServer' | 'mcpEndpoint'> = clientSettings.get()): Promise<void> {
  await Promise.all(Object.values(endpoints).map(({ endpoint, key }) => endpoint.sync(settings[key])))
}

async function migrateMobileSecret(): Promise<void> {
  const { mobileServer } = clientSettings.get()
  if (!mobileServer?.secretKey) return
  await remoteTokens.adoptMobileSecret(mobileServer.secretKey, t('native.remote.migratedToken'))
  const { secretKey: _moved, ...rest } = mobileServer
  clientSettings.set({ mobileServer: rest })
}

export async function startRemoteAccess(): Promise<void> {
  await migrateMobileSecret()
  startMobilePushes()
  await syncRemoteEndpoints()
}

export async function stopRemoteAccess(): Promise<void> {
  await Promise.all(Object.values(endpoints).map(({ endpoint }) => endpoint.stop()))
}

export function getRemoteAccessState(): RemoteAccessState {
  return {
    mobile: mobileEndpoint.status,
    mcp: mcpEndpoint.status,
    interfaces: lanInterfaces(),
    certificatePath: fs.existsSync(certificatePath()) ? certificatePath() : null,
  }
}

export async function configureEndpoint(client: RemoteClient, input: RemoteEndpointSettings): Promise<RemoteAccessState> {
  const target = endpoints[client]
  if (!target) throw new Error(t('errors.remote.invalidSettings'))
  const settings = normalizeRemoteEndpoint(client, input)
  const other = clientSettings.get()[client === 'mobile' ? 'mcpEndpoint' : 'mobileServer']
  if (settings.enabled && other?.enabled && other.port === settings.port) {
    throw new Error(t('errors.remote.portInUse', { port: String(settings.port) }))
  }
  clientSettings.set({ [target.key]: settings })
  await target.endpoint.sync(settings)
  return getRemoteAccessState()
}

export async function issueRemoteToken(input: IssueRemoteTokenInput): Promise<IssuedRemoteToken> {
  const issued = await remoteTokens.issueToken(input)
  await syncRemoteEndpoints()
  return issued
}

export async function revokeRemoteToken(id: string): Promise<void> {
  await remoteTokens.revokeToken(id)
  await syncRemoteEndpoints()
}

export async function regenerateCertificate(): Promise<RemoteAccessState> {
  await regenerateTlsIdentity()
  const settings = clientSettings.get()
  await Promise.all(Object.values(endpoints)
    .filter(({ key }) => settings[key]?.tls.kind === 'self-signed')
    .map(({ endpoint, key }) => endpoint.sync(settings[key], { force: true })))
  return getRemoteAccessState()
}

/** After an app-settings reset nobody keeps access granted before it. */
export async function resetRemoteAccess(): Promise<void> {
  await remoteTokens.revokeAllTokens()
  forgetTlsIdentity()
  fs.rmSync(certificatePath(), { force: true })
  await syncRemoteEndpoints()
}
