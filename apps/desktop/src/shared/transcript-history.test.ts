import { describe, expect, it, vi } from 'vitest'
import type { SessionTranscript, TranscriptEvent } from './ipc-contract'
import { historyPrefix, readAgentEvents } from './transcript-history'
import { responseLanguageNote } from './session-language'

function message(role: 'assistant' | 'user', text: string): TranscriptEvent {
  return { role, kind: role, content: [{ type: 'text', text }] } as TranscriptEvent
}

describe('transcript transfer', () => {
  it('preserves segment order and original harness labels without nesting previous handoffs', async () => {
    const first = message('user', 'do the work')
    const second = message('user', historyPrefix([first], 'do the work') + 'continue')
    const read = vi.fn(async (_cwd, id) => ({ events: [id === 'one' ? first : second] } as SessionTranscript))
    const events = await readAgentEvents({
      transcriptHistory: [{ harnessId: 'claude-code', sdkSessionId: 'one' }],
      harnessId: 'codex', sdkSessionId: 'two',
    }, '/worktree', read)
    expect(read.mock.calls).toEqual([['/worktree', 'one', 'claude-code'], ['/worktree', 'two', 'codex']])
    expect(events.map(e => e.harnessId)).toEqual(['claude-code', 'codex'])
    expect(events[1]?.content).toEqual([{ type: 'text', text: 'continue' }])
    expect(historyPrefix(events, 'do the work').match(/<agentkeeper-history>/g)).toHaveLength(1)
  })

  it('hides a reply-language note from the user turn it rode along with', async () => {
    const noted = message('user', responseLanguageNote('fr') + 'next step')
    const alone = { ...message('user', 'x'), content: [{ type: 'text', text: responseLanguageNote('fr') }, { type: 'image', source: {} }] } as TranscriptEvent
    const read = vi.fn(async () => ({ events: [noted, alone] } as SessionTranscript))
    const events = await readAgentEvents({ harnessId: 'claude-code', sdkSessionId: 'one' }, null, read)
    expect(events[0]?.content).toEqual([{ type: 'text', text: 'next step' }])
    expect(events[1]?.content).toEqual([{ type: 'image', source: {} }])
  })

  it('prioritizes recent visible text and excludes internal blocks and side conversations', () => {
    const latest = message('assistant', 'current progress')
    latest.content.push({ type: 'thinking', thinking: 'private' }, { type: 'tool_result', tool_use_id: '1', content: 'secret' })
    const prefix = historyPrefix([
      message('user', 'oldest'),
      message('assistant', 'x'.repeat(40_000)),
      { ...message('user', 'hidden'), isMeta: true },
      { ...message('assistant', 'side task'), isSidechain: true },
      latest,
    ], 'goal')
    expect(prefix).toContain('goal')
    expect(prefix).toContain('current progress')
    expect(prefix).not.toMatch(/private|secret|hidden|side task|oldest/)
    expect(prefix.length).toBeLessThan(25_000)
  })
})
