import { describe, expect, it } from 'vitest'
import type { ContentBlock, LiveSessionStatus, TranscriptEvent } from './ipc-contract'
import { asSubagentEvent, mergeSubagentEvents, subagentStatus } from './subagents'
import { groupTranscript } from './transcript-grouping'

function event(uuid: string, role: 'user' | 'assistant' | 'system', content: ContentBlock[], extra: Partial<TranscriptEvent> = {}): TranscriptEvent {
  return { uuid, parentUuid: null, timestamp: '2026-01-01T00:00:00Z', kind: role, role, isMeta: false, isSidechain: false, model: null, content, parentToolUseId: null, systemSubtype: null, ...extra }
}
const text = (value: string): ContentBlock[] => [{ type: 'text', text: value }]
const call = event('call', 'assistant', [{ type: 'tool_use', id: 'id', name: 'Agent', input: {} }])
const result = (is_error = false) => event('result', 'user', [{ type: 'tool_result', tool_use_id: 'id', content: '', is_error }])
const task = (subtype: string) => event(subtype, 'system', [], { systemSubtype: subtype, parentToolUseId: 'id' })
const stop = event('stop', 'system', [], { systemSubtype: 'interrupted' })

describe('subagents', () => {
  it('starts a turn with the prompt it was given', () => {
    const prompt = asSubagentEvent(event('p', 'user', text('look around')))
    expect(prompt).toMatchObject({ systemSubtype: 'delegated-task', isSidechain: true })
    expect(asSubagentEvent(result()).kind).toBe('user')
    expect(groupTranscript([prompt, event('a', 'assistant', text('done'))]).map((item) => item.type)).toEqual(['event', 'turn'])
  })

  it('joins saved and streamed work without repeats', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => event(id, 'assistant', text(id))) as [TranscriptEvent, TranscriptEvent, TranscriptEvent]
    expect(mergeSubagentEvents([a, b], [b, c])).toEqual([a, b, c])
    expect(mergeSubagentEvents([], [c])).toEqual([c])
  })

  it.each<[string, TranscriptEvent[], LiveSessionStatus, LiveSessionStatus]>([
    ['working', [call, task('task_started')], 'running', 'running'],
    ['finished', [call, task('task_started'), task('task_notification'), result()], 'running', 'completed'],
    ['failed', [call, result(true)], 'running', 'error'],
    ['in the background while its session waits', [call, task('task_started'), result()], 'suspended', 'running'],
    ['done in the background', [call, task('task_started'), result(), task('task_notification')], 'running', 'completed'],
    ['in the background when its session failed', [call, task('task_started'), result()], 'error', 'completed'],
    ['interrupted, with a later turn running', [call, task('task_started'), stop, event('next', 'user', text('go on'))], 'running', 'inactive'],
    ['finished before an interruption', [call, result(), stop], 'suspended', 'completed'],
    ['cut off by a restart', [call], 'inactive', 'inactive'],
    ['not in the stream', [], 'running', 'completed'],
  ])('knows one is %s', (_name, stream, status, expected) => {
    expect(subagentStatus(stream, 'id', status)).toBe(expected)
  })
})
