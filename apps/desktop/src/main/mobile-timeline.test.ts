import { describe, expect, it } from 'vitest'
import type { ContentBlock, TranscriptEvent } from '../shared/ipc-contract'
import { buildMobileTimeline, isSubagentProse, liveActivityLabel } from './mobile-timeline'
import { englishT } from '../shared/i18n/test-translate'

let sequence = 0
function event(role: 'user' | 'assistant', content: ContentBlock[], extra: Partial<TranscriptEvent> = {}): TranscriptEvent {
  sequence += 1
  return {
    uuid: `event-${sequence}`, parentUuid: null, timestamp: new Date(sequence * 1000).toISOString(),
    kind: role, role, isMeta: false, isSidechain: false, model: null, content,
    parentToolUseId: null, systemSubtype: null, ...extra,
  }
}

describe('buildMobileTimeline', () => {
  it('interleaves prose with one collapsed entry per run of tool calls', () => {
    const timeline = buildMobileTimeline(englishT, [
      event('user', [{ type: 'text', text: 'fix the build' }]),
      event('assistant', [{ type: 'text', text: 'Looking first.' }]),
      event('assistant', [
        { type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'a.ts' } },
        { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: 'b.ts' } },
      ]),
      event('user', [
        { type: 'tool_result', tool_use_id: 'r1', content: 'ok' },
        { type: 'tool_result', tool_use_id: 'r2', content: 'ok' },
      ]),
      event('assistant', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'pnpm test' } }]),
      event('user', [{ type: 'tool_result', tool_use_id: 'b1', content: 'fail', is_error: true }]),
      event('assistant', [{ type: 'text', text: 'Fixed it.' }]),
    ], 's-1', 'a-1')

    expect(timeline.map((e) => e.message?.message.content ?? e.activity?.label)).toEqual([
      'fix the build',
      'Looking first.',
      'Read 2 files',
      'Ran pnpm test',
      'Fixed it.',
    ])
    const commands = timeline[3]!.activity!
    expect(commands.failed).toBe(true)
    expect(commands.items).toEqual([{ label: 'Ran pnpm test', failed: true }])
    expect(timeline[2]!.activity!.items.map((i) => i.label)).toEqual(['Read a.ts', 'Read b.ts'])
    expect(new Set(timeline.map((e) => e.uuid)).size).toBe(timeline.length)
    expect(timeline.every((e) => e.sessionId === 's-1' && e.agentLocalId === 'a-1')).toBe(true)
  })

  it('gives prose split across phases of one event distinct cursors', () => {
    const shared = event('assistant', [
      { type: 'text', text: 'Before.' },
      { type: 'tool_use', id: 'g', name: 'Grep', input: { pattern: 'x' } },
      { type: 'text', text: 'After.' },
      { type: 'tool_use', id: 'g2', name: 'Grep', input: { pattern: 'y' } },
    ])
    const timeline = buildMobileTimeline(englishT, [event('user', [{ type: 'text', text: 'go' }]), shared], 's', 'a')
    const prose = timeline.filter((e) => e.message && e.message.type === 'assistant')
    expect(prose.map((e) => e.uuid)).toEqual([shared.uuid, `${shared.uuid}#1`])
  })

  it('drops sidechain and meta events', () => {
    const timeline = buildMobileTimeline(englishT, [
      event('user', [{ type: 'text', text: 'hi' }]),
      event('assistant', [{ type: 'text', text: 'sub-agent chatter' }], { isSidechain: true }),
      event('user', [{ type: 'text', text: 'caveat' }], { isMeta: true }),
      event('assistant', [{ type: 'text', text: 'hello' }]),
    ], 's', 'a')
    expect(timeline.map((e) => e.message?.message.content)).toEqual(['hi', 'hello'])
  })
})

describe('liveActivityLabel', () => {
  it('describes the newest tool call in present tense', () => {
    expect(liveActivityLabel(englishT, {
      type: 'assistant',
      message: { content: [
        { type: 'text', text: 'checking' },
        { type: 'tool_use', id: '1', name: 'Read', input: { file_path: 'a.ts' } },
        { type: 'tool_use', id: '2', name: 'Bash', input: { command: "/bin/zsh -lc 'pnpm test'" } },
      ] },
    })).toBe('Running pnpm test')
  })

  it('ignores messages without tool calls', () => {
    expect(liveActivityLabel(englishT, { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } })).toBeNull()
    expect(liveActivityLabel(englishT, { type: 'user', message: { content: 'hi' } })).toBeNull()
    expect(liveActivityLabel(englishT, null)).toBeNull()
  })
})

it('tells a subagent\'s words from its work and from the main agent', () => {
  const message = (parent: string | null, content: unknown) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content } })
  expect(isSubagentProse(message('call', [{ type: 'text', text: 'hi' }]))).toBe(true)
  expect(isSubagentProse(message('call', 'look around'))).toBe(true)
  expect(isSubagentProse(message('call', [{ type: 'tool_use', id: '1', name: 'Read', input: {} }]))).toBe(false)
  expect(isSubagentProse(message(null, [{ type: 'text', text: 'hi' }]))).toBe(false)
  expect(isSubagentProse(undefined)).toBe(false)
})
