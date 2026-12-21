import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getRawSqlite, initDb } from './index'
import { getAssignment, interruptRunningAssignments, markAssignmentDelivery, queueAssignment, updateAssignment } from '../session-assignments'

it('keeps results attached to the correct worker and preserves queued work across restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'agentkeeper-assignments-'))
  try {
    await initDb(directory, 'test')
    getRawSqlite().exec(`
      INSERT INTO sessions (local_id, started_at, last_activity_at) VALUES ('parent', 1, 1), ('worker', 1, 1);
      INSERT INTO queued_messages (id, agent_local_id, session_local_id, text, position, created_at)
      VALUES ('next', 'worker', 'worker', 'Follow-up', 0, 1);
    `)
    for (const id of ['first', 'next', 'lost', 'uncollected', 'stopped']) queueAssignment(id, 'parent', 'worker')
    expect(updateAssignment('first', 'other-worker', 'completed', 'wrong worker')).toBe(false)
    expect(updateAssignment('unrelated-turn', 'worker', 'completed', 'wrong turn')).toBe(false)
    expect(updateAssignment('first', 'worker', 'running')).toBe(true)
    expect(updateAssignment('first', 'worker', 'completed', '42')).toBe(true)
    expect(updateAssignment('first', 'worker', 'completed', 'overwrite')).toBe(false)
    markAssignmentDelivery('other-parent', ['first'], 'collected')
    expect(getAssignment('first')?.delivery).toBe('pending')
    markAssignmentDelivery('parent', ['first'], 'dispatched')
    markAssignmentDelivery('parent', ['first'], 'collected')
    expect(getAssignment('first')?.delivery).toBe('dispatched')
    updateAssignment('uncollected', 'worker', 'completed', 'Durable evidence')
    updateAssignment('stopped', 'worker', 'completed', 'Evidence retained after stop')
    markAssignmentDelivery('parent', ['stopped'], 'suppressed')
    getRawSqlite().close()

    await initDb(directory, 'test')
    interruptRunningAssignments()
    expect(getAssignment('first')).toMatchObject({ status: 'completed', result: '42', delivery: 'dispatched' })
    expect(getAssignment('uncollected')).toMatchObject({ status: 'completed', result: 'Durable evidence', delivery: 'pending' })
    expect(getAssignment('stopped')).toMatchObject({ status: 'completed', result: 'Evidence retained after stop', delivery: 'suppressed' })
    expect(getAssignment('next')).toMatchObject({ status: 'queued' })
    expect(getAssignment('lost')).toMatchObject({ status: 'interrupted' })
  } finally {
    if (getRawSqlite().open) getRawSqlite().close()
    rmSync(directory, { recursive: true, force: true })
  }
})
