import { describe, expect, it } from 'vitest'
import { SubagentTracker, claudeDenyRules, claudeModeAsks, editPreview, toApprovalRequest, toPermissionResult } from './claude-approvals'

describe('claudeModeAsks', () => {
  it('routes every mode that can stop and ask', () => {
    for (const mode of ['manual', 'default', 'acceptEdits', 'auto', 'plan']) expect(claudeModeAsks(mode)).toBe(true)
    for (const mode of ['bypassPermissions', 'dontAsk', undefined]) expect(claudeModeAsks(mode)).toBe(false)
  })
})

describe('toApprovalRequest', () => {
  it('maps Bash to a command with session-grantable options', () => {
    const req = toApprovalRequest('Bash', { command: 'touch a.txt', description: 'Create a.txt' }, 'toolu_1', '/repo')
    expect(req).toMatchObject({ id: 'toolu_1', kind: 'command', title: 'Create a.txt', command: 'touch a.txt', cwd: '/repo' })
    expect(req.options.map(o => [o.id, o.decision, o.scope])).toEqual([
      ['allow', 'allow', 'once'],
      ['allow-session', 'allow', 'session'],
      ['deny', 'deny', 'once'],
    ])
  })

  it('maps edits to file-edit with a relative title and preview', () => {
    const req = toApprovalRequest('Edit', { file_path: '/repo/src/a.ts', old_string: 'a', new_string: 'b' }, 't', '/repo')
    expect(req).toMatchObject({ kind: 'file-edit', title: 'Edit src/a.ts', filePath: '/repo/src/a.ts' })
    expect(req.diff).toBe(['--- /repo/src/a.ts', '+++ /repo/src/a.ts', '@@', '-a', '+b'].join('\n'))
  })

  it('maps ExitPlanMode to a plan approval without a session option', () => {
    const req = toApprovalRequest('ExitPlanMode', { plan: '# Plan' }, 't', '/repo')
    expect(req).toMatchObject({ kind: 'plan', plan: '# Plan' })
    expect(req.options.map(o => o.scope)).toEqual(['once', 'once'])
  })

  it('classifies web tools as network and others as tool', () => {
    expect(toApprovalRequest('WebFetch', { url: 'https://x' }, 't', '/r').kind).toBe('network')
    expect(toApprovalRequest('mcp__x__y', {}, 't', '/r').kind).toBe('tool')
  })

  it('carries the subagent', () => {
    const req = toApprovalRequest('Bash', { command: 'ls' }, 't', '/r', { id: 'toolu_agent', label: 'Explore repo' })
    expect(req.subagent).toEqual({ id: 'toolu_agent', label: 'Explore repo' })
  })
})

describe('editPreview', () => {
  it('previews Write and MultiEdit', () => {
    expect(editPreview('Write', { file_path: 'f', content: 'x\ny' })).toBe('--- f\n+++ f\n@@ new content @@\n+x\n+y')
    expect(editPreview('MultiEdit', { file_path: 'f', edits: [{ old_string: 'a', new_string: 'b' }] })).toBe('--- f\n+++ f\n@@\n-a\n+b')
    expect(editPreview('Bash', {})).toBeUndefined()
  })
})

describe('toPermissionResult', () => {
  const req = toApprovalRequest('Bash', { command: 'make' }, 't', '/r')

  it('echoes the original input on allow', () => {
    expect(toPermissionResult(req, { optionId: 'allow-session' })).toEqual({ behavior: 'allow', updatedInput: { command: 'make' } })
  })

  it('denies with the given or default message', () => {
    expect(toPermissionResult(req, { optionId: 'deny', message: 'no' })).toEqual({ behavior: 'deny', message: 'no' })
    expect(toPermissionResult(req, { optionId: '' })).toMatchObject({ behavior: 'deny' })
  })
})

describe('SubagentTracker', () => {
  const assistant = (parent: string | null, blocks: Array<Record<string, unknown>>) =>
    ({ type: 'assistant', parent_tool_use_id: parent, message: { content: blocks } })

  it('attributes a tool call to the Agent call that spawned it', async () => {
    const tracker = new SubagentTracker()
    tracker.observe(assistant(null, [{ type: 'tool_use', id: 'agent_1', name: 'Agent', input: { description: 'Explore repo' } }]))
    tracker.observe(assistant('agent_1', [{ type: 'tool_use', id: 'bash_1', name: 'Bash', input: {} }]))
    tracker.observe(assistant(null, [{ type: 'tool_use', id: 'bash_2', name: 'Bash', input: {} }]))
    await expect(tracker.subagentFor('bash_1')).resolves.toEqual({ id: 'agent_1', label: 'Explore repo' })
    await expect(tracker.subagentFor('bash_2')).resolves.toBeUndefined()
  })

  it('waits briefly for the tool_use to arrive', async () => {
    const tracker = new SubagentTracker()
    const pending = tracker.subagentFor('late', 1_000)
    tracker.observe(assistant('agent_9', [{ type: 'tool_use', id: 'late', name: 'Bash', input: {} }]))
    await expect(pending).resolves.toEqual({ id: 'agent_9', label: 'subagent' })
  })

  it('gives up after the wait', async () => {
    await expect(new SubagentTracker().subagentFor('never', 5)).resolves.toBeUndefined()
  })
})

describe('claudeDenyRules', () => {
  it('compiles argv prefixes to Bash deny rules, quoting odd tokens', () => {
    expect(claudeDenyRules([['git', 'push', '--force'], ['rm', 'a b']])).toEqual(['Bash(git push --force:*)', 'Bash(rm "a b":*)'])
    expect(claudeDenyRules(undefined)).toEqual([])
  })
})
