import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let root: string
vi.mock('./db', () => ({ getDb: vi.fn() }))
vi.mock('./turn-snapshots', () => ({ pruneTurnRefs: vi.fn() }))
vi.mock('./harness/index', () => ({ getHarness: () => ({ id: 'claude-code', getSessionsRoot: () => root, encodeCwd: () => 'project' }) }))
vi.mock('./harness/acp', () => ({ AcpHarnessAdapter: class {} }))
const { readSubagent } = await import('./sessions')

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-subagent-'))
  const dir = path.join(root, 'project', 'session', 'subagents')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'agent-a.meta.json'), '{"toolUseId":"other"}')
  await fs.writeFile(path.join(dir, 'agent-b.meta.json'), '{')
  await fs.writeFile(path.join(dir, 'agent-c.meta.json'), '{"toolUseId":"call"}')
  await fs.writeFile(path.join(dir, 'agent-c.jsonl'), [
    JSON.stringify({ type: 'user', uuid: '1', isSidechain: true, message: { content: 'look around' } }),
    JSON.stringify({ type: 'assistant', uuid: '2', isSidechain: true, message: { content: [{ type: 'text', text: 'done' }] } }),
    '{"type":"assis',
  ].join('\n'))
})
afterEach(() => fs.rm(root, { recursive: true, force: true }))

it('reads the subagent a call started', async () => {
  const events = await readSubagent('/p', 'session', 'call', 'claude-code')
  expect(events?.map((event) => [event.uuid, event.parentToolUseId, event.systemSubtype])).toEqual([['1', 'call', 'delegated-task'], ['2', 'call', null]])
})

it('returns null when there is nothing to read', async () => {
  expect(await readSubagent('/p', 'session', 'gone', 'claude-code')).toBeNull()
  expect(await readSubagent('/p', 'missing', 'call', 'claude-code')).toBeNull()
  expect(await readSubagent('/p', '../project/session', 'call', 'claude-code')).toBeNull()
  expect(await readSubagent('/p', 'session', 'call', 'codex')).toBeNull()
})
