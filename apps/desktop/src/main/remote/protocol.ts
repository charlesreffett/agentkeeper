import type { Attachment } from '../../shared/ipc-contract'

/** Validate a client-supplied attachments array down to well-formed entries. */
export function parseAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return []
  const out: Attachment[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const a = item as Record<string, unknown>
    if (typeof a.name !== 'string' || typeof a.mimeType !== 'string' || typeof a.content !== 'string') continue
    out.push({ name: a.name, mimeType: a.mimeType, content: a.content })
  }
  return out
}

/** Application contract, separate from MCP transport negotiation. */
export function connectionCapabilities() {
  return { protocolVersion: 1, minProtocolVersion: 1, capabilities: ['authoritative-refresh', 'subscriptions', 'no-control-replay', 'device-pairing'], controlReplay: false }
}

export function acceptsProtocol(version: string | undefined): boolean {
  return version === undefined || version === '1'
}
