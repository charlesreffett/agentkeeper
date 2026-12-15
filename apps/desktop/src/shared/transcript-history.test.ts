import { describe, expect, it, vi } from 'vitest'
import type { SessionTranscript, TranscriptEvent } from './ipc-contract'
import { activityDigest, composeHistory, historyPrefix, readAgentEvents, recentHistory } from './transcript-history'
import { responseLanguageNote } from './session-language'

function message(role: 'assistant' | 'user', text: string): TranscriptEvent {
  return { role, kind: role, content: [{ type: 'text', text }] } as TranscriptEvent
}

describe('transcript transfer', () => {
  it('preserves segment order and original harness labels without nesting previous handoffs', async () => {
    const first = message('user', 'do the work')
    const second = message('user', historyPrefix([first], 'do the work') + 'continue')
    const read = vi.fn(async (_cwd, id) => ({ events: [id === 'one' ? first : second] } as SessionTranscript))
    const events = await readAgentEvents({
      transcriptHistory: [{ harnessId: 'claude-code', sdkSessionId: 'one' }],
      harnessId: 'codex', sdkSessionId: 'two',
    }, '/worktree', read)
    expect(read.mock.calls).toEqual([['/worktree', 'one', 'claude-code'], ['/worktree', 'two', 'codex']])
    expect(events.map(e => e.harnessId)).toEqual(['claude-code', 'codex'])
    expect(events[1]?.content).toEqual([{ type: 'text', text: 'continue' }])
    expect(historyPrefix(events, 'do the work').match(/<agentkeeper-history>/g)).toHaveLength(1)
  })

  it('hides a reply-language note from the user turn it rode along with', async () => {
    const noted = message('user', responseLanguageNote('fr') + 'next step')
    const alone = { ...message('user', 'x'), content: [{ type: 'text', text: responseLanguageNote('fr') }, { type: 'image', source: {} }] } as TranscriptEvent
    const read = vi.fn(async () => ({ events: [noted, alone] } as SessionTranscript))
    const events = await readAgentEvents({ harnessId: 'claude-code', sdkSessionId: 'one' }, null, read)
    expect(events[0]?.content).toEqual([{ type: 'text', text: 'next step' }])
    expect(events[1]?.content).toEqual([{ type: 'image', source: {} }])
  })

  it('prioritizes recent visible text and excludes internal blocks and side conversations', () => {
    const latest = message('assistant', 'current progress')
    latest.content.push({ type: 'thinking', thinking: 'private' }, { type: 'tool_result', tool_use_id: '1', content: 'secret' })
    const prefix = historyPrefix([
      message('user', 'oldest'),
      message('assistant', 'x'.repeat(40_000)),
      { ...message('user', 'hidden'), isMeta: true },
      { ...message('assistant', 'side task'), isSidechain: true },
      latest,
    ], 'goal')
    expect(prefix).toContain('goal')
    expect(prefix).toContain('current progress')
    expect(prefix).not.toMatch(/private|secret|hidden|side task|oldest/)
    expect(prefix.length).toBeLessThan(25_000)
  })
})

function call(harnessId: string, name: string, input: unknown, content: unknown, extra: object = {}, id = 'call'): TranscriptEvent[] {
  return [
    { ...message('assistant', ''), harnessId, content: [{ type: 'tool_use', id, name, input }] },
    { ...message('user', ''), harnessId, content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }] },
  ] as TranscriptEvent[]
}
const bash = (command: string, content = '', extra: object = {}) => call('claude-code', 'Bash', { command }, content, extra)

