import { describe, expect, it } from 'vitest'
import { codexApprovalPolicy, codexApprovalRequest, toExecItem } from './codex-turns'

describe('toExecItem', () => {
  it('maps command executions to the exec shape the transcript renders', () => {
    expect(toExecItem({ type: 'commandExecution', id: 'c1', command: 'ls', aggregatedOutput: 'a\n', exitCode: 0, status: 'completed' }))
      .toEqual({ id: 'c1', type: 'command_execution', command: 'ls', aggregated_output: 'a\n', exit_code: 0, status: 'completed' })
  })

  it('maps file changes, reasoning and agent messages', () => {
    expect(toExecItem({ type: 'fileChange', id: 'f', status: 'completed', changes: [{ path: '/r/a.ts', kind: { type: 'update', move_path: null }, diff: '-a\n+b' }] }))
      .toEqual({ id: 'f', type: 'file_change', status: 'completed', changes: [{ path: '/r/a.ts', kind: 'update', diff: '-a\n+b' }] })
    expect(toExecItem({ type: 'reasoning', id: 'r', summary: ['one', 'two'], content: [] })).toMatchObject({ type: 'reasoning', text: 'one\n\ntwo' })
    expect(toExecItem({ type: 'agentMessage', id: 'm', text: 'hi' })).toMatchObject({ type: 'agent_message', text: 'hi' })
    expect(toExecItem({ type: 'userMessage', id: 'u' })).toBeNull()
  })
})

describe('codexApprovalRequest', () => {
  it('maps a command approval with Codex decision ids', () => {
    const request = codexApprovalRequest('item/commandExecution/requestApproval', { itemId: 'exec-1', command: "/bin/zsh -lc 'touch x'", cwd: '/p' }, '/p', new Map())
    expect(request).toMatchObject({ id: 'exec-1', kind: 'command', command: "/bin/zsh -lc 'touch x'", cwd: '/p' })
    expect(request?.options.map(o => o.id)).toEqual(['accept', 'acceptForSession', 'decline'])
  })

  it('shows the started file change for a file approval', () => {
    const items = new Map([['f1', { type: 'fileChange', id: 'f1', changes: [{ path: '/p/src/a.ts', diff: '-a\n+b' }] }]])
    expect(codexApprovalRequest('item/fileChange/requestApproval', { itemId: 'f1' }, '/p', items))
      .toMatchObject({ kind: 'file-edit', title: 'src/a.ts', filePath: '/p/src/a.ts', diff: '-a\n+b' })
  })
})

describe('codexApprovalPolicy', () => {
  it('asks only outside full access and only when someone can answer', () => {
    expect(codexApprovalPolicy('workspace-write', true)).toBe('untrusted')
    expect(codexApprovalPolicy('danger-full-access', true)).toBe('never')
    expect(codexApprovalPolicy('workspace-write', false)).toBe('never')
  })
})

it('keeps native worker coordination from app-server items', () => {
  expect(toExecItem({ type: 'collabAgentToolCall', id: 'spawn', tool: 'spawn_agent', senderThreadId: 'parent', receiverThreadIds: ['child'], prompt: 'Review', agentsStates: { child: { status: 'running' } }, status: 'completed' })).toMatchObject({ type: 'collab_tool_call', tool: 'spawn_agent', receiver_thread_ids: ['child'], agents_states: { child: { status: 'running' } } })
})
