import { listQueued } from '../agent'
import { approvalBroker } from '../approvals'
import * as sessionRegistry from '../session-registry'
import type { RuntimeSnapshot } from '../../shared/runtime-protocol'

const LIVE = new Set(['starting', 'running', 'blocked', 'idle'])

/** State a client rebuilds from when it is too far behind to replay. */
export function buildRuntimeSnapshot(): RuntimeSnapshot {
  const sessions = sessionRegistry.listAllSessions()
    .filter((session) => LIVE.has(session.status ?? ''))
    .map((session) => ({ session, agents: sessionRegistry.listAgentsBySession(session.localId) }))
  const queues: RuntimeSnapshot['queues'] = {}
  for (const { session } of sessions) {
    const queued = listQueued(session.localId)
    if (queued.length) queues[session.localId] = queued
  }
  return { approvals: approvalBroker.listPending({}), sessions, queues }
}
