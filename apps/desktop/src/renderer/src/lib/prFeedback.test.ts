import { afterEach, describe, expect, it, vi } from 'vitest'
import { pendingFeedback, readPR, threadExcerpt } from './prFeedback'

const link = { runtimeId: 'rt-aaaaaaaa', provider: 'fixture', repo: 'test/demo', number: 4 }
const thread = { id: 't', path: 'foo.ts', line: 7, resolved: false, outdated: false, comments: [] }
const pr = {
  ...link, title: 'Test', url: '', headBranch: 'fix', baseBranch: 'main', headSha: 'abc',
  checks: [{ id: 'a', name: 'Test', state: 'fail' as const }, { id: 'b', name: 'Lint', state: 'pending' as const }],
  threads: [thread, { ...thread, resolved: true }, { ...thread, outdated: true }],
}

describe('PR feedback', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('routes commands to the selected provider and rejects mismatched results', async () => {
    const invoke = vi.fn().mockResolvedValueOnce(pr).mockResolvedValueOnce({ ...pr, number: 7 })
    vi.stubGlobal('window', { agentkeeper: { plugins: { invoke } } })
    expect((await readPR(link)).number).toBe(4)
    expect(invoke).toHaveBeenCalledWith('rt-aaaaaaaa', 'fixture', 'fixture.pullRequestProvider.get', { repo: link.repo, number: 4 })
    await expect(readPR(link)).rejects.toThrow(/Mismatched/)
  })
  it('counts only failed checks and current unresolved threads', () => {
    expect(pendingFeedback(pr)).toEqual({ failed: [pr.checks[0]], open: [thread], count: 2 })
  })
  it('keeps the location and latest text of a long discussion', () => {
    const excerpt = threadExcerpt({ ...thread, comments: [{ author: 'A', body: 'x'.repeat(6000) + 'end' }] })
    expect(excerpt).toMatch(/^foo\.ts#7\n…x+end$/)
    expect(excerpt.length).toBeLessThan(4050)
  })
})
