import type { BrowserEvidence } from './ipc-contract'

/** One agent browser operation, sent by the runtime to the client hosting the browser. */
export interface BrowserToolRequest {
  op: 'open' | 'navigate' | 'snapshot' | 'click' | 'type' | 'press' | 'screenshot' | 'evidence'
    | 'console' | 'networkErrors' | 'waitFor' | 'evalPrepare' | 'evalRun' | 'close'
  sessionLocalId: string
  projectPath: string | null
  args: Record<string, unknown>
}

// A type alias, not an interface, so it satisfies the SDK's index-signature result type.
export type BrowserToolResult = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
  isError?: boolean
}

export interface BrowserEvidenceCapture {
  evidence: Omit<BrowserEvidence, 'revision' | 'sessionLocalId'>
  tabDescription: string
}
