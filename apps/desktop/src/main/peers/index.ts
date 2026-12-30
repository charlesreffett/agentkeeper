import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PeerRequest, PeerResponse } from '../../shared/machine-links'
import { cachedHarnessModels } from '../models'
import { remoteHost } from '../remote/host'
import { lanInterfaces } from '../remote/listener'
import { runtimePaths } from '../runtime/environment'
import { recentProjectsStore } from '../store'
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
      suggestedEndpoint: `https://${address}:48736`,
      projects: () => recentProjectsStore.list().map(project => ({
        id: createHash('sha256').update(project.path).digest('hex'),
        name: project.name,
      })),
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
