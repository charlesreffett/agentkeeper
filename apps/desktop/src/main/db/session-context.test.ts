import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { getRawSqlite, initDb } from './index'
import { captureImages, digest, imageBlocks, readContext, recoveries, rememberLine, storedImages, writeContext } from '../context-store'
import { prepareChoice, sessionPreview } from '../session-context'
import { changeRoleTarget, changeSoloTarget, getAgent, getSession, soloRole, updateAgent } from '../session-registry'
import { withHistory } from '../session-transfer'
import { readSession } from '../sessions'

vi.mock('../settings', () => ({ settingsStore: {} }))
vi.mock('../models', () => ({ getAvailableModels: async () => ({ models: [] }) }))
vi.mock('../permission-modes', () => ({ permissionModeFor: async () => 'read-only' }))
vi.mock('../capabilities', () => ({ getCapabilities: async (id: string) => ({ agencies: ['claude-code', 'opencode'].includes(id) }) }))
vi.mock('../sessions', () => ({ readSession: vi.fn(async () => ({ events: [
  { role: 'user', content: [{ type: 'text', text: 'Use the keychain because we must avoid plaintext.' }] },
  { role: 'assistant', content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'Completed migration.' }] },
  { role: 'user', isSidechain: true, content: [{ type: 'text', text: 'private' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(30000) }] },
] })) }))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-context-'))
const harnesses = ['claude-code', 'codex', 'cursor', 'opencode', 'grok']
const pairs = harnesses.flatMap(from => harnesses.filter(to => to !== from).map(to => [from, to] as const))
const image = { name: 'design.png', mimeType: 'image/png', content: 'iVBORw0KGgo=' }
const key = digest(image.content)

beforeAll(async () => {
  await initDb(dir, 'test')
  const db = getRawSqlite()
  for (const id of [...harnesses, 'solo', 'team']) {
    db.prepare("INSERT INTO sessions(local_id,initial_prompt,started_at,last_activity_at) VALUES (?, 'Fix sign-in', 1, 2)").run(id)
    db.prepare("INSERT INTO agents(local_id,session_local_id,harness_id,sdk_session_id,started_at,last_activity_at) VALUES (?,?,?,'native',1,2)").run(id, id, id)
  }
  db.exec("UPDATE sessions SET agency_id='test' WHERE local_id='team'")
})
afterAll(() => {
  getRawSqlite().close()
  fs.rmSync(dir, { recursive: true, force: true })
})

it.each(pairs)('prepares visible context from %s for %s', async (from, to) => {
  const p = await sessionPreview(from, to, 'model')
  expect(readSession).toHaveBeenLastCalledWith(null, 'native', from)
  expect(p.recent).not.toContain('keychain')
  const { pending } = prepareChoice(p, { ...p.notes, revision: p.revision }, true)
  expect(pending.prefix).toContain('keychain')
  expect(pending.prefix).not.toMatch(/hidden|private/)
  expect(pending.prefix.length).toBeLessThanOrEqual(p.budget)
})

it('checks revision, missing logs, user edits, image scope and text-only fallback', async () => {
  captureImages('solo', 'claude-code', [image, image])
  expect(storedImages('solo')).toHaveLength(1)
  expect(() => imageBlocks('codex', [key])).toThrow()
  const first = await sessionPreview('solo', 'cursor')
  const choice = { ...first.notes, images: [key], revision: first.revision }
  expect(() => prepareChoice(first, choice, true)).toThrow(/Describe/)
  choice.captions[key] = 'Dashboard with a left sidebar'
  const prepared = prepareChoice(first, choice, true)
  const held = { ...first, pendingImages: [key] }
  expect(() => prepareChoice(held, { ...choice, images: [] }, true)).toThrow(/describe/)
  expect(prepareChoice(held, choice, true).pending.descriptions).toEqual([key])
  expect(prepared.pending.images).toEqual([])
  expect(prepared.pending.prefix).toContain('left sidebar')
  rememberLine('solo', 'user', 'Use a top bar instead')
  vi.mocked(readSession).mockResolvedValueOnce(null)
  const next = await sessionPreview('solo', 'cursor')
  expect(next.missing).toBe(1)
  expect(next.suggested).toContain('top bar')
  expect(() => prepareChoice(next, choice, true)).toThrow(/changed/)
})

it('keeps the approved payload and replay across restart, injects only once, and cascades deletion', async () => {
  const p = await sessionPreview('solo', 'codex')
  const prepared = prepareChoice(p, { ...p.notes, summary: 'Edited decision', images: [key], revision: p.revision }, true)
  const history = [{ harnessId: 'claude-code', sdkSessionId: 'native' }]
  changeSoloTarget('solo', { harnessId: 'codex', model: 'new', permissionMode: null, effort: null },
    { sdkSessionId: null, transcriptHistory: history }, prepared)
  const turn = { type: 'user' as const, message: { role: 'user' as const, content: 'next request' } }
  const info = { sessionId: 'solo', agentLocalId: 'solo', windowLabel: 'weekly', resetsAt: null, autoContinue: false, nextAttemptAt: null }
  writeContext('solo', 'recovery', { info, replay: [turn], dispatching: true })
  getRawSqlite().close()
  await initDb(dir, 'test')
  expect(recoveries()).toEqual([{ info, replay: [turn], dispatching: true }])
  expect(readContext('solo', 'notes')?.summary).toBe('Edited decision')
  const agent = getAgent('solo')!
  const session = getSession('solo')!
  const wrapped = withHistory((async function* () { yield turn; yield turn })(), agent, session)
  const out = []
  for await (const msg of wrapped) out.push(msg.message.content)
  expect(out).toEqual([[{ type: 'text', text: prepared.pending.prefix }, ...imageBlocks('solo', [key]),
    { type: 'text', text: 'next request' }], 'next request'])
  const replay = { ...turn, message: { ...turn.message, content: imageBlocks('solo', [key]) } }
  const once = withHistory((async function* () { yield replay })(), agent, session)
  expect((await once[Symbol.asyncIterator]().next()).value.message.content).toHaveLength(2)
  getRawSqlite().prepare('DELETE FROM sessions WHERE local_id=?').run('solo')
  expect(storedImages('solo')).toEqual([])
  expect(recoveries()).toEqual([])
})

it('persists solo role ownership independently of the team fallback', async () => {
  updateAgent('team', { roleId: 'developer', harnessId: 'opencode' })
  const p = await sessionPreview('team', 'codex')
  expect(p.agencyMode).toBe('solo')
  const prepared = prepareChoice(p, { ...p.notes, revision: p.revision }, true)
  changeRoleTarget(getAgent('team')!, { harnessId: 'codex', handoff: { solo: true, effort: null, permissionMode: null } }, prepared)
  expect(soloRole('team')?.harnessId).toBe('codex')
  expect(getSession('team')?.harnessId).toBe('claude-code')
  expect((await sessionPreview('team', 'opencode')).agencyMode).toBe('team')
})
