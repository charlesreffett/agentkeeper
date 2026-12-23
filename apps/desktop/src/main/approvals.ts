import { eq } from 'drizzle-orm'
import { getDb } from './db/index'
import { approvals as approvalsTable } from './db/schema'
import { notifyMobileSessionsChanged, pushToMobile } from './mobile-push'
import { ApprovalBroker, type ApprovalStore } from './approval-broker'
import { emit } from './runtime/events'
import type { Approval, ApprovalsChangedEvent } from '../shared/ipc-contract'

const store: ApprovalStore = {
  insert(approval) {
    getDb().insert(approvalsTable).values({
      id: approval.id,
      agentId: approval.agentLocalId,
      sessionId: approval.sessionLocalId,
      requestKey: approval.request.id,
      request: JSON.stringify(approval.request),
      status: approval.status,
      decidedBy: approval.decidedBy,
      decision: approval.optionId ? JSON.stringify({ optionId: approval.optionId, message: approval.message }) : null,
      createdAt: approval.createdAt,
      decidedAt: approval.decidedAt,
    }).run()
  },
  update(approval) {
    getDb().update(approvalsTable).set({
      status: approval.status,
      decidedBy: approval.decidedBy,
      decision: approval.optionId ? JSON.stringify({ optionId: approval.optionId, message: approval.message }) : null,
      decidedAt: approval.decidedAt,
    }).where(eq(approvalsTable.id, approval.id)).run()
  },
  expireAllPending(now) {
    return getDb().update(approvalsTable)
      .set({ status: 'expired', decidedBy: 'system', decidedAt: now })
      .where(eq(approvalsTable.status, 'pending'))
      .run().changes
  },
}

function publish(approval: Approval): void {
  const event: ApprovalsChangedEvent = {
    sessionLocalId: approval.sessionLocalId,
    approvalId: approval.id,
    status: approval.status,
  }
  emit('approvals.changed', event)
  pushToMobile(approval.sessionLocalId, { type: 'approval', sessionId: approval.sessionLocalId, approvalId: approval.id, status: approval.status })
  // The phone's session list carries pending counts.
  notifyMobileSessionsChanged()
}

export const approvalBroker = new ApprovalBroker({ store, publish })
