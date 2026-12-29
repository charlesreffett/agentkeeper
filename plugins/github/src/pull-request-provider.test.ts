import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { PluginContext } from '@agentkeeper/sdk'
import { createPullRequestProvider } from './pull-request-provider.js'
import { createPullRequestWatch, WATCH_INTERVAL_MS } from './pull-request-watch.js'
import { configureGitHubApi } from './github-cli.js'

const target = { repo: 'team/project', number: 4, headSha: 'a'.repeat(40) }
const thread = { ...target, threadId: 'review' }
const token = 'secret-token'

const review = (id: string, state: string, submittedAt: string, login = 'alex') => ({ id, state, submittedAt, author: { login } })

function fixture() {
  const check = { id: 'check', name: 'CI', conclusion: 'FAILURE', url: 'https://github.com/team/project/actions/runs/22/job/33' }
  const pr = {
    ...target, headBranch: 'fix', baseBranch: 'main', title: 'Fix', url: 'https://github.com/team/project/pull/4',
    state: 'OPEN', reviewDecision: 'REVIEW_REQUIRED', author: { login: 'author' }, reviews: { nodes: [review('initial', 'COMMENTED', '2026-01-01T00:00:00Z')] },
    commits: { nodes: [{ commit: { oid: target.headSha, statusCheckRollup: { state: 'FAILURE', contexts: { pageInfo: { hasNextPage: false }, nodes: [
      check, { id: 'status', name: 'External', state: 'PENDING' },
    ] } } } }] },
    reviewThreads: { nodes: [{
      id: 'review', resolved: false, outdated: false, path: 'src/file', line: null,
      comments: { nodes: [{ author: { login: 'alex' }, body: 'review body' }] },
    }] },
  }
  const events: string[] = []
  const payloads: Array<Record<string, unknown>> = []
  const others: unknown[] = []
  const latest = { number: target.number }
  const github = { status: 200, headers: {} as Record<string, string>, requests: 0 }
  const writes: unknown[] = []
  const job = { head_sha: target.headSha, check_run_url: 'https://api.github.com/repos/team/project/check-runs/77' }
  const rows: unknown[] = []
  const ctx = {
    storage: { get: async () => undefined },
    secrets: { get: async () => token },
    events: { emit: (name: string, payload: Record<string, unknown>) => { events.push(name); payloads.push(payload) } },
    fetch: async (url: string, init: RequestInit) => {
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + token)
      if (url.includes('/pulls?')) return Response.json(rows)
      if (url.endsWith('/repos/team/project/pulls')) {
        const body = JSON.parse(String(init.body))
        writes.push(body)
        if (body.title === 'Duplicate') return Response.json({ message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }, { field: 'base', code: 'invalid' }] }, { status: 422 })
        const row = { number: 9, title: body.title, html_url: 'https://github.com/team/project/pull/9', head: { sha: target.headSha, ref: body.head.split(':').at(-1) }, base: { ref: body.base } }
        rows.push(row)
        return Response.json(row, { status: 201 })
      }
      if (url.endsWith('/actions/jobs/33')) return Response.json(job)
      if (url.endsWith('/check-runs/77')) return Response.json({ node_id: 'check' })
      const body = JSON.parse(String(init.body))
      if (url.endsWith('/graphql') && body.query.startsWith('query OpenPullRequests')) {
        github.requests++
        assert.deepEqual(body.variables, { owner: 'team', name: 'project' })
        return Response.json({ data: { repository: { latest: { nodes: [latest] }, open: { nodes: [...others, pr] } } } }, github)
      }
      if (url.endsWith('/graphql') && body.query.startsWith('query')) {
        assert.deepEqual(body.variables, { owner: 'team', name: 'project', number: 4 })
        return Response.json({ data: { repository: { nameWithOwner: target.repo, pullRequest: pr } } })
      }
      writes.push(body.variables ?? body)
      return Response.json({ data: {} })
    },
    process: { execFile: async (file: string, args: string[], opts: { env: Record<string, string> }) => {
      assert.equal(file, 'gh')
      assert.deepEqual(args, ['api', '--hostname', 'github.com', '/repos/team/project/actions/jobs/33/logs'])
      assert.equal(opts.env.GH_TOKEN, token)
      return { stdout: 'x'.repeat(70000) + token + 'failure' }
    } },
  } as unknown as PluginContext
  configureGitHubApi(ctx.fetch, token)
  const { provider, poll } = createPullRequestProvider(ctx, repo => {
    assert.equal(repo, target.repo)
    return target.repo
  })
  return { provider, poll, pr, check, events, payloads, others, latest, github, writes, job, rows, ctx }
}

