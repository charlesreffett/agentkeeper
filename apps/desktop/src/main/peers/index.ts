import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PeerRequest, PeerResponse } from '../../shared/machine-links'
import type { RemoteGitReply, RemoteGitRequest, RemoteRequest, RemoteReply, RemoteTarget } from '../../shared/remote-assignment'
import { settingsStore } from '../settings'
import { cachedHarnessModels } from '../models'
import { remoteHost } from '../remote/host'
import { lanInterfaces } from '../remote/listener'
import { runtimePaths } from '../runtime/environment'
import { recentProjectsStore } from '../store'
import { PeerError } from './transport'
import { repositoryId } from '../worker-placement'
import { PeerEngine } from './engine'

let current: Promise<PeerEngine> | undefined

function directory(): string {
  return path.join(runtimePaths().userData, 'runtime', 'peers')
}

function engine(): Promise<PeerEngine> {
  if (!current) {
    const { owner, host, profile } = remoteHost()
    const address = lanInterfaces()[0]?.address ?? '127.0.0.1'
    current = PeerEngine.open({
      dir: directory(),
      host: { owner, host, profile },
      addresses: lanInterfaces().map(item => item.address),
      suggestedEndpoint: `https://${address}:48736`,
      activeWorkers: async () => (await import('../remote-workers')).activeWorkerCount(),
      projects: () => recentProjectsStore.list().map(project => ({
        id: createHash('sha256').update(project.path).digest('hex'),
        name: project.name, repositoryId: repositoryId(project),
      })),
      executionEnabled: () => settingsStore.get().sessionOrchestrationEnabled,
      handleRemote: async (context, request) => {
        const { handleRemoteRequest } = await import('../remote-workers')
        if (!context.authorized()) throw new PeerError('revoked')
        return handleRemoteRequest(context, request)
      },
      handleGit: async (context, request) => {
        const { handleRemoteGit } = await import('../remote-git')
        if (!context.authorized()) throw new PeerError('revoked')
        return handleRemoteGit(context, request)
      },
      harnesses: async () => cachedHarnessModels(),
    }).catch(error => { current = undefined; throw error })
  }
  return current
}

export async function startPeers(): Promise<void> {
  if (fs.existsSync(path.join(directory(), 'links.json'))) await engine()
}

export async function stopPeers(): Promise<void> {
  const running = await current
  current = undefined
  await running?.stop()
}

export async function peerRequest(request: PeerRequest): Promise<PeerResponse> {
  return (await engine()).request(request)
}

export async function exchangeRemote(linkId: string, request: RemoteRequest): Promise<RemoteReply> {
  return (await engine()).exchangeRemote(linkId, request)
}

export async function exchangeGit(linkId: string, request: RemoteGitRequest): Promise<RemoteGitReply> {
  return (await engine()).exchangeGit(linkId, request)
}

export async function remoteTargets(): Promise<RemoteTarget[]> {
  if (!current && !fs.existsSync(path.join(directory(), 'links.json'))) return []
  return (await engine()).remoteTargets()
}
