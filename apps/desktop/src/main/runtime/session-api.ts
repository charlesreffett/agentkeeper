import {
  interruptSession,
  sendInput,
  sendQueuedNow,
  startSession,
  steerInput,
  steerQueued,
  terminateSession,
  type ExternalMcpConfig,
} from '../agent'
import { assertMayDecide } from '../approval-access'
import { approvalBroker } from '../approvals'
import { generateAndPersistSessionTitle, isAgencyRuntimeActive, resumeAgency } from '../orchestrator'
import * as sessionRegistry from '../session-registry'
import { assertChatAvailable } from '../session-ownership'
import { settingsStore } from '../settings'
import type { Approval, ApprovalDecider, ApprovalDecisionInput, Attachment, StartSessionParams } from '../../shared/ipc-contract'

function selectedMcpServers(ids: string[] | undefined): Record<string, ExternalMcpConfig> {
  const servers: Record<string, ExternalMcpConfig> = {}
  if (!ids?.length) return servers
  const entries = settingsStore.get().mcpServers ?? []
  for (const id of ids) {
    const entry = entries.find((e) => e.id === id)
    if (!entry) continue
    if (entry.type === 'stdio' && entry.command) {
      servers[entry.name] = {
        type: 'stdio' as const,
        command: entry.command,
        ...(entry.args ? { args: entry.args } : {}),
        ...(entry.env ? { env: entry.env } : {}),
      }
    } else if ((entry.type === 'http' || entry.type === 'sse') && entry.url) {
      servers[entry.name] = {
        type: entry.type,
        url: entry.url,
        ...(entry.headers ? { headers: entry.headers } : {}),
      }
    }
  }
  return servers
}

export async function startSessionWithSelections(params: StartSessionParams): Promise<string> {
  const additionalMcpServers = selectedMcpServers(params.mcpServerIds)
  // The default MCP resolver binds the agentkeeper server to the agent id
  // startSession assigns, which progress and review tools need.
  const agentLocalId = await startSession(params, {
    ...(Object.keys(additionalMcpServers).length > 0 ? { additionalMcpServers } : {}),
  })
  if (params.initialPrompt) {
    // Title is stored on the session row; for solo sessions agentLocalId = sessionLocalId.
    void generateAndPersistSessionTitle(params.sessionLocalId ?? agentLocalId, params.initialPrompt)
  }
  return agentLocalId
}

// sessionId may be a session UUID (agency instanceId or solo UUID) or an agent
// UUID (direct agent targeting). Resolves the agent that takes composer input
// and wakes its agency runtime.
async function resolveInputTarget(sessionId: string): Promise<{ agentLocalId: string; touchId: string }> {
  let agentLocalIdToSend = sessionId
  let agencySessionId: string | null = null

  const session = sessionRegistry.getSession(sessionId)
  if (session?.agencyId) {
    const solo = sessionRegistry.soloRole(sessionId)
    if (solo) return { agentLocalId: solo.localId, touchId: sessionId }
    agencySessionId = sessionId
    const agents = sessionRegistry.listAgentsBySession(sessionId)
    const entryAgent = agents.find(a => a.isEntryPoint) ?? agents[0]
    if (entryAgent) agentLocalIdToSend = entryAgent.localId
  } else {
    const agent = sessionRegistry.getAgent(sessionId)
    if (agent && agent.sessionLocalId !== sessionId) {
      const parentSession = sessionRegistry.getSession(agent.sessionLocalId)
      if (parentSession?.agencyId) agencySessionId = agent.sessionLocalId
    }
  }

  if (agencySessionId && !isAgencyRuntimeActive(agencySessionId)) {
    await resumeAgency(agencySessionId)
  }
  return { agentLocalId: agentLocalIdToSend, touchId: agencySessionId ?? sessionId }
}

export async function sendSessionInput(sessionId: string, text: string, attachments?: Attachment[]): Promise<void> {
  const target = await resolveInputTarget(sessionId)
  await sendInput(target.agentLocalId, text, attachments)
  sessionRegistry.touchSessionUserMessage(target.touchId)
}

export async function steerSessionInput(sessionId: string, text: string, attachments?: Attachment[]): Promise<void> {
  const target = await resolveInputTarget(sessionId)
  await steerInput(target.agentLocalId, text, attachments)
  sessionRegistry.touchSessionUserMessage(target.touchId)
}

export async function steerQueuedMessage(id: string): Promise<void> {
  const sessionLocalId = await steerQueued(id)
  sessionRegistry.touchSessionUserMessage(sessionLocalId)
}

export async function sendSessionQueuedNow(sessionId: string): Promise<void> {
  const target = await resolveInputTarget(sessionId)
  await sendQueuedNow(sessionId, { adopt: true })
  sessionRegistry.touchSessionUserMessage(target.touchId)
}

export function interruptSessionTurn(sessionId: string): ReturnType<typeof interruptSession> {
  return interruptSession(sessionId)
}

export async function terminateChatSession(sessionId: string): Promise<void> {
  assertChatAvailable(sessionId)
  await terminateSession(sessionId)
}

export function listPendingApprovals(filter: { sessionLocalId?: string } | undefined): Approval[] {
  return approvalBroker.listPending(filter ?? {})
}

export function decideApproval(input: ApprovalDecisionInput, decidedBy: ApprovalDecider): Approval | null {
  assertMayDecide(input.id, input.optionId, input.message)
  return approvalBroker.decide(input.id, input.optionId, decidedBy, input.message)
}