test('returns the pull request state for Inbox filtering', async () => {
  const { provider, pr } = fixture()
  for (const state of ['OPEN', 'CLOSED', 'MERGED']) {
    pr.state = state
    assert.equal((await provider.get(target)).state, state.toLowerCase())
  }
})

test('maps checks, threads and emits only observed transitions', async () => {
  const { provider, pr, check, events } = fixture()
  const result = await provider.get(target)
  assert.deepEqual(result.checks.map(c => c.state), ['fail', 'pending'])
  assert.deepEqual(result.threads[0]?.comments, [{ author: 'alex', body: 'review body' }])
  assert.equal(result.threads[0]?.outdated, false)
  await provider.get(target)
  assert.deepEqual(events, [])
  check.conclusion = 'SUCCESS'
  pr.commits.nodes[0]!.commit.statusCheckRollup.contexts.nodes.pop()
  const page = pr.commits.nodes[0]!.commit.statusCheckRollup.contexts.pageInfo
  page.hasNextPage = true
  await provider.get(target)
  assert.deepEqual(events, [])
  page.hasNextPage = false
  pr.reviewDecision = 'APPROVED'
  pr.reviews.nodes.push(review('new', 'APPROVED', '2026-01-02T00:00:00Z'))
  await provider.get(target)
  check.conclusion = 'FAILURE'
  pr.reviewDecision = 'CHANGES_REQUESTED'
  pr.reviews.nodes.push(review('changes', 'CHANGES_REQUESTED', '2026-01-03T00:00:00Z'))
  await provider.get(target)
  pr.state = 'CLOSED'
  await provider.get(target)
  await provider.get(target)
  assert.deepEqual(events, ['checksPassed', 'reviewReceived', 'approved', 'checksFailed', 'reviewReceived', 'changesRequested', 'closed'].map(e => 'pullRequest.' + e))
})

test('list primes quietly and reports new PRs once', async () => {
  const { provider, rows, events } = fixture()
  await provider.list(target)
  rows.push({ number: 4, head: { sha: target.headSha, ref: 'fix' }, base: { ref: 'main' } })
  assert.equal((await provider.list(target))[0]?.headBranch, 'fix')
  await provider.list(target)
  assert.deepEqual(events, ['pullRequest.opened'])
})

test('rejects stale, closed, malformed and foreign targets before writing', async () => {
  const { provider, pr, writes } = fixture()
  await assert.rejects(provider.resolve({ ...thread, threadId: 'foreign' }))
  await assert.rejects(provider.resolve({ ...thread, headSha: 'b'.repeat(40) }))
  await assert.rejects(provider.reply({ ...thread, repo: 'team/..', body: 'x' }))
  await assert.rejects(provider.reply({ ...thread, number: 0, body: 'x' }))
  await assert.rejects(provider.requestReview({ ...target, reviewers: ['../other'] }))
  pr.reviewThreads.nodes[0]!.outdated = true
  await assert.rejects(provider.resolve(thread))
  pr.state = 'CLOSED'
  await assert.rejects(provider.requestReview({ ...target, reviewers: ['alex'] }))
  assert.deepEqual(writes, [])
})

test('writes with validated thread IDs and reviewer names', async () => {
  const { provider, writes } = fixture()
  await provider.reply({ ...thread, body: 'fixed' })
  await provider.resolve(thread)
  await provider.requestReview({ ...target, reviewers: ['alex'] })
  assert.deepEqual(writes, [{ threadId: 'review', body: 'fixed' }, { threadId: 'review' }, { reviewers: ['alex'] }])
})

