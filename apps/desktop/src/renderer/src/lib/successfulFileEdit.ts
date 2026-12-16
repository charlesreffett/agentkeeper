import type { TranscriptEvent } from '@shared/ipc-contract'

const fileEditTools = new Set(['edit', 'write', 'multiedit', 'notebookedit', 'create', 'delete', 'patch', 'apply_patch'])

export function hasSuccessfulFileEdit(event: TranscriptEvent, earlier: readonly TranscriptEvent[], count = earlier.length): boolean {
  if (event.isSidechain || event.parentToolUseId) return false
  for (const block of event.content) {
    if (block.type !== 'tool_result' || block.is_error || !block.tool_use_id) continue
    for (let i = count; i >= 0; i--) {
      const candidate = i === count ? event : earlier[i]!
      const use = candidate.content.find(part => part.type === 'tool_use' && part.id === block.tool_use_id)
      if (use?.type !== 'tool_use') continue
      if (!candidate.isSidechain && !candidate.parentToolUseId &&
        (use.toolKind ? ['edit', 'delete', 'move'].includes(use.toolKind) : fileEditTools.has(use.name.toLowerCase()))) {
        return true
      }
      break
    }
  }
  return false
}