describe('activityDigest', () => {
  it('reads a Claude transcript', () => {
    expect(activityDigest([
      ...call('claude-code', 'Write', { file_path: '/repo/src/new.ts' }, 'File created successfully at: /repo/src/new.ts'),
      ...call('claude-code', 'Edit', { file_path: '/repo/src/a.ts' }, 'The file has been updated.'),
      ...call('claude-code', 'Edit', { file_path: '/repo/src/b.ts' }, 'String not found', { is_error: true }),
      ...call('claude-code', 'Write', { file_path: '/repo/src/old.ts' }, 'The file /repo/src/old.ts has been updated.'),
      ...bash('git status'),
      ...bash('rm -f src/old.ts'),
      ...bash('pnpm test', 'Exit code 1\nexpected 2 to be 3\nTests 1 failed', { is_error: true }),
      ...bash('pnpm typecheck', 'noise\nFound 0 errors'),
    ], 4000, { root: '/repo' })).toEqual({
      files: { created: ['src/new.ts'], edited: ['src/a.ts'], deleted: ['src/old.ts'] },
      failedCommands: [{ command: 'pnpm test', exit: 1, output: 'Exit code 1\nexpected 2 to be 3\nTests 1 failed' }],
      checks: [{ command: 'pnpm typecheck', exit: 0, output: 'Found 0 errors' }],
      otherCommands: [{ command: 'rm -f src/old.ts', exit: 0 }, { command: 'git status', exit: 0 }],
    })
  })

  it('keeps only the latest outcome of a command and lists the latest failure first', () => {
    const digest = activityDigest([
      ...bash('pnpm test', 'Exit code 1', { is_error: true }),
      ...bash('make one', 'Exit code 2\none', { is_error: true }),
      ...bash('make two', 'Exit code 3\ntwo', { is_error: true }),
      ...bash('pnpm test', '3 passed'),
    ])
    expect(digest?.failedCommands?.map(item => [item.command, item.exit])).toEqual([['make two', 3], ['make one', 2]])
    expect(digest?.checks).toEqual([{ command: 'pnpm test', exit: 0, output: '3 passed' }])
  })

  it('does not claim a success it cannot see', () => {
    expect(activityDigest([
      ...bash('pnpm test | tail -5', 'Tests 1 failed'),
      ...bash('pnpm lint\necho done', 'done'),
      ...bash('rm a.ts; echo done', 'done'),
      ...bash('pnpm dev', 'Command running in background with ID: x'),
      ...call('opencode', 'bash', { command: 'ls' }, 'a.ts'),
      ...call('claude-code', 'mcp__agentkeeper__run_project_action', { id: 'check' }, [{ type: 'text', text: 'check: failed (exit 1) after 3s\n--- output ---\nbroken' }]),
      ...call('claude-code', 'Edit', { file_path: 'unfinished.ts' }, '').slice(0, 1),
    ])).toEqual({
      failedCommands: [{ command: 'project action: check', exit: 1, output: 'check: failed (exit 1) after 3s\n--- output ---\nbroken' }],
      checks: [{ command: 'pnpm lint\necho done', output: 'done' }, { command: 'pnpm test | tail -5', output: 'Tests 1 failed' }],
      otherCommands: [{ command: 'ls' }, { command: 'pnpm dev' }, { command: 'rm a.ts; echo done', exit: 0 }],
    })
  })

  it('pairs reused ids with the nearest call and skips side conversations', () => {
    const side = bash('secret side command').map(event => ({ ...event, isSidechain: true }))
    expect(activityDigest([
      ...call('claude-code', 'Edit', { file_path: 'a.ts' }, '', {}, 'item_1'),
      ...call('codex', 'Delete', { file_path: 'a.ts' }, 'completed', {}, 'item_1'),
      ...side,
    ])).toEqual({ files: { deleted: ['a.ts'] } })
  })

  it('stays within its budget, keeps the last failure, and reports dropped files', () => {
    const events = [
      ...Array.from({ length: 300 }, (_, i) => call('claude-code', 'Edit', { file_path: `/repo/src/<some>/file-${i}.ts` }, '')).flat(),
      ...Array.from({ length: 30 }, (_, i) => bash(`run ${i} ` + 'x'.repeat(500), 'Exit code 9\n' + '<'.repeat(900), { is_error: true })).flat(),
    ]
    for (const budget of [0, 40, 1600, 4000]) {
      const digest = activityDigest(events, budget)
      expect(JSON.stringify(digest ?? '').replaceAll('<', '\\u003c').length).toBeLessThanOrEqual(Math.max(budget, 2))
    }
    const digest = activityDigest(events)!
    expect(digest.failedCommands?.[0]?.command).toMatch(/^run 29 /)
    const kept = digest.files?.edited ?? []
    expect(kept.length + (digest.filesOmitted ?? 0)).toBe(300)
  })

  it('redacts before clipping', () => {
    const redact = (text: string) => text.replaceAll('hunter2hunter2', '[redacted]')
    const text = JSON.stringify(activityDigest(bash('x'.repeat(192) + 'hunter2hunter2'), 4000, { redact }))
    expect(text).not.toContain('hunter2')
  })
})

describe('truncation notice', () => {
  const turns = Array.from({ length: 10 }, (_, i) => message('user', `${i} ` + 'x'.repeat(100)))

  it('counts cut and dropped turns, and names the search tool only when it is allowed', () => {
    const { recent, omitted } = recentHistory(turns, 300)
    expect(recent.split('\n')).toHaveLength(3)
    expect(omitted).toBe(8)
    expect(composeHistory('goal', recent, { omitted, search: true }))
      .toContain('\n8 earlier turns omitted — use search_session_history to read them\n')
    expect(composeHistory('goal', recent, { omitted })).toContain('\n8 earlier turns omitted\n')
    expect(composeHistory('goal', recent, { omitted: 1, search: true })).toContain('1 earlier turn omitted — use search_session_history to read it')
  })

  it('stays silent when everything fits', () => {
    expect(recentHistory(turns).omitted).toBe(0)
    expect(historyPrefix(turns, 'goal')).not.toContain('omitted')
  })
})
