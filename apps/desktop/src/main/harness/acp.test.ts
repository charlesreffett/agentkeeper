import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { HarnessApprovalRequest } from '@agentkeeper/core'

const fakeAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-fake-'))
const fakeAgent = path.join(fakeAgentDir, 'fake-acp.js')
fs.writeFileSync(fakeAgent, `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin })
let pendingPrompt
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
rl.on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') send({ id: m.id, result: { authMethods: [] } })
  else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
  else if (m.method === 'session/load') {
    send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old reply' } } } })
    send({ id: m.id, result: {} })
  }
  else if (m.method === 'session/prompt' && m.params.prompt.some((p) => p.text.includes('touch'))) {
    pendingPrompt = m.id
    send({ id: 900, method: 'session/request_permission', params: { sessionId: 's1',
      toolCall: { toolCallId: 'tc1', title: 'touch a.txt', kind: 'execute', rawInput: { command: 'touch a.txt' } },
      options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] } })
  }
  else if (m.id === 900 && !m.method) {
    const o = m.result.outcome
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'outcome:' + (o.optionId || o.outcome) } } } })
    send({ id: pendingPrompt, result: { stopReason: 'end_turn' } })
  }
  else if (m.method === 'session/prompt') {
    const text = m.params.prompt.map((p) => p.text).join('')
    send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'echo:' + text } } } })
    send({ id: m.id, result: { stopReason: 'end_turn' } })
  }
})
`, { mode: 0o755 })

vi.mock('./bin', () => ({ resolveBin: () => fakeAgent }))

const { acpEffortConfigId, acpPermissionModes, cursorHarness, copilotHarness, modelsFromAcp } = await import('./acp')

afterAll(() => fs.rmSync(fakeAgentDir, { recursive: true, force: true }))

describe.each([cursorHarness, copilotHarness])('$name ACP prompt delivery', (harness) => {
  it('sends the queued live-session message instead of the empty prompt', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'Hi! this is a test' } }
    }
    let result: unknown
    for await (const event of harness.runSession('', { cwd: fakeAgentDir, messageQueue: messages() })) {
      if (event.type === 'result') result = event.result
    }
    expect(result).toBe('echo:Hi! this is a test')
  })

  it('routes permission requests through the approval channel and answers with its choice', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'touch it' } }
    }
    const requests: HarnessApprovalRequest[] = []
    const approvals = { request: async (request: HarnessApprovalRequest) => { requests.push(request); return { optionId: 'no' } } }
    let result: unknown
    for await (const event of harness.runSession('', { cwd: fakeAgentDir, messageQueue: messages(), approvals })) {
      if (event.type === 'result') result = event.result
    }
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ id: 'tc1', kind: 'command', command: 'touch a.txt' })
    expect(result).toBe('outcome:no')
  })

  it('cancels the permission request when the approval channel fails', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'touch it' } }
    }
    const approvals = { request: async () => { throw new Error('stopped') } }
    let result: unknown
    for await (const event of harness.runSession('', { cwd: fakeAgentDir, messageQueue: messages(), approvals })) {
      if (event.type === 'result') result = event.result
    }
    expect(result).toBe('outcome:cancelled')
  })

  it('keeps the resumed session id and drops replayed history on session/load', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'again' } }
    }
    const sessionIds: unknown[] = []
    let result: unknown
    for await (const event of harness.runSession('', { cwd: fakeAgentDir, resume: 'prior-session', messageQueue: messages() })) {
      if (event.type === 'system') sessionIds.push(event.session_id)
      if (event.type === 'result') result = event.result
    }
    expect(sessionIds).toEqual(['prior-session'])
    expect(result).toBe('echo:again')
  })

  it('processes every queued turn on the loaded ACP session', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'first' } }
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'second' } }
    }
    const results: unknown[] = []
    for await (const event of harness.runSession('', { cwd: fakeAgentDir, messageQueue: messages() })) {
      if (event.type === 'result') results.push(event.result)
    }
    expect(results).toEqual(['echo:first', 'echo:second'])
  })
})

