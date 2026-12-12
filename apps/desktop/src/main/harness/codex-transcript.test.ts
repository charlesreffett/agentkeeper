import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { groupTranscript } from '../../shared/transcript-grouping'
import { codexImagesFromResponseItem, normalizeCodexTranscriptEvent, readCodexTranscript } from './codex-transcript'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => fs.promises.rm(root, { recursive: true, force: true })))
})

describe('Codex transcript reader', () => {
  it('normalizes conversational messages, including commentary', () => {
    expect(normalizeCodexTranscriptEvent({
      timestamp: '2026-09-09T12:00:00Z', type: 'event_msg',
      payload: { type: 'user_message', message: 'Hello' },
    }, 'thread:0')).toMatchObject({ uuid: 'thread:0', role: 'user', content: [{ type: 'text', text: 'Hello' }] })
    expect(normalizeCodexTranscriptEvent({
      type: 'event_msg', payload: { type: 'agent_message', message: 'Working', phase: 'commentary' },
    }, 'thread:1')).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'Working' }] })
    expect(normalizeCodexTranscriptEvent({
      type: 'event_msg', payload: { type: 'agent_message', message: 'Done', phase: 'final_answer' },
    }, 'thread:2')).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'Done' }] })
  })

  it('normalizes current item_completed messages and activity, ignoring injected prompt context', () => {
    const item = (item: Record<string, unknown>) => ({ timestamp: '2026-09-09T22:56:06Z', type: 'event_msg', payload: { type: 'item_completed', item } })
    expect(normalizeCodexTranscriptEvent(
      item({ type: 'UserMessage', id: 'item-1', content: [{ type: 'text', text: 'test', text_elements: [] }] }), 't:0',
    )).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'test' }] })
    expect(normalizeCodexTranscriptEvent(
      item({ type: 'AgentMessage', content: [{ type: 'Text', text: 'Ready.' }], phase: 'final_answer' }), 't:1',
    )).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'Ready.' }] })
    expect(normalizeCodexTranscriptEvent(
      item({ type: 'AgentMessage', content: [{ type: 'Text', text: 'Looking…' }], phase: 'commentary' }), 't:2',
    )).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'Looking…' }] })
    expect(normalizeCodexTranscriptEvent(item({ type: 'Reasoning', id: 'rs_1', summary_text: [], raw_content: [] }), 't:3')).toBeNull()
    expect(normalizeCodexTranscriptEvent(item({ type: 'ContextCompaction', id: 'c1' }), 't:3')).toBeNull()
    expect(normalizeCodexTranscriptEvent({
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<recommended_plugins>…' }] },
    }, 't:4')).toBeNull()
  })

  it('restores completed activity in the shape the live stream produces', () => {
    const item = (item: Record<string, unknown>) => ({
      timestamp: '2026-09-09T22:56:06Z', type: 'event_msg',
      payload: { type: 'item_completed', item, started_at_ms: 1_000, completed_at_ms: 3_500 },
    })
    expect(normalizeCodexTranscriptEvent(item({
      type: 'CommandExecution', id: 'exec-1', command: ['/bin/zsh', '-lc', "echo 'hi'"],
      status: 'failed', aggregated_output: 'boom', exit_code: 1,
    }), 't:0')?.content).toEqual([
      { type: 'tool_use', id: 'exec-1', name: 'Bash', input: { command: `/bin/zsh -lc 'echo '\\''hi'\\'''` } },
      { type: 'tool_result', tool_use_id: 'exec-1', content: 'boom', is_error: true, exit_code: 1, duration_ms: 2_500 },
    ])
    expect(normalizeCodexTranscriptEvent(item({
      type: 'FileChange', id: 'exec-2', status: 'completed',
      changes: { '/repo/a.ts': { type: 'add', content: 'x' }, '/repo/b.ts': { type: 'update', unified_diff: '' } },
    }), 't:1')?.content).toMatchObject([
      { type: 'tool_use', id: 'exec-2:0', name: 'Create', input: { file_path: '/repo/a.ts' } },
      { type: 'tool_result', tool_use_id: 'exec-2:0', is_error: false },
      { type: 'tool_use', id: 'exec-2:1', name: 'Edit', input: { file_path: '/repo/b.ts' } },
      { type: 'tool_result', tool_use_id: 'exec-2:1' },
    ])
    expect(normalizeCodexTranscriptEvent(item({
      type: 'McpToolCall', id: 'exec-3', server: 'agentkeeper', tool: 'get_plan', arguments: { id: 'p' },
      status: 'completed', result: { content: [{ type: 'text', text: '{}' }], isError: false },
    }), 't:2')?.content).toMatchObject([
      { type: 'tool_use', name: 'mcp__agentkeeper__get_plan', input: { id: 'p' } },
      { type: 'tool_result', tool_use_id: 'exec-3', content: [{ type: 'text', text: '{}' }], is_error: false },
    ])
    expect(normalizeCodexTranscriptEvent(item({ type: 'Reasoning', id: 'rs', summary_text: ['Weighing options'] }), 't:3')?.content)
      .toEqual([{ type: 'thinking', thinking: 'Weighing options' }])
    expect(normalizeCodexTranscriptEvent({
      timestamp: '2026-09-09T22:56:07Z', type: 'event_msg', payload: { type: 'turn_aborted', reason: 'interrupted' },
    }, 't:4')).toMatchObject({ kind: 'system', systemSubtype: 'interrupted' })
  })

  it('tolerates id-less items and malformed file URLs', () => {
    const item = (item: Record<string, unknown>) => ({ type: 'event_msg', payload: { type: 'item_completed', item } })
    expect(normalizeCodexTranscriptEvent(item({ type: 'ImageView', path: 'file:///tmp/100%.png' }), 't:9')?.content).toEqual([
      { type: 'tool_use', id: 't:9', name: 'Read', input: { file_path: '/tmp/100%.png' } },
      { type: 'tool_result', tool_use_id: 't:9', content: '' },
    ])
  })

  it('keeps the work of a turn cut off by a usage limit after a reload', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-codex-transcript-'))
    temporaryRoots.push(root)
    const day = path.join(root, '2026', '12', '12')
    await fs.promises.mkdir(day, { recursive: true })
    const sessionId = '01a26baf-73a2-7c33-9b45-236724e1c639'
    const ic = (timestamp: string, item: Record<string, unknown>) =>
      JSON.stringify({ timestamp, type: 'event_msg', payload: { type: 'item_completed', item } })
    await fs.promises.writeFile(path.join(day, `rollout-2026-12-12T14-16-30-${sessionId}.jsonl`), [
      ic('2026-12-12T19:39:33Z', { type: 'UserMessage', content: [{ type: 'text', text: 'Check both phases' }] }),
      ic('2026-12-12T19:39:36Z', { type: 'AgentMessage', content: [{ type: 'Text', text: 'Checking both phases.' }], phase: 'commentary' }),
      ic('2026-12-12T19:39:42Z', { type: 'CommandExecution', id: 'exec-1', command: ['/bin/zsh', '-lc', 'pnpm test'], status: 'completed', aggregated_output: 'ok', exit_code: 0 }),
      JSON.stringify({ timestamp: '2026-12-12T19:42:54Z', type: 'event_msg', payload: {
        type: 'task_complete', last_agent_message: null, error: { message: 'You’ve hit your usage limit.' },
      } }),
    ].join('\n'))

    const transcript = await readCodexTranscript(root, '/workspace/project', sessionId)
    const items = groupTranscript(transcript!.events)

    expect(items.map((item) => item.type)).toEqual(['event', 'turn'])
    const turn = items[1]!.type === 'turn' ? items[1]!.turn : null
    expect(turn?.finalEvent).toBeNull()
    expect(turn?.phases).toHaveLength(1)
    expect(turn?.phases[0]!.narrative[0]!.block).toEqual({ type: 'text', text: 'Checking both phases.' })
    expect(turn?.phases[0]!.groups[0]!.category).toBe('commands')
  })

  it('normalizes persisted Codex input images', () => {
    expect(codexImagesFromResponseItem({
      type: 'response_item',
      payload: {
        type: 'message', role: 'user',
        content: [{ type: 'input_image', image_url: 'data:image/png;base64,aW1hZ2U=' }],
      },
    })).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' } }])
  })

  it('finds a date-partitioned rollout and restores its conversation', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-codex-transcript-'))
    temporaryRoots.push(root)
    const day = path.join(root, '2026', '09', '09')
    await fs.promises.mkdir(day, { recursive: true })
    const sessionId = '01a08847-7b0e-7f02-a69e-2b80852e8c43'
    const file = path.join(day, `rollout-2026-09-09T12-00-00-${sessionId}.jsonl`)
    await fs.promises.writeFile(file, [
      JSON.stringify({ type: 'session_meta', payload: { cli_version: '1.2.3', git: { branch: 'fix/test' } } }),
      JSON.stringify({ timestamp: '2026-09-09T12:00:01Z', type: 'event_msg', payload: { type: 'user_message', message: 'Test' } }),
      JSON.stringify({ timestamp: '2026-09-09T12:00:02Z', type: 'event_msg', payload: { type: 'agent_message', message: 'Ready', phase: 'final_answer' } }),
    ].join('\n'))

    const transcript = await readCodexTranscript(root, '/workspace/project', sessionId)

    expect(transcript).toMatchObject({ id: sessionId, path: file, gitBranch: 'fix/test', versions: ['1.2.3'] })
    expect(transcript?.events.map((event) => [event.role, event.content[0]])).toEqual([
      ['user', { type: 'text', text: 'Test' }],
      ['assistant', { type: 'text', text: 'Ready' }],
    ])
  })

  it('reattaches persisted images to the restored user message', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-codex-transcript-'))
    temporaryRoots.push(root)
    const day = path.join(root, '2026', '09', '09')
    await fs.promises.mkdir(day, { recursive: true })
    const sessionId = '01a08847-7b0e-7f02-a69e-2b80852e8c44'
    const file = path.join(day, `rollout-2026-09-09T12-00-00-${sessionId}.jsonl`)
    await fs.promises.writeFile(file, [
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [
        { type: 'input_text', text: 'Inspect this' },
        { type: 'input_image', image_url: 'data:image/png;base64,aW1hZ2U=' },
      ] } }),
      JSON.stringify({ timestamp: '2026-09-09T12:00:01Z', type: 'event_msg', payload: {
        type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Inspect this' }] },
      } }),
    ].join('\n'))

    const transcript = await readCodexTranscript(root, '/workspace/project', sessionId)

    expect(transcript?.events[0]).toMatchObject({ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' } },
      { type: 'text', text: 'Inspect this' },
    ] })
  })
})
