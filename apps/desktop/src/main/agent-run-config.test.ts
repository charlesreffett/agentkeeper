import { describe, expect, it } from 'vitest'
import { agentRunConfig } from './agent-run-config'

const session = { harnessId: 'claude-code', model: 'claude-opus-5-5' }

describe('agentRunConfig', () => {
  it('inherits the session harness and model when the agent pins none', () => {
    expect(agentRunConfig({ harnessId: null, model: null }, session, 'codex'))
      .toEqual({ harnessId: 'claude-code', model: 'claude-opus-5-5' })
  })

  it('inherits the session model for a same-harness agent so fallback-model changes apply', () => {
    expect(agentRunConfig({ harnessId: 'claude-code', model: 'claude-haiku-5-5' }, session, 'codex'))
      .toEqual({ harnessId: 'claude-code', model: 'claude-opus-5-5' })
  })

  it('keeps a cross-harness agent on its own harness and model', () => {
    expect(agentRunConfig({ harnessId: 'opencode', model: 'anthropic/claude-sonnet-5-5' }, session, 'codex'))
      .toEqual({ harnessId: 'opencode', model: 'anthropic/claude-sonnet-5-5' })
  })

  it('never hands a cross-harness agent the session model', () => {
    expect(agentRunConfig({ harnessId: 'opencode', model: null }, session, 'codex'))
      .toEqual({ harnessId: 'opencode', model: undefined })
  })

  it('falls back to the default harness for a legacy session without one', () => {
    expect(agentRunConfig(null, { harnessId: undefined as unknown as string, model: null }, 'codex'))
      .toEqual({ harnessId: 'codex', model: undefined })
  })
})
