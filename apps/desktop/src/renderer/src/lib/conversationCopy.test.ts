import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@shared/ipc-contract'
import { exportConversation, forkPrompt } from './conversationCopy'

function message(role: 'assistant' | 'user', text: string): TranscriptEvent {
  return { role, kind: role, content: [{ type: 'text', text }] } as TranscriptEvent
}

describe('conversation copies', () => {
  it('includes only visible chat text in forks and exports', () => {
    const events = [
      message('user', 'Hello'),
      { ...message('assistant', 'secret'), isMeta: true },
      { ...message('user', 'secret'), isSidechain: true },
      { ...message('assistant', 'secret'), parentToolUseId: 'tool' },
      { ...message('assistant', 'World'), content: [
        { type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'World' },
      ] } as TranscriptEvent,
    ]
    expect(exportConversation(events)).toBe('## user\n\nHello\n\n## assistant\n\nWorld')
    expect(forkPrompt(events)).toContain('World')
    expect(forkPrompt(events)).not.toContain('secret')
  })
  it('bounds draft history while exporting the entire visible conversation', () => {
    const events = [message('user', 'Objective'), message('assistant', 'a'.repeat(50000) + 'latest')]
    expect(forkPrompt(events)).toContain('Objective')
    expect(forkPrompt(events)).toContain('latest')
    expect(forkPrompt(events).length).toBeLessThan(28000)
    expect(exportConversation(events).length).toBeGreaterThan(50000)
    expect(forkPrompt([])).toBe('')
  })
})
