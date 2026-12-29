import type {
  PluginContext, PullRequestEventPayload, PullRequestFeedback, PullRequestProvider, PullRequestSummary,
} from '@agentkeeper/sdk'
import { resolveCredential } from './accounts.js'
import { createPR, listPRs, mapPRState } from './github-cli.js'
import { t } from './l10n.js'
import { GitHubRequestError } from './pull-request-watch.js'

type Target = Parameters<PullRequestProvider['get']>[0]
type Head = Target & { headSha: string }
type Context = { id: string; name: string; status?: string; state?: string; conclusion?: string; url?: string | null }
type Thread = Omit<PullRequestFeedback['threads'][number], 'comments'> & {
  comments: { nodes: Array<{ author: { login: string } | null; body: string }> }
}
type Snapshot = Omit<PullRequestSummary, 'repo'> & {
  state: string
  author: { login: string } | null
  reviewDecision: string | null
  reviews: { nodes: Array<{ id: string; state: string; submittedAt: string; author: { login: string } | null }> }
  commits: { nodes: Array<{ commit: { oid: string; statusCheckRollup: { state: string; contexts: { nodes: Context[]; pageInfo: { hasNextPage: boolean } } } | null } }> }
}

// The pull requests of a repository that are watched for changes: those updated last.
const WATCHED = 30

const snapshotFields = `
      number title url state headBranch:headRefName baseBranch:baseRefName headSha:headRefOid
      author { login }
      reviewDecision
      reviews(last:20, states:[APPROVED, CHANGES_REQUESTED, COMMENTED]) { nodes { id state submittedAt author { login } } }
      commits(last:1) { nodes { commit { oid statusCheckRollup {
        state contexts(first:100) { pageInfo { hasNextPage } nodes {
          ... on CheckRun { id name status conclusion url:detailsUrl }
          ... on StatusContext { id name:context state url:targetUrl }
        } }
      } } } }`

const openQuery = `query OpenPullRequests($owner:String!, $name:String!) {
  repository(owner:$owner, name:$name) {
    latest: pullRequests(first:1, orderBy:{field:CREATED_AT, direction:DESC}) { nodes { number } }
    open: pullRequests(first:${WATCHED}, states:OPEN, orderBy:{field:UPDATED_AT, direction:DESC}) { nodes {${snapshotFields}
    } }
  }
}`

const query = `query Feedback($owner:String!, $name:String!, $number:Int!) {
  repository(owner:$owner, name:$name) {
    nameWithOwner
    pullRequest(number:$number) {${snapshotFields}
      reviewThreads(last:100) {
        nodes {
          id path line resolved:isResolved outdated:isOutdated
          comments(last:20) { nodes { author { login } body } }
        }
      }
    }
  }
}`

function checkState(check: Pick<Context, 'status' | 'state' | 'conclusion'>): PullRequestFeedback['checks'][number]['state'] {
  switch (check.conclusion ?? check.state ?? check.status) {
    case 'SUCCESS': return 'pass'
    case 'SKIPPED': case 'NEUTRAL': return 'skip'
    case 'PENDING': case 'EXPECTED': case 'QUEUED': case 'IN_PROGRESS':
    case 'WAITING': case 'REQUESTED': return 'pending'
    default: return 'fail'
  }
}

function summary(pr: PullRequestSummary): PullRequestSummary {
  const { repo, number, headBranch, baseBranch, headSha, title, url } = pr
  return { repo, number, headBranch, baseBranch, headSha, title, url }
}

const repoName = /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/

