import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PluginRecord } from '@shared/ipc-contract'
import { applySuggestion, creationTargets, draftOf, submit, suggest } from './prCreation'

const A = 'rt-aaaaaaaa'
const github = { name: 'origin', url: '', provider: 'github', repository: 'team/app' }
const plugin = (fields: Partial<PluginRecord>) => ({ id: 'github', name: 'GitHub', enabled: true, status: 'active', pullRequestProvider: true, pullRequestCreate: true, ...fields }) as PluginRecord
const target = { runtimeId: A, provider: 'github', repo: 'team/app' }
const request = (sessionId: string) => ({ sessionId, workspace: `${A}~/repo`, branch: 'feat', base: 'main', target })

describe('creationTargets', () => {
  const state = (...plugins: PluginRecord[]) => creationTargets([github, { ...github, name: 'again' }], plugins, A).map((item) => item.state)

  it('says what is missing on the machine of the project', () => {
    expect(state(plugin({}))).toEqual(['ready'])
    expect(state()).toEqual(['install'])
    expect(state(plugin({ enabled: false, runtimeState: 'missing', status: 'inactive', pullRequestProvider: undefined }))).toEqual(['install'])
    expect(state(plugin({ enabled: false, status: 'inactive', pullRequestProvider: false, pullRequestCreate: false }))).toEqual(['enable'])
    expect(state(plugin({ pullRequestCreate: false }))).toEqual(['update'])
    expect(state(plugin({ pullRequestCreate: undefined }))).toEqual(['server'])
  })

  it('leaves out hosts nothing can serve', () => {
    expect(creationTargets([{ name: 'origin', url: '' }, { ...github, provider: 'gitlab' }], [plugin({})], A)).toEqual([])
  })
})

describe('pull request drafts', () => {
  afterEach(() => vi.unstubAllGlobals())
  const pr = { repo: 'team/app', number: 7, title: 'T', url: '', headBranch: 'feat', baseBranch: 'main', headSha: 'abc' }

  it('retries after a push that worked and a create that failed, keeping the text', async () => {
    const pushForPullRequest = vi.fn().mockResolvedValue({ branch: 'feat', repository: 'alex/app' })
    const invoke = vi.fn().mockRejectedValueOnce(new Error('GitHub API 500')).mockResolvedValueOnce(pr)
    vi.stubGlobal('window', { agentkeeper: { git: { pushForPullRequest }, plugins: { invoke } } })
    const draft = draftOf('retry')
    Object.assign(draft, { title: ' Title ', body: 'Body', draft: true })
    expect(await submit(draft, request('retry'))).toBeNull()
    expect(draftOf('retry')).toMatchObject({ title: ' Title ', body: 'Body', draft: true, phase: 'idle', error: 'GitHub API 500' })
    expect(await submit(draft, request('retry'))).toEqual({ provider: 'github', repo: 'team/app', number: 7 })
    expect(invoke).toHaveBeenLastCalledWith(A, 'github', 'github.pullRequestProvider.create', {
      repo: 'team/app', headRepo: 'alex/app', headBranch: 'feat', baseBranch: 'main', title: 'Title', body: 'Body', draft: true,
    })
    expect(draftOf('retry').title).toBe('')
  })

  it('does not create after a failed push, or twice at once', async () => {
    let fail!: (error: Error) => void
    const pushForPullRequest = vi.fn(() => new Promise((_, reject) => { fail = reject }))
    const invoke = vi.fn()
    vi.stubGlobal('window', { agentkeeper: { git: { pushForPullRequest }, plugins: { invoke } } })
    const draft = draftOf('push')
    draft.title = 'Mine'
    const first = submit(draft, request('push'))
    expect(await submit(draft, request('push'))).toBeNull()
    fail(new Error('rejected'))
    expect(await first).toBeNull()
    expect(pushForPullRequest).toHaveBeenCalledTimes(1)
    expect(invoke).not.toHaveBeenCalled()
    expect(draft).toMatchObject({ title: 'Mine', error: 'rejected', phase: 'idle' })
  })

  it('never replaces typed text without asking', async () => {
    const suggestPullRequest = vi.fn().mockRejectedValueOnce(new Error('no login')).mockResolvedValue({ title: 'S', body: 'B' })
    vi.stubGlobal('window', { agentkeeper: { git: { suggestPullRequest } } })
    const draft = draftOf('text')
    draft.title = 'Mine'
    const source = { workspace: 'w', sessionId: 'text', base: 'main' }
    await suggest(draft, source)
    expect(draft).toMatchObject({ title: 'Mine', error: 'no login', suggesting: false })
    await suggest(draft, source)
    expect(draft).toMatchObject({ title: 'Mine', body: 'B', error: '', offered: { title: 'S' } })
    applySuggestion(draft, draft.offered!, true)
    expect(draft).toMatchObject({ title: 'S', offered: null })
    applySuggestion(draft, { title: 'S2', body: 'B2' })
    expect(draft).toMatchObject({ title: 'S2', body: 'B2', offered: null })
  })
})
