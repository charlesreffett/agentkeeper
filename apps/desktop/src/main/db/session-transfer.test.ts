import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from './index'
import { normalizeCodexTranscriptEvent } from '../harness/codex-transcript'
import { readOpenCodeTranscript } from '../harness/opencode-transcript'
import { readSession } from '../sessions'
import { withHistory } from '../session-transfer'
import { changeSoloTarget, getAgent, getSession, listTrackedSdkIds, updateAgent } from '../session-registry'
import type { Agent, Session, SessionTranscript, TranscriptEvent } from '../../shared/ipc-contract'

vi.mock('../settings', () => ({ settingsStore: {} }))
vi.mock('../models', () => ({ historyBudget: async () => 40_000 }))
vi.mock('../sessions', () => ({ readSession: vi.fn() }))

it('reopens a pending switch with its worktree and earlier transcript, then tracks both native ids', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-transfer-'))
  try {
    await initDb(dir, 'test')
    getRawSqlite().exec(`
      INSERT INTO sessions (local_id, project_path, worktree_path, title, started_at, last_activity_at)
      VALUES ('solo', '/project', '/worktree', 'Fix parser', 1, 2);
      INSERT INTO agents (local_id, session_local_id, sdk_session_id, harness_id, started_at, last_activity_at)
      VALUES ('solo', 'solo', 'old', 'claude-code', 1, 2);
    `)
    const transcriptHistory = [{ harnessId: 'claude-code', sdkSessionId: 'old' }]
    changeSoloTarget('solo', { harnessId: 'codex', model: 'new', effort: null, permissionMode: 'workspace-write' },
      { sdkSessionId: null, transcriptHistory })
    getRawSqlite().close()
    await initDb(dir, 'test')
    expect(getAgent('solo')).toMatchObject({ harnessId: 'codex', model: 'new', sdkSessionId: null, transcriptHistory })
    expect(getSession('solo')).toMatchObject({
      harnessId: 'codex', model: 'new', worktreePath: '/worktree', title: 'Fix parser', startedAt: 1,
    })
    expect(listTrackedSdkIds('/project')).toEqual(['old'])
    updateAgent('solo', { sdkSessionId: 'next' })
    expect(listTrackedSdkIds('/project')).toEqual(['old', 'next'])
  } finally {
    if (getRawSqlite().open) getRawSqlite().close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

async function handoff(events: TranscriptEvent[], harnessId: string) {
  vi.mocked(readSession).mockResolvedValue({ events } as SessionTranscript)
  const agent = { localId: 'none', harnessId: 'other', sdkSessionId: null, transcriptHistory: [{ harnessId, sdkSessionId: 'old' }] } as unknown as Agent
  const session = { projectPath: '/repo', worktreePath: null, initialPrompt: 'goal' } as Session
  const turn = { type: 'user' as const, message: { role: 'user' as const, content: 'next' } }
  const out = withHistory((async function* () { yield turn })(), agent, session)
  const { value } = await out[Symbol.asyncIterator]().next()
  const header = String(value.message.content).split('\n').find(line => line.startsWith('{'))!
  return JSON.parse(header).activity
}

it('hands over what native Codex and OpenCode transcripts show was done', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-activity-'))
  const home = vi.spyOn(os, 'homedir').mockReturnValue(dir)
  try {
    await initDb(dir, 'test')
    const item = (value: object) => normalizeCodexTranscriptEvent({ type: 'event_msg', payload: { type: 'item_completed', item: value } }, 'id')!
    expect(await handoff([
      item({ type: 'FileChange', id: '1', status: 'completed', changes: {
        '/repo/add.ts': { type: 'add' }, '/repo/gone.ts': { type: 'delete' },
        '/repo/from.ts': { type: 'update', move_path: '/repo/to.ts' }, '/repo/a.ts': { type: 'update', move_path: null },
      } }),
      item({ type: 'CommandExecution', id: '2', command: ['/bin/zsh', '-lc', 'API_TOKEN=abcdef123456 pnpm test'], aggregated_output: '1 failed', exit_code: 2, status: 'failed' }),
    ], 'codex')).toEqual({
      files: { created: ['to.ts', 'add.ts'], deleted: ['from.ts', 'gone.ts'], edited: ['a.ts'] },
      failedCommands: [{ command: 'API_TOKEN=[redacted] pnpm test', exit: 2, output: '1 failed' }],
    })

    const storage = path.join(dir, '.local/share/opencode/storage')
    const write = (file: string, data: object) => {
      fs.mkdirSync(path.dirname(path.join(storage, file)), { recursive: true })
      fs.writeFileSync(path.join(storage, file), JSON.stringify(data))
    }
    const part = (id: number, tool: string, input: object, output: string, metadata: object = {}) =>
      write(`part/m1/p${id}.json`, { type: 'tool', callID: `c${id}`, tool, state: { status: 'completed', input, output, metadata } })
    write('message/s1/m1.json', { role: 'assistant', time: { created: 1 } })
    part(1, 'edit', { filePath: '/repo/a.ts' }, 'ok')
    part(2, 'write', { filePath: '/repo/w.ts' }, 'Wrote file successfully.')
    part(3, 'apply_patch', { patchText: '*** Begin Patch\n*** Add File: p.ts\n+x\n*** Delete File: q.ts\n*** End Patch' }, 'ok')
    part(4, 'bash', { command: 'false' }, 'boom', { exit: 1 })
    const transcript = await readOpenCodeTranscript('/repo', 's1')
    expect(await handoff(transcript!.events, 'opencode')).toEqual({
      files: { deleted: ['q.ts'], created: ['p.ts'], written: ['w.ts'], edited: ['a.ts'] },
      failedCommands: [{ command: 'false', exit: 1, output: 'boom' }],
    })
  } finally {
    home.mockRestore()
    if (getRawSqlite().open) getRawSqlite().close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