describe('ACP model discovery', () => {
  const fallback = { value: 'default', label: 'Default', provider: 'Cursor', isDefault: true }

  it('deduplicates the Auto entries returned by Copilot Free', () => {
    const models = modelsFromAcp({ currentModelId: 'auto', availableModels: [
      { modelId: 'auto', name: 'Auto', description: 'Let Copilot pick the best model' },
      { modelId: 'auto', name: 'Auto', description: 'Auto', _meta: { copilotEnablement: 'enabled' } },
    ] }, { ...fallback, provider: 'GitHub Copilot' })
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({ value: 'auto', label: 'Auto', isDefault: true, description: 'Let Copilot pick the best model' })
  })

  it('normalizes the typed session model state used by Grok', () => {
    expect(modelsFromAcp({
      currentModelId: 'grok-build',
      availableModels: [
        { modelId: 'grok-build', name: 'Grok Build', description: 'Coding agent' },
        { modelId: 'grok-4', name: 'Grok 4' },
      ],
    }, { ...fallback, provider: 'xAI' })).toEqual([
      { value: 'grok-build', label: 'Grok Build', description: 'Coding agent', provider: 'xAI', isDefault: true, supportsEffort: false },
      { value: 'grok-4', label: 'Grok 4', description: undefined, provider: 'xAI', isDefault: false, supportsEffort: false },
    ])
  })

  it('normalizes Cursor list_available_models and preserves its active model', () => {
    expect(modelsFromAcp({
      currentValue: 'gpt-5.4',
      models: [{ value: 'gpt-5.4', name: 'GPT-5.4' }],
    }, fallback)).toEqual([
      { value: 'gpt-5.4', label: 'GPT-5.4', description: undefined, provider: 'Cursor', isDefault: true, supportsEffort: false },
    ])
  })

  it('reads the per-model effort levels and default Grok publishes in _meta', () => {
    expect(modelsFromAcp({
      currentModelId: 'grok-4.7',
      availableModels: [{
        modelId: 'grok-4.7', name: 'Grok 4.7',
        _meta: { reasoningEffort: 'high', reasoningEfforts: [
          { id: 'xhigh', value: 'xhigh', default: false },
          { id: 'high', value: 'high', default: true },
          { id: 'low', value: 'low', default: false },
        ] },
      }],
    }, { ...fallback, provider: 'xAI' })).toEqual([
      { value: 'grok-4.7', label: 'Grok 4.7', description: undefined, provider: 'xAI', isDefault: true, supportsEffort: true, effortLevels: ['xhigh', 'high', 'low'], defaultEffort: 'high' },
    ])
  })

  it('finds the thought_level config option, preferring the first source that has one', () => {
    const setup = { configOptions: [{ id: 'model', category: 'model' }, { id: 'reasoning_effort', category: 'thought_level' }] }
    expect(acpEffortConfigId(null, setup)).toBe('reasoning_effort')
    expect(acpEffortConfigId({ configOptions: [{ id: 'effort', category: 'thought_level' }] }, setup)).toBe('effort')
    expect(acpEffortConfigId({ configOptions: [{ id: 'mode', category: 'mode' }] })).toBeUndefined()
  })

  it('uses a harness-owned fallback when discovery is unavailable', () => {
    expect(modelsFromAcp({}, fallback)).toEqual([fallback])
  })
})

describe('ACP permission modes', () => {
  it('maps session modes, marking the current one default and plan as plan', () => {
    expect(acpPermissionModes({ modes: { currentModeId: 'agent', availableModes: [
      { id: 'agent', name: 'Agent', description: 'Full agent capabilities' },
      { id: 'plan', name: 'Plan' },
      { id: 'ask', name: '' },
    ] } })).toEqual([
      { value: 'agent', label: 'Agent', description: 'Full agent capabilities', isDefault: true },
      { value: 'plan', label: 'Plan', plan: true },
      { value: 'ask', label: 'ask' },
    ])
  })

  it('reports none when the agent has no session modes', () => {
    expect(acpPermissionModes({ configOptions: [] })).toEqual([])
  })
})
