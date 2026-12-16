import type { Agent, LiveSessionStatus, Plan } from '@shared/ipc-contract'
import type { StatusDotVariants } from '@/components/ui/status-dot'

export function agentStatusDot(status: LiveSessionStatus): StatusDotVariants['variant'] {
  switch (status) {
    case 'running':
    case 'starting': return 'running'
    case 'suspended': return 'suspended'
    case 'blocked': return 'blocked'
    case 'error': return 'error'
    default: return 'idle'
  }
}

/** The plan says it is running, but the session working on it has stopped. */
export function isPlanInterrupted(plan: Pick<Plan, 'status'> | null, status: LiveSessionStatus | undefined): boolean {
  return plan?.status === 'running'
    && (status === 'idle' || status === 'suspended' || status === 'error' || status === 'inactive')
}

/** Only agency agents with an SDK session can reconnect; a solo failure shows in the chat. */
export function reconnectableAgents(agents: Agent[], agencyId: string | null | undefined): Agent[] {
  if (!agencyId || agents.length < 2) return []
  return agents.filter(agent => agent.status === 'error' && agent.sdkSessionId)
}

/** Git prints renames as `old => new` or `src/{old => new}/file`; the diff pane uses the new path. */
export function numstatPath(file: string): string {
  const braces = /^(.*)\{.* => (.*)\}(.*)$/.exec(file)
  if (braces) return `${braces[1]}${braces[2]}${braces[3]}`.replace('//', '/')
  return file.split(' => ').pop() ?? file
}
