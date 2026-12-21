import type { AssignmentActivity } from '@shared/ipc-contract'

export function assignmentActivitySummary(rows: AssignmentActivity[], blockedWorkerIds: Set<string>) {
  const latest = new Map<string, AssignmentActivity>()
  for (const row of rows) {
    const previous = latest.get(row.workerSessionId)
    if (!previous || row.createdAt >= previous.createdAt) latest.set(row.workerSessionId, row)
  }
  const attention = new Set(blockedWorkerIds)
  let running = 0
  for (const row of latest.values()) {
    if (['blocked', 'failed', 'interrupted'].includes(row.status)) attention.add(row.workerSessionId)
    if (['queued', 'running'].includes(row.status) && !attention.has(row.workerSessionId)) running++
  }
  return {
    running,
    attention: attention.size,
    results: rows.filter(row => row.status === 'completed' && row.delivery === 'pending').length,
  }
}
