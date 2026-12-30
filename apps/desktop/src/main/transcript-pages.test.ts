import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let root: string
vi.mock('./db', () => ({ getDb: vi.fn() }))
vi.mock('./turn-snapshots', () => ({ pruneTurnRefs: vi.fn() }))
vi.mock('./harness/index', () => ({ getHarness: () => ({ getSessionsRoot: () => root, encodeCwd: () => 'project' }) }))
vi.mock('./harness/acp', () => ({ AcpHarnessAdapter: class {} }))
const { readTranscriptPage, searchTranscript, MessageIndex } = await import('./transcript-pages')
const { readSession } = await import('./sessions')

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-history-'))
  await fs.mkdir(path.join(root, 'project'))
})
afterEach(() => fs.rm(root, { recursive: true, force: true }))

it('indexes literal substrings, punctuation and short words and isolates replaced sources', () => {
  const index = new MessageIndex()
  const row = { body: 'Find "a+b" ÉTÉ and SQLite', position: 3, uuid: 'x' }
  const first = index.replace([row])
  const second = index.replace([row])
  for (const needle of ['"a+b"', 'été', 'QLi', 'a+', 'L']) expect(index.find(first, needle, true)).toEqual([row])
  expect(index.find(first, '.*')).toEqual([])
  index.replace([], first)
  expect(index.find(first, 'SQL')).toEqual([])
  expect(index.find(second, 'SQL', true)).toEqual([row])
})

it('loads disjoint pages, seeks deferred tools and refreshes matches after appends and truncation', async () => {
  const file = path.join(root, 'project', 'history.jsonl')
  const user = (uuid: string, content: unknown) => JSON.stringify({ type: 'user', uuid, message: { content } })
  const output = 'hidden'.repeat(50000)
  const lines = Array.from({ length: 22 }, (_, i) => user(String(i), '📚 turn ' + i))
  lines.push(user('tool', [{ type: 'tool_result', tool_use_id: 'abc', content: output }]))
  await fs.writeFile(file, lines.join('\r\n'))
  const read = (before?: number) => readTranscriptPage(root, 'history', 'claude-code', { kind: 'page', before })
  const search = (term: string) => searchTranscript(root, 'history', 'claude-code', term)
  const recent = await read()
  expect(recent?.before).toBe(12)
  expect(JSON.stringify(recent)).not.toContain('hidden')
  const older = await read(recent?.before)
  const first = await read(older?.before)
  expect([...(first?.events ?? []), ...(older?.events ?? []), ...(recent?.events ?? [])].map(e => e.uuid))
    .toEqual([...Array.from({ length: 22 }, (_, i) => String(i)), 'tool'])
  const block = recent!.events.at(-1)!.content[0]!
  if (block.type !== 'tool_result' || !block.deferred) throw new Error('Missing deferred output')
  const tool = await readTranscriptPage(root, 'history', 'claude-code', { kind: 'tool', ...block.deferred })
  expect(tool?.events[0]?.content[0]).toMatchObject({ content: output })
  expect(await search('hidden')).toBeNull()
  expect(await search('TURN 0')).toContain('turn 0')
  const hits = await readTranscriptPage(root, 'history', 'claude-code', { kind: 'find', query: 'turn 0' })
  expect(hits?.matches).toEqual([{ uuid: '0', position: 0 }])
  await fs.appendFile(file, '\n' + user('next', 'appended'))
  expect(await search('appended')).toBe('appended')
  await fs.writeFile(file, user('replacement', 'new'))
  expect(await search('appended')).toBeNull()
})

it('preserves Codex ordinals, images, and malformed line handling', async () => {
  const data = [
    '{',
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,YQ==' }] } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'needle' } }),
  ]
  await fs.writeFile(path.join(root, 'rollout-codex1.jsonl'), data.join('\n'))
  const result = await readTranscriptPage(root, 'codex1', 'codex', { kind: 'page' })
  expect(result?.events.length).toBe(1)
  expect(result?.events).toEqual((await readSession(root, 'codex1', 'codex'))?.events)
})