/** Stricter than `git check-ref-format` needs: `owner:branch` must stay unambiguous. */
function validBranch(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[\s\x00-\x1f\x7f~^:?*[\\]|\.\.|@\{|^[-/]|[/.]$|\/\/|\.lock$/.test(name)
}

function checksOf(pr: Snapshot): string {
  const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup
  if (!rollup) return ''
  // A partial page of green checks must never imply that the entire run passed.
  if (rollup.contexts.pageInfo.hasNextPage) return checkState({ state: rollup.state })
  const states = rollup.contexts.nodes.map(checkState)
  if (states.includes('fail')) return 'fail'
  return states.includes('pass') && !states.includes('pending') ? 'pass' : ''
}

type Observation = { sha: string; state: string; decision: string | null; checks: string; reviews: string[]; reviewedAt: string }
const UNSEEN: Observation = { sha: '', state: 'OPEN', decision: null, checks: '', reviews: [], reviewedAt: '' }
const MAX_OBSERVED = 5000

export function createPullRequestProvider(ctx: PluginContext, requireRepo: (repo: unknown) => string) {
  const observed = new Map<string, Observation>()
  const newest = new Map<string, number>()

  function repository(repo: string) {
    if (typeof repo !== 'string' || !repoName.test(repo) || repo.length >= 300) {
      throw new Error(t('feedback.repository'))
    }
    return requireRepo(repo)
  }

  async function send(token: string, path: string, body?: unknown): Promise<Response> {
    const response = await ctx.fetch(`https://api.github.com${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw new GitHubRequestError(t('feedback.request', { status: response.status }), response)
    return response
  }

  async function api<T>(token: string, path: string, body?: unknown): Promise<T> {
    return (await send(token, path, body)).json() as Promise<T>
  }

  async function graphql<T>(token: string, query: string, variables: object): Promise<T> {
    const response = await send(token, '/graphql', { query, variables })
    const result = await response.json() as { data?: T; errors?: unknown[] }
    if (!result.data || result.errors?.length) throw new GitHubRequestError(t('feedback.graphql'), response)
    return result.data
  }

  async function read({ repo, number }: Target) {
    repository(repo)
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error(t('feedback.number'))
    const [owner, name] = repo.split('/')
    const token = await resolveCredential(ctx, repo)
    const data = await graphql<{ repository: { nameWithOwner: string; pullRequest: Snapshot & { reviewThreads: { nodes: Thread[] } } } }>(
      token, query, { owner, name, number },
    )
    const pr = data.repository?.pullRequest
    const commit = pr?.commits.nodes[0]?.commit
    if (!pr || pr.number !== number || data.repository.nameWithOwner.toLowerCase() !== repo.toLowerCase()
      || !/^[a-f0-9]{40}$/i.test(pr.headSha) || commit?.oid !== pr.headSha) {
      throw new Error(t('feedback.target'))
    }
    // Stay below the host's 1 MiB command limit even for long review discussions.
    let remaining = 240000
    function boundedBody(body: string) {
      const length = Math.min(remaining, body.length)
      remaining -= length
      return length < body.length ? body.slice(0, length) + '…' : body
    }
    const feedback: PullRequestFeedback = {
      ...summary({ ...pr, repo }),
      state: mapPRState(pr.state),
      checks: (commit.statusCheckRollup?.contexts.nodes ?? []).map(check => ({
        id: check.id, name: check.name, state: checkState(check),
        ...(check.url?.startsWith('https://') ? { url: check.url } : {}),
      })),
      threads: pr.reviewThreads.nodes.map(({ comments, ...thread }) => ({
        ...thread, comments: comments.nodes.map(c => ({ author: c.author?.login ?? '', body: boundedBody(c.body) })),
      })),
    }
    return { token, pr, feedback }
  }

  async function current(input: Head) {
    const result = await read(input)
    if (result.pr.state !== 'OPEN' || result.pr.headSha !== input.headSha) {
      throw new Error(t('feedback.head'))
    }
    return result
  }

  async function currentThread(input: Head & { threadId: string }) {
    const { token, feedback } = await current(input)
    if (!feedback.threads.some(t => t.id === input.threadId && !t.resolved && !t.outdated)) {
      throw new Error(t('feedback.thread'))
    }
    return token
  }

  function remember(key: string, observation: Observation) {
    observed.delete(key)
    if (observed.size >= MAX_OBSERVED) observed.delete(observed.keys().next().value!)
    observed.set(key, observation)
  }

  function opened(payload: PullRequestEventPayload) {
    const { repo, number } = payload
    newest.set(repo, Math.max(newest.get(repo) ?? 0, number))
    // Checks that fail before anything reads the new pull request still count as a change.
    if (!observed.has(`${repo}#${number}`)) remember(`${repo}#${number}`, UNSEEN)
    ctx.events.emit('pullRequest.opened', payload)
  }

  /** `known` is the newest pull request at an earlier look, if there was one. */
  function observe(repo: string, pr: Snapshot, known: number | undefined) {
    const { number, headBranch, baseBranch, headSha } = pr
    const payload = { repo, number, headBranch, baseBranch, headSha }
    const key = `${repo}#${number}`
    if (pr.state === 'OPEN' && known !== undefined && number > known && !observed.has(key)) opened(payload)
    // The two differ for a moment after a push; the next look has the new commit.
    if (pr.commits.nodes[0]?.commit.oid !== headSha) return
    const previous = observed.get(key)
    const reviews = pr.reviews.nodes
    const next: Observation = {
      sha: headSha, state: pr.state, decision: pr.reviewDecision, checks: checksOf(pr),
      reviews: reviews.map(review => review.id),
      reviewedAt: reviews.reduce((latest, review) => (review.submittedAt > latest ? review.submittedAt : latest), previous?.reviewedAt ?? ''),
    }
    remember(key, next)
    if (!previous) return
    if (next.state !== 'OPEN') {
      if (next.state === 'CLOSED' && previous.state === 'OPEN') ctx.events.emit('pullRequest.closed', payload)
      return
    }
    if (previous.state === 'CLOSED') opened(payload)
    if (previous.sha !== next.sha || previous.checks !== next.checks) {
      if (next.checks === 'fail') ctx.events.emit('pullRequest.checksFailed', payload)
      if (next.checks === 'pass') ctx.events.emit('pullRequest.checksPassed', payload)
    }
    for (const { id, state, submittedAt, author } of reviews) {
      // Dismissing a review can bring an older one back into the page.
      if (previous.reviews.includes(id) || submittedAt < previous.reviewedAt) continue
      // GitHub records an author's replies as reviews. Reporting them would let an agent that replies trigger itself.
      if (author && author.login === pr.author?.login) continue
      ctx.events.emit('pullRequest.reviewReceived', { ...payload, reviewId: id })
      if (state === 'CHANGES_REQUESTED') ctx.events.emit('pullRequest.changesRequested', { ...payload, reviewId: id })
    }
    if (next.decision !== previous.decision && next.decision === 'APPROVED') ctx.events.emit('pullRequest.approved', payload)
  }

  /** One request per repository: reports what changed on its open pull requests since the last look. */
  async function poll(repo: string): Promise<void> {
    const [owner, name] = repository(repo).split('/')
    const { repository: found } = await graphql<{ repository: { latest: { nodes: Array<{ number: number }> }; open: { nodes: Snapshot[] } } }>(
      await resolveCredential(ctx, repo), openQuery, { owner, name },
    )
    const known = newest.get(repo)
    newest.set(repo, Math.max(known ?? 0, found.latest.nodes[0]?.number ?? 0))
    for (const pr of found.open.nodes) observe(repo, pr, known)
  }

  const provider: PullRequestProvider = {
    async list({ repo }) {
      const rows = await listPRs(repository(repo), { state: 'open' })
      const previous = newest.get(repo)
      newest.set(repo, Math.max(previous ?? 0, ...rows.map(row => row.number)))
      return rows.map(({ number, title, url, headRef, baseRef, headSha }) => {
        const payload = { repo, number, headBranch: headRef, baseBranch: baseRef, headSha }
        if (previous !== undefined && number > previous) opened(payload)
        return { ...payload, title, url }
      })
    },
    async get(input) {
      const { pr, feedback } = await read(input)
      observe(input.repo, pr, newest.get(input.repo))
      return feedback
    },
    async reply(input) {
      const { threadId, body } = input
      if (!threadId || typeof body !== 'string' || !body.trim() || body.length > 65536) throw new Error(t('feedback.reply'))
      const token = await currentThread(input)
      await graphql(token, `mutation Reply($threadId:ID!, $body:String!) {
        addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$threadId, body:$body}) { comment { id } }
      }`, { threadId, body })
    },
    async resolve(input) {
      const { threadId } = input
      if (!threadId) throw new Error(t('feedback.threadId'))
      const token = await currentThread(input)
      await graphql(token, `mutation Resolve($threadId:ID!) {
        resolveReviewThread(input:{threadId:$threadId}) { thread { id } }
      }`, { threadId })
    },
    async requestReview(input) {
      const { repo, number, reviewers } = input
      if (!Array.isArray(reviewers) || !reviewers.length || reviewers.length > 15
        || reviewers.some(name => typeof name !== 'string' || !/^[\w-]{1,100}$/.test(name))) {
        throw new Error(t('feedback.reviewers'))
      }
      const { token } = await current(input)
      await api(token, `/repos/${repo}/pulls/${number}/requested_reviewers`, { reviewers })
    },
    async create({ repo, headRepo = repo, headBranch, baseBranch, title, body, draft }) {
      repository(repo)
      if (typeof headRepo !== 'string' || !repoName.test(headRepo) || headRepo.length >= 300) throw new Error(t('feedback.repository'))
      const fork = headRepo.toLowerCase() !== repo.toLowerCase()
      if (!validBranch(headBranch) || !validBranch(baseBranch) || (!fork && headBranch === baseBranch)) throw new Error(t('create.branches'))
      if (typeof title !== 'string' || !title.trim() || title.length > 256) throw new Error(t('create.title'))
      if (typeof body !== 'string' || body.length > 65536) throw new Error(t('create.body'))
      if (typeof draft !== 'boolean') throw new Error(t('create.draft'))
      const listed = newest.has(repo)
      const pr = await createPR(repo, {
        repo, title: title.trim(), body, base: baseBranch, draft, head: fork ? `${headRepo.split('/')[0]}:${headBranch}` : headBranch,
      })
      const payload = { repo, number: pr.number, headBranch: pr.headRef, baseBranch: pr.baseRef, headSha: pr.headSha }
      // A list() that ran meanwhile has already reported it.
      if (!listed || newest.get(repo)! < pr.number) opened(payload)
      return { ...payload, title: pr.title, url: pr.url }
    },
    async logs(input) {
      const { token, feedback } = await current(input)
      const { repo, headSha, checkId } = input
      const check = feedback.checks.find(c => c.id === checkId && c.state === 'fail')
      const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/\d+\/job\/(\d+)(?:[?#].*)?$/.exec(check?.url ?? '')
      if (!match || match[1]!.toLowerCase() !== repo.toLowerCase()) throw new Error(t('feedback.noJob'))
      const path = `/repos/${repo}/actions/jobs/${match[2]}`
      const job = await api<{ head_sha: string; check_run_url: string }>(token, path)
      const runId = /\/(\d+)$/.exec(job.check_run_url)?.[1]
      if (job.head_sha !== headSha || !runId) throw new Error(t('feedback.jobHead'))
      const run = await api<{ node_id: string }>(token, `/repos/${repo}/check-runs/${runId}`)
      if (run.node_id !== checkId) throw new Error(t('feedback.jobCheck'))
      // gh handles the signed storage redirect. Never put tokens in argv or forward stderr.
      try {
        const { stdout } = await ctx.process.execFile('gh', ['api', '--hostname', 'github.com', `${path}/logs`], {
          env: { GH_TOKEN: token, GH_PROMPT_DISABLED: '1' }, timeoutMs: 20000,
        })
        return stdout.replaceAll(token, '***').slice(-64000)
      } catch {
        throw new Error(t('feedback.logs'))
      }
    },
  }
  return { provider, opened, poll }
}
