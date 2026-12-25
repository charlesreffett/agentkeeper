import { randomUUID } from 'node:crypto'
import type { HarnessApprovalOption } from '@agentkeeper/core'
import type { ResolvedProjectAction } from '../shared/project-config'
import { sessionPolicyFor } from './agent'
import { forbiddenMessage } from './approval-broker'
import { approvalBroker } from './approvals'
import { evaluateCommand, loadCommandPolicy } from './command-policy'
import { modeAccess } from './access-ceiling'
import { modeRequiresApproval } from './permission-modes'
import type { McpCaller } from './plan-orchestration'
import { getHarness } from './harness'
import * as registry from './session-registry'
import { t } from './translate'

export const approvalOptions = (): HarnessApprovalOption[] => [
  { id: 'allow', label: t('harness.approval.allowOnce'), decision: 'allow', scope: 'once' },
  { id: 'allow-session', label: t('harness.approval.allowSession'), decision: 'allow', scope: 'session' },
  { id: 'deny', label: t('harness.approval.deny'), decision: 'deny', scope: 'once' },
]

/**
 * Project actions are trusted by the user, but an agent controls the
 * worktree the command runs in (its package scripts, Makefile, …), so any
 * run an agent causes is gated like Bash: the command policy, then the
 * session's approval mode. Returns the denial for the model, or null.
 */
export async function authorizeAgentAction(
  caller: McpCaller,
  action: ResolvedProjectAction,
  cwd: string,
  toolName = 'run_project_action',
): Promise<string | null> {
  const policy = sessionPolicyFor(caller.agentLocalId) ?? await loadCommandPolicy({ projectPath: caller.projectPath })
  const verdict = evaluateCommand(action.command, policy)
  if (verdict.decision === 'forbidden') return forbiddenMessage(verdict)
  const session = registry.getSession(caller.sessionLocalId)
  // Sandboxed modes such as Codex read-only never ask, but the action would run outside the sandbox.
  const unrestricted = modeAccess(caller.harnessId ?? getHarness().id, session?.permissionMode) === 'full'
  if (unrestricted && !(await modeRequiresApproval(caller.harnessId, session?.permissionMode))) return null
  const options = approvalOptions()
  const decision = await approvalBroker.request(
    { agentLocalId: caller.agentLocalId, sessionLocalId: caller.sessionLocalId, policy: () => policy },
    {
      id: randomUUID(),
      kind: 'command',
      title: `${toolName} ${action.id}`, // i18n-ignore: tool name
      toolName,
      command: action.command,
      cwd,
      options,
    },
  )
  if (options.find((o) => o.id === decision.optionId)?.decision === 'allow') return null
  return decision.message ?? 'The user denied this action.' // i18n-ignore: model-facing
}
