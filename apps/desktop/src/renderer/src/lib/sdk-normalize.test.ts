import { hasSuccessfulFileEdit } from './successfulFileEdit'
import { describe, expect, it } from 'vitest'
import { harnessStreamToTranscriptEvent, mergeThinkingChunk, sdkMessageToTranscriptEvent, stampCompletion } from './sdk-normalize'

describe('harness activity normalization', () => {
  it('preserves Claude thinking and tool blocks', () => {
    const event = sdkMessageToTranscriptEvent({ type: 'assistant', message: { role: 'assistant', content: [
      { type: 'thinking', thinking: 'inspect' },
      { type: 'tool_use', id: 'r', name: 'Read', input: { file_path: 'a.ts' } },
    ] } })
    expect(event?.content.map((block) => block.type)).toEqual(['thinking', 'tool_use'])
  })

  it('normalizes OpenCode reasoning and tool snapshots through canonical blocks', () => {
    const reasoning = sdkMessageToTranscriptEvent({ type: 'assistant', uuid: 'part-reasoning', message: {
      role: 'assistant', content: [{ type: 'thinking', thinking: 'inspect' }],
    } })
    const tool = sdkMessageToTranscriptEvent({ type: 'assistant', uuid: 'call-1', message: {
      role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: 'read', input: { filePath: 'a.ts' } }],
    } })
    expect(reasoning?.uuid).toBe('part-reasoning')
    expect(reasoning?.content[0]?.type).toBe('thinking')
    expect(tool?.content[0]?.type).toBe('tool_use')
  })

  it('normalizes Codex reasoning, commands, file changes, and tools', () => {
    const fixtures = [
      { type: 'reasoning', text: 'think' },
      { type: 'command_execution', command: 'pwd', aggregated_output: '/tmp', exit_code: 0 },
      { type: 'file_change', changes: [{ path: 'a.ts' }], status: 'completed' },
      { type: 'mcp_tool_call', name: 'lookup', arguments: { q: 'x' }, result: 'ok' },
    ]
    const events = fixtures.map((item, index) => harnessStreamToTranscriptEvent({
      type: 'stream_event', provider: 'codex', event: { type: 'item.completed', item: { id: `i${index}`, ...item } },
    }))
    expect(events.map((event) => event?.content[0]?.type)).toEqual(['thinking', 'tool_use', 'tool_use', 'tool_use'])
  })

  it('preserves each Codex file-change operation and path', () => {
    const event = harnessStreamToTranscriptEvent({
      provider: 'codex',
      event: { type: 'item.completed', item: { id: 'change', type: 'file_change', status: 'completed', changes: [
        { path: 'created.txt', kind: 'add' },
        { path: 'edited.txt', kind: 'update' },
        { path: 'deleted.txt', kind: 'delete' },
      ] } },
    })
    const uses = event?.content.filter((block) => block.type === 'tool_use') ?? []
    expect(uses.map((block) => block.name)).toEqual(['Create', 'Edit', 'Delete'])
    expect(uses.map((block) => block.input)).toEqual([
      expect.objectContaining({ file_path: 'created.txt' }),
      expect.objectContaining({ file_path: 'edited.txt' }),
      expect.objectContaining({ file_path: 'deleted.txt' }),
    ])
  })

  for (const provider of ['cursor', 'grok', 'copilot']) {
    it(`normalizes ${provider} ACP thought and tool updates`, () => {
      const thought = harnessStreamToTranscriptEvent({ provider, event: { params: { update: {
        sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking' },
      } } } })
      const tool = harnessStreamToTranscriptEvent({ provider, event: { params: { update: {
        sessionUpdate: 'tool_call_update', toolCallId: 't', title: 'Shell', rawInput: { command: 'pwd' }, rawOutput: 'ok', status: 'completed',
      } } } })
      expect(thought?.content[0]?.type).toBe('thinking')
      expect(tool?.content.map((block) => block.type)).toEqual(['tool_use', 'tool_result'])
    })
  }

  it('recognizes completed native edit tools and ignores failed, shell, and subagent activity', () => {
    const call = (name: string) => sdkMessageToTranscriptEvent({
      type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tool', name }] },
    })!
    const result = (failed: boolean, subagent = false) => sdkMessageToTranscriptEvent({
      type: 'user', ...(subagent ? { parent_tool_use_id: 'agent' } : {}),
      message: { content: [{ type: 'tool_result', tool_use_id: 'tool', is_error: failed }] },
    })!
    expect(hasSuccessfulFileEdit(result(false), [call('Write')])).toBe(true)
    expect(hasSuccessfulFileEdit(result(true), [call('Edit')])).toBe(false)
    expect(hasSuccessfulFileEdit(result(false), [call('Bash')])).toBe(false)
    expect(hasSuccessfulFileEdit(result(false, true), [call('Edit')])).toBe(false)
    expect(hasSuccessfulFileEdit(result(false), [{ ...call('Edit'), isSidechain: true }])).toBe(false)

    const codex = (status: string) => harnessStreamToTranscriptEvent({
      provider: 'codex',
      event: { type: 'item.completed', item: { id: 'change', type: 'file_change', status, changes: [{ path: 'file.txt' }] } },
    })!
    expect(hasSuccessfulFileEdit(codex('completed'), [])).toBe(true)
    expect(hasSuccessfulFileEdit(codex('failed'), [])).toBe(false)

    const acp = (update: object) => harnessStreamToTranscriptEvent({
      provider: 'cursor', event: { params: { update: { toolCallId: 'tool', ...update } } },
    })!
    const finish = acp({ sessionUpdate: 'tool_call_update', status: 'completed' })
    expect(hasSuccessfulFileEdit(finish, [acp({ sessionUpdate: 'tool_call', title: 'Update settings', kind: 'edit' })])).toBe(true)
    expect(hasSuccessfulFileEdit(finish, [acp({ sessionUpdate: 'tool_call', title: 'Edit', kind: 'execute' })])).toBe(false)
  })

  it('folds consecutive ACP thought chunks into one thinking block', () => {
    const chunk = (text: string) => harnessStreamToTranscriptEvent({ provider: 'cursor', event: { params: { update: {
      sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text },
    } } } })!
    const first = chunk('The')
    expect(mergeThinkingChunk('cursor', first, chunk(' user'))).toBe(true)
    expect(mergeThinkingChunk('cursor', first, chunk(' is testing'))).toBe(true)
    expect(first.content).toEqual([{ type: 'thinking', thinking: 'The user is testing' }])
  })

  it('does not fold Codex reasoning items, which arrive complete', () => {
    const reasoning = (text: string) => harnessStreamToTranscriptEvent({ provider: 'codex', event: { type: 'item.completed', item: { id: text, type: 'reasoning', text } } })!
    expect(mergeThinkingChunk('codex', reasoning('one'), reasoning('two'))).toBe(false)
  })

  it('shows a started Codex command as running, then records exit code and runtime', () => {
    const started = harnessStreamToTranscriptEvent({
      provider: 'codex', event: { type: 'item.started', item: { id: 'c', type: 'command_execution', command: 'ls' } },
    })!
    expect(started.content).toEqual([{ type: 'tool_use', id: 'c', name: 'Bash', input: { command: 'ls' } }])
    started.timestamp = '2026-01-01T00:00:00.000Z'
    const completed = harnessStreamToTranscriptEvent({
      provider: 'codex', event: { type: 'item.completed', item: { id: 'c', type: 'command_execution', command: 'ls', aggregated_output: 'x', exit_code: 2 } },
    })!
    completed.timestamp = '2026-01-01T00:00:02.500Z'
    stampCompletion(started, completed)
    expect(completed.timestamp).toBe(started.timestamp)
    expect(completed.content[1]).toMatchObject({ type: 'tool_result', is_error: true, exit_code: 2, duration_ms: 2500 })
  })
})

it('preserves Codex delegation prompts and worker states from start to completion', () => {
  const item = { id: 'delegate', type: 'collab_tool_call', tool: 'spawn_agent', prompt: 'Review parser', receiver_thread_ids: ['worker'], agents_states: { worker: { status: 'running' } } }
  const normalize = (type: string) => harnessStreamToTranscriptEvent({ type: 'stream_event', provider: 'codex', event: { type, item } })
  expect(normalize('item.started')?.content).toEqual([{ type: 'tool_use', id: 'delegate', name: 'spawn_agent', input: item }])
  expect(normalize('item.completed')?.content).toHaveLength(2)
})
