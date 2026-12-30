import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { fetchOutput, findOlder, historyCursor, readOlder } from './transcriptPages'

afterEach(() => vi.unstubAllGlobals())

it('crosses transcript segments, excludes already loaded matches and fetches the original tool result', async () => {
  const deferred = { position: 2, uuid: 'tool', block: 0 }
  const result = { type: 'tool_result', content: '', tool_use_id: 'call' }
  const read = vi.fn(async (_cwd, id, _harness, request) => {
    if (request.kind === 'find') return { matches: [{ position: 0, uuid: id }, { position: 2, uuid: 'tool' }] }
    if (request.kind === 'tool') return { events: [{ content: [{ ...result, content: 'output' }] }] }
    if (id === 'new' && !request.before) {
      return { before: 2, events: [{ uuid: 'tool', content: [{ ...result, deferred }] }] }
    }
    return { events: [{ uuid: id, content: [] }] }
  })
  vi.stubGlobal('window', { agentkeeper: { sessions: { read } } })
  const cursor = historyCursor({
    sdkSessionId: 'new', harnessId: 'codex', transcriptHistory: [{ sdkSessionId: 'old', harnessId: 'claude-code' }],
  }, 'cwd')
  const latest = await readOlder(cursor)
  expect(read).toHaveBeenCalledTimes(1)
  const hits = await findOlder(reactive(latest.cursor!), 'word')
  expect(hits.map(hit => hit.uuid)).toEqual(['old', 'tool', 'new'])
  const older = await readOlder(latest.cursor!)
  const oldest = await readOlder(older.cursor!)
  expect(older.events[0]?.uuid).toBe('new')
  expect(oldest.events[0]?.uuid).toBe('old')
  expect(oldest.cursor).toBeUndefined()
  const tool = reactive(latest.events[0]!.content[0]!)
  if (tool.type !== 'tool_result') throw new Error('Missing result')
  expect((await fetchOutput(tool)).content).toBe('output')
  expect(read).toHaveBeenLastCalledWith('cwd', 'new', 'codex', { kind: 'tool', ...deferred })
})
