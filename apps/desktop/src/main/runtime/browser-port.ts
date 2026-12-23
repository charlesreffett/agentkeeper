import type { SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'

// The in-app browser lives in the client. A runtime with no attached client
// has no tabs to close and offers agents no browser tools.
export interface BrowserPort {
  closeSessionTabs(sessionLocalId: string, owner?: 'user' | 'agent'): void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agentTools(callerId: string): SdkMcpToolDefinition<any>[]
}

let port: BrowserPort | null = null

export function setBrowserPort(next: BrowserPort | null): void {
  port = next
}

export function closeSessionTabs(sessionLocalId: string, owner?: 'user' | 'agent'): void {
  port?.closeSessionTabs(sessionLocalId, owner)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function browserAgentTools(callerId: string): SdkMcpToolDefinition<any>[] {
  return port?.agentTools(callerId) ?? []
}
