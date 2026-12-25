import type { AccessLevel } from '../shared/ipc-contract'
import { accessAllows, accessCeiling, assertAccess, isApprovableEdit } from './access-ceiling'
import { agentAccess } from './agent'
import { approvalBroker } from './approvals'
import { RemoteError } from './remote/errors'
import * as registry from './session-registry'

/**
 * Approving is acting: an answered prompt runs with the owner's rights. A
 * limited caller may always refuse, and may allow single edits to ordinary
 * files in the session's workspace, but nothing that runs, reaches the
 * network, lifts plan mode, or keeps holding after this one answer.
 */
export function assertMayDecide(id: string, optionId: string, message?: string): void {
  const ceiling = accessCeiling()
  if (!ceiling) return
  const approval = approvalBroker.listPending().find((entry) => entry.id === id)
  const option = approval?.request.options.find((entry) => entry.id === optionId)
  // The broker reports ids it does not know.
  if (!approval || !option) return
  if (option.decision === 'deny') {
    // The reason is delivered to the agent, so it counts as input.
    if (message?.trim()) assertAccess(agentAccess(approval.agentLocalId))
    return
  }
  const session = registry.getSession(approval.sessionLocalId)
  const allowed = canAnswer(ceiling, agentAccess(approval.agentLocalId))
    && option.scope === 'once'
    && approval.request.kind === 'file-edit'
    && isApprovableEdit(session?.worktreePath ?? session?.projectPath, approval.request.filePaths)
  if (!allowed) {
    throw new RemoteError(403, 'This device can only allow single edits to files in the session workspace. Approve this on a device with full access.') // i18n-ignore: wire protocol
  }
}

function canAnswer(ceiling: AccessLevel, session: AccessLevel): boolean {
  return ceiling !== 'read' && accessAllows(ceiling, session)
}
