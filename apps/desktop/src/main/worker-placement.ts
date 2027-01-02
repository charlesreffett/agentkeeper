import { createHash } from 'node:crypto'
import type { RecentProject } from '../shared/ipc-contract'
import type { RemoteTarget } from '../shared/remote-assignment'
import { projectLinkKey } from '../shared/repository-identity'

export function repositoryId(project: Pick<RecentProject, 'remotes'>): string | undefined {
  const key = projectLinkKey(project)
  return key ? createHash('sha256').update(key).digest('hex') : undefined
}

/** Count reservations in this batch before the remote can report them. */
export function chooseWorker(targets: RemoteTarget[], reserved: Map<string, number>, repository: string | undefined,
  harness: string, model?: string, delegate?: boolean) {
  if (!repository) return
  const candidates = targets.flatMap(target => {
    if (target.activeWorkers === undefined || !target.policy || (delegate && !target.policy.delegate)) return []
    if (!target.harnesses.some(item => item.id === harness && (!model || item.models.includes(model)))) return []
    const copies = target.projects.filter(project => project.repositoryId === repository)
    if (copies.length !== 1) return []
    return [{ linkId: target.linkId, projectId: copies[0]!.id, load: target.activeWorkers + (reserved.get(target.linkId) ?? 0) }]
  })
  const best = candidates.sort((a, b) => a.load - b.load)[0]
  if (!best) return
  reserved.set(best.linkId, (reserved.get(best.linkId) ?? 0) + 1)
  return { linkId: best.linkId, projectId: best.projectId }
}
