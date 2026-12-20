import { describe, expect, it } from 'vitest'
import { findMessageMatch } from './session-search'
import type { TranscriptEvent } from './ipc-contract'
const event = (overrides: Partial<TranscriptEvent> = {}): TranscriptEvent => ({
  uuid: '1', parentUuid: null, timestamp: '', kind: 'assistant', role: 'assistant',
  isMeta: false, isSidechain: false, model: null, content: [{ type: 'text', text: 'Find literal [SQL] here' }],
  parentToolUseId: null, systemSubtype: null, ...overrides,
})
describe('message search', () => {
  it('matches literal text regardless of case', () => {
    expect(findMessageMatch([event()], '[sql]')).toBe('Find literal [SQL] here')
    expect(findMessageMatch([event()], '.*')).toBeNull()
    expect(findMessageMatch([event()], ' ')).toBeNull()
  })
  it('excludes internal events and tool payloads', () => {
    for (const overrides of [{ isMeta: true }, { isSidechain: true }, { kind: 'system' as const },
      { content: [{ type: 'thinking' as const, thinking: '[SQL]' }] }]) {
      expect(findMessageMatch([event(overrides)], '[SQL]')).toBeNull()
    }
  })
  it('shows context around matches far into a message', () => {
    const snippet = findMessageMatch([event({ content: [{ type: 'text', text: 'x'.repeat(500) + 'needle' + 'y'.repeat(500) }] })], 'needle')!
    expect(snippet).toContain('needle')
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.length).toBeLessThan(220)
  })
})