test('logs validate job, bound output, and keep credentials out of results and failures', async () => {
  const { provider, job, ctx } = fixture()
  const input = { ...target, checkId: 'check' }
  const logs = await provider.logs(input)
  assert.equal(logs.length, 64000)
  assert.ok(logs.endsWith('***failure'))
  await assert.rejects(provider.logs({ ...input, checkId: 'other' }))
  ctx.process.execFile = async () => { throw new Error(token) }
  await assert.rejects(provider.logs(input), /Actions logs unavailable/)
  job.head_sha = 'different'
  await assert.rejects(provider.logs(input), /does not match/)
})

test('creates a pull request and reports it once', async () => {
  for (const listed of [true, false]) {
    const { provider, writes, events } = fixture()
    if (listed) await provider.list(target)
    const input = { repo: target.repo, headBranch: 'feat/a', baseBranch: 'main', title: ' Title ', body: 'Body', draft: true }
    assert.deepEqual(await provider.create!(input), {
      repo: target.repo, number: 9, title: 'Title', url: 'https://github.com/team/project/pull/9', headBranch: 'feat/a', baseBranch: 'main', headSha: target.headSha,
    })
    await provider.list(target)
    assert.deepEqual(writes, [{ title: 'Title', body: 'Body', head: 'feat/a', base: 'main', draft: true }])
    assert.deepEqual(events, ['pullRequest.opened'])
  }
})

test('creates from a fork and explains a refusal', async () => {
  const { provider, writes, events } = fixture()
  const input = { repo: target.repo, headRepo: 'alex/project', headBranch: 'main', baseBranch: 'main', title: 'Fork', body: '', draft: false }
  await provider.create!(input)
  assert.equal((writes[0] as { head: string }).head, 'alex:main')
  events.length = 0
  await assert.rejects(provider.create!({ ...input, title: 'Duplicate' }), /422: Validation Failed\. A pull request already exists\. base invalid$/)
  assert.deepEqual(events, [])
})

test('rejects malformed creation input before sending it', async () => {
  const { provider, writes } = fixture()
  const input = { repo: target.repo, headBranch: 'feat', baseBranch: 'main', title: 'T', body: '', draft: false }
  for (const bad of [
    { repo: 'team/..' }, { headRepo: 'alex' }, { headBranch: 'main' }, { headBranch: 'other:feat' }, { baseBranch: '' }, { baseBranch: 'a..b' }, { headBranch: '-x' },
    { title: ' ' }, { title: 'x'.repeat(257) }, { body: 'x'.repeat(65537) }, { body: undefined }, { draft: 'yes' },
  ]) await assert.rejects(provider.create!({ ...input, ...bad } as typeof input), JSON.stringify(bad))
  assert.deepEqual(writes, [])
})

const sent = (events: string[], payloads: Array<Record<string, unknown>>) =>
  events.map((name, index) => [name.replace('pullRequest.', ''), payloads[index]?.reviewId ?? String(payloads[index]?.headSha).slice(0, 1)].join(' '))

test('polling alone reports each failed commit and review once, together with renderer reads', async () => {
  const { provider, poll, pr, check, events, payloads, github } = fixture()
  await poll(target.repo)
  await poll(target.repo)
  assert.deepEqual(events, [], 'the first look only primes')
  assert.equal(github.requests, 2, 'one request per round')

  const commit = pr.commits.nodes[0]!.commit
  pr.headSha = commit.oid = 'b'.repeat(40)
  check.conclusion = 'SUCCESS'
  await poll(target.repo)
  assert.deepEqual(events, [], 'one check is still pending')
  check.conclusion = 'FAILURE'
  await provider.get({ ...target })
  await poll(target.repo)
  pr.headSha = commit.oid = 'c'.repeat(40)
  pr.reviews.nodes.push(review('r1', 'COMMENTED', '2026-01-02T00:00:00Z'), review('r2', 'CHANGES_REQUESTED', '2026-01-02T00:00:00Z'))
  await poll(target.repo)
  await provider.get({ ...target })
  assert.deepEqual(sent(events, payloads), ['checksFailed b', 'checksFailed c', 'reviewReceived r1', 'reviewReceived r2', 'changesRequested r2'])
})

