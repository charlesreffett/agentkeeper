import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readAgentEvents } from '../shared/transcript-history'
import { readSession } from './sessions'
import { getRawSqlite, initDb } from './db/index'
import { getAgent, getSession } from './session-registry'
import { reopenHistoricalSession } from './session-reopen'

let root: string
vi.mock('./settings', () => ({ settingsStore: { get: () => ({}) } }))
vi.mock('./turn-snapshots', () => ({ pruneTurnRefs: vi.fn() }))
vi.mock('./harness/index', () => ({ getHarness: (id = 'claude-code') => ({ id, getSessionsRoot: () => root, encodeCwd: () => 'project' }) }))
vi.mock('./harness/acp', () => ({ AcpHarnessAdapter: class {} }))

const sdkSessionId = '01957a2c-730a-7000-a546-e3481eea0240'
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-terminal-'))
  await initDb(root, 'test')
})
afterEach(async () => {
  getRawSqlite().close()
  await fs.rm(root, { recursive: true, force: true })
})

it.each(['claude-code', 'codex'])('rereads %s terminal turns from the original native transcript', async harnessId => {
  const agent = { sdkSessionId, harnessId }
  const file = harnessId === 'codex'
    ? path.join(root, '2026', '01', '01', 'rollout-' + sdkSessionId + '.jsonl')
    : path.join(root, 'project', sdkSessionId + '.jsonl')
  await fs.mkdir(path.dirname(file), { recursive: true })
  const turn = (message: string) => JSON.stringify(harnessId === 'codex'
    ? { type: 'event_msg', payload: { type: 'user_message', message } }
    : { type: 'user', uuid: message, message: { content: message } }) + '\n'
  const metadata = harnessId === 'codex'
    ? JSON.stringify({ type: 'session_meta', payload: { id: sdkSessionId, cwd: '/project' } }) + '\n' : ''
  await fs.writeFile(file, metadata + turn('chat'))
  const source = { sdkSessionId, harnessId, projectPath: '/project', native: true }
  if (harnessId === 'codex') {
    await expect(reopenHistoricalSession('wrong-project', { ...source, projectPath: '/other' })).rejects.toThrow()
  }
  const [first, second] = await Promise.allSettled([
    reopenHistoricalSession('first', source), reopenHistoricalSession('second', source),
  ])
  expect([first.status, second.status].sort()).toEqual(['fulfilled', 'rejected'])
  const winner = first.status === 'fulfilled' ? 'first' : 'second'
  expect(getSession(winner)).toMatchObject({ initialPrompt: 'chat', harnessId })
  expect(getAgent(winner)).toMatchObject({ sdkSessionId, harnessId, transcriptHistory: undefined })
  expect(getSession(winner === 'first' ? 'second' : 'first')).toBeNull()
  await fs.appendFile(file, turn('terminal'))
  const events = await readAgentEvents(agent, '/project', readSession)
  expect(events.map(event => event.content[0])).toEqual([
    { type: 'text', text: 'chat' }, { type: 'text', text: 'terminal' },
  ])
})

it('keeps legacy history links and prevents claiming their native thread from another project', async () => {
  await fs.mkdir(path.join(root, 'project'))
  await fs.writeFile(path.join(root, 'project', sdkSessionId + '.jsonl'),
    JSON.stringify({ type: 'user', message: { content: 'original' } }) + '\n')
  const source = { sdkSessionId, harnessId: 'claude-code', projectPath: '/project' }
  await reopenHistoricalSession('legacy', source)
  expect(getAgent('legacy')).toMatchObject({
    sdkSessionId: null, transcriptHistory: [{ harnessId: 'claude-code', sdkSessionId }],
  })
  await expect(reopenHistoricalSession('duplicate', { ...source, native: true, projectPath: '/other' })).rejects.toThrow()
  expect(getSession('duplicate')).toBeNull()
})

it.each([['opencode', sdkSessionId], ['claude-code', '../bad'], ['codex', 'absent'], ['codex', sdkSessionId]])(
  'rejects unsupported, malformed or missing native transcripts (%s, %s)', async (harnessId, id) => {
    await expect(reopenHistoricalSession('invalid', {
      native: true, harnessId, sdkSessionId: id, projectPath: '/project',
    })).rejects.toThrow()
    expect(getSession('invalid')).toBeNull()
  },
)
