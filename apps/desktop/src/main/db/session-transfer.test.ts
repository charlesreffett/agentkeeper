import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from './index'
import { changeSoloTarget, getAgent, getSession, listTrackedSdkIds, updateAgent } from '../session-registry'

vi.mock('../settings', () => ({ settingsStore: {} }))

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