test('does not report reviews of the author, or older ones that a dismissal brings back', async () => {
  const { poll, pr, events } = fixture()
  await poll(target.repo)
  pr.reviews.nodes = [review('older', 'CHANGES_REQUESTED', '2025-01-01T00:00:00Z')]
  await poll(target.repo)
  pr.reviews.nodes.push(review('own', 'COMMENTED', '2026-01-02T00:00:00Z', 'author'))
  await poll(target.repo)
  assert.deepEqual(events, [])
})

test('reports a pull request opened between rounds with what already happened to it', async () => {
  const { provider, poll, pr, others, latest, rows, events, payloads } = fixture()
  await poll(target.repo)
  const added = (number: number) => {
    latest.number = number
    others.unshift({ ...structuredClone(pr), number, headBranch: 'new' })
  }
  added(5)
  await poll(target.repo)
  // The renderer lists the next one first, which must not hide its failed check.
  added(6)
  rows.push({ number: 6, head: { sha: target.headSha, ref: 'new' }, base: { ref: 'main' } })
  await provider.list(target)
  await poll(target.repo)
  assert.deepEqual(events.map((name, index) => `${name} ${payloads[index]?.number}`), [
    'pullRequest.opened 5', 'pullRequest.checksFailed 5', 'pullRequest.reviewReceived 5',
    'pullRequest.opened 6', 'pullRequest.checksFailed 6', 'pullRequest.reviewReceived 6',
  ])
})

test('a new pull request keeps its events when its commit is not there yet', async () => {
  const { poll, pr, others, latest, events } = fixture()
  await poll(target.repo)
  const fresh = { ...structuredClone(pr), number: 5 }
  fresh.commits.nodes[0]!.commit.oid = 'f'.repeat(40)
  others.push(fresh)
  latest.number = 5
  await poll(target.repo)
  assert.deepEqual(events, ['pullRequest.opened'])
  fresh.commits.nodes[0]!.commit.oid = fresh.headSha
  await poll(target.repo)
  assert.deepEqual(events.slice(0, 2), ['pullRequest.opened', 'pullRequest.checksFailed'])
})

test('an older pull request that is updated again is not a new one', async () => {
  const { poll, pr, others, latest, events } = fixture()
  latest.number = 90
  await poll(target.repo)
  others.push({ ...structuredClone(pr), number: 80 })
  await poll(target.repo)
  assert.deepEqual(events, [])
})

test('a failing repository backs off without holding up the others', async () => {
  let now = Date.parse('2026-01-01T00:00:00Z')
  const clock = mock.method(Date, 'now', () => now)
  try {
    const { poll, github } = fixture()
    const polled: string[] = []
    const errors: string[] = []
    let healthy = false
    const watch = createPullRequestWatch(async (repo) => {
      polled.push(repo)
      if (repo === 'team/limited') return poll(target.repo)
      if (repo === 'team/broken' && !healthy) throw new Error('down')
    }, (repo) => errors.push(repo))
    const round = async () => {
      polled.length = 0
      await watch.run(['team/limited', 'team/broken', 'team/fine'])
      now += WATCH_INTERVAL_MS
      return polled.map(repo => repo.replace('team/', '')).join(' ')
    }
    github.status = 403
    github.headers = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 22 * 60) }
    assert.equal(await round(), 'limited broken fine')
    github.status = 200
    assert.equal(await round(), 'broken fine')
    assert.equal(await round(), 'fine')
    healthy = true
    assert.equal(await round(), 'broken fine')
    assert.equal(await round(), 'broken fine')
    assert.equal(await round(), 'limited broken fine', 'after the time GitHub gave')
    assert.deepEqual(errors, ['team/limited', 'team/broken', 'team/broken'])
    watch.reset()
    assert.equal(await round(), 'limited broken fine')
  } finally {
    clock.mock.restore()
  }
})
