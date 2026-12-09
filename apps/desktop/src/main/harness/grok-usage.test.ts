import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { grokAuthDetail, grokFileState, parseGrokUsageLine } from './grok-usage'
import { cursorAuthFromStatus } from './acp'

const turn = (usage: Record<string, unknown>, promptId = 'p1') => JSON.stringify({
  timestamp: 1796812800,
  method: '_x.ai/session/update',
  params: {
    sessionId: 's1',
    update: { sessionUpdate: 'turn_completed', prompt_id: promptId, usage },
    _meta: { agentTimestampMs: 1796812800332 },
  },
})

describe('parseGrokUsageLine', () => {
  it('splits a turn by model, treats input as including cache reads, and converts cost ticks', () => {
    const [r] = parseGrokUsageLine(turn({
      modelUsage: {
        'grok-4.7': { inputTokens: 17971, cachedReadTokens: 5376, cacheCreationTokens: 0, outputTokens: 30, reasoningTokens: 29, costUsdTicks: 280580000 },
      },
    }), { cwd: '/repo' })
    expect(r).toMatchObject({
      model: 'grok-4.7', sessionId: 's1', cwd: '/repo', timestampMs: 1796812800332,
      uncachedInput: 12595, cacheRead: 5376, output: 30, reasoning: 29, dedupeKey: 'grok:s1:p1:grok-4.7',
    })
    expect(r?.reportedCostUsd).toBeCloseTo(0.028058)
  })

  it('ignores updates other than completed turns', () => {
    const line = JSON.stringify({ method: '_x.ai/session/update', params: { update: { sessionUpdate: 'agent_message_chunk' } } })
    expect(parseGrokUsageLine(line, {})).toEqual([])
    expect(parseGrokUsageLine('not json', {})).toEqual([])
  })
})

describe('grokFileState', () => {
  it('reads the session id and cwd from the session path', () => {
    const file = path.join('/h/.grok/sessions', encodeURIComponent('/Volumes/work/app'), 'abc-123', 'updates.jsonl')
    expect(grokFileState(file)).toEqual({ sessionId: 'abc-123', cwd: '/Volumes/work/app' })
  })
})

describe('grokAuthDetail', () => {
  it('reports signed in from a stored account and signed out without one', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-auth-'))
    expect(grokAuthDetail(home).status).toBe('unauthenticated')
    fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ 'https://auth.x.ai::id': { refresh_token: 'r', email: 'a@b.c' } }))
    expect(grokAuthDetail(home)).toMatchObject({ status: 'authenticated', detail: 'Signed in as a@b.c.' })
    fs.rmSync(home, { recursive: true, force: true })
  })
})

describe('cursorAuthFromStatus', () => {
  it('reads the signed-in account from status output, ignoring colour codes', () => {
    expect(cursorAuthFromStatus('\u001b[32m✓\u001b[0m Logged in as a@b.c\n')).toMatchObject({ status: 'authenticated', detail: 'Signed in as a@b.c.' })
    expect(cursorAuthFromStatus('Not logged in').status).toBe('unauthenticated')
    expect(cursorAuthFromStatus('').status).toBe('unauthenticated')
  })
})
