import { describe, expect, it } from 'vitest'
import { assertOpenCodeTurnCompleted, opencodeVariants } from './opencode'

describe('OpenCode turn completion', () => {
  it('rejects a dropped event stream that has no terminal result', () => {
    expect(() => assertOpenCodeTurnCompleted(false)).toThrow(
      'OpenCode event stream ended before the turn completed',
    )
  })

  it('accepts a stream with a terminal result', () => {
    expect(() => assertOpenCodeTurnCompleted(true)).not.toThrow()
  })
})

describe('OpenCode effort variants', () => {
  it('lists the variant names a model reports', () => {
    expect(opencodeVariants({ variants: { none: {}, low: {}, high: {} } })).toEqual(['none', 'low', 'high'])
    expect(opencodeVariants({ variants: {} })).toEqual([])
    expect(opencodeVariants({})).toEqual([])
  })
})

describe('OpenCode permission routing', () => {
  it('forwards asks from the session and its subagent sessions only', async () => {
    const { OpenCodeHarnessAdapter } = await import('./opencode')
    const opencodeHarness = new OpenCodeHarnessAdapter()
    async function* stream() {
      yield { type: 'session.created', properties: { info: { id: 'child', parentID: 's1' } } }
      yield { type: 'permission.asked', properties: { id: 'p1', sessionID: 's1', permission: 'bash', patterns: ['ls'] } }
      yield { type: 'permission.asked', properties: { id: 'p2', sessionID: 'child', permission: 'edit', patterns: ['a.ts'] } }
      yield { type: 'permission.asked', properties: { id: 'p3', sessionID: 'other', permission: 'bash', patterns: ['ls'] } }
      yield { type: 'session.idle', properties: { sessionID: 's1' } }
    }
    const seen: unknown[] = []
    const turn = (opencodeHarness as unknown as {
      consumeTurn(s: AsyncIterable<unknown>, id: string, children: Set<string>, cb: (p: Record<string, unknown>) => void): AsyncIterable<{ type: string }>
    }).consumeTurn(stream(), 's1', new Set(), (props) => seen.push(props.id))
    const types: string[] = []
    for await (const event of turn) types.push(event.type)
    expect(seen).toEqual(['p1', 'p2'])
    expect(types).toEqual(['result'])
  })
})
