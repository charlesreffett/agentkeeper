import { describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '@shared/ipc-contract'
import { buildComposerPredictionRequest } from './composerPrediction'

function event(
  uuid: string,
  role: 'user' | 'assistant',
  content: TranscriptEvent['content'],
): TranscriptEvent {
  return {
    uuid,
    parentUuid: null,
    timestamp: '2026-01-01T00:00:00.000Z',
    kind: role,
    role,
    isMeta: false,
    isSidechain: false,
    model: null,
    content,
    parentToolUseId: null,
    systemSubtype: null,
  }
}

describe('buildComposerPredictionRequest', () => {
  it('includes assistant choice requests and uses them as the source event', () => {
    const result = buildComposerPredictionRequest('agent-1', [
      event('user-1', 'user', [{ type: 'text', text: 'Help me configure it' }]),
      event('assistant-1', 'assistant', [{
        type: 'tool_use',
        id: 'choice-1',
        name: 'request_user_input',
        input: { options: [{ label: 'Recommended' }, { label: 'Manual' }] },
      }]),
    ])

    expect(result?.sourceEventId).toBe('assistant-1')
    expect(result?.messages.at(-1)?.content).toContain('Recommended')
  })

  it('does not predict while the latest meaningful turn is from the user', () => {
    const result = buildComposerPredictionRequest('agent-1', [
      event('assistant-1', 'assistant', [{ type: 'text', text: 'Ready.' }]),
      event('user-1', 'user', [{ type: 'text', text: 'Continue.' }]),
    ])

    expect(result).toBeNull()
  })
})
