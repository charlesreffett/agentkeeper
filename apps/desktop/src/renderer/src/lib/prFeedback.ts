import { z } from 'zod'
import type { RuntimeId } from '@shared/runtime-identity'
import { queryKeys } from '@/lib/queryKeys'
import type { PullRequestCreateInput, PullRequestFeedback, PullRequestSummary } from '@agentkeeper/sdk'

export const feedbackComposers = new Map<string, (quote: string, task: string) => boolean>()

/** The plugin on `runtimeId` answers: the machine that has the project. */
export type Target = { runtimeId: RuntimeId; provider: string; repo: string }
export type Link = Target & { number: number }
const summary = z.object({
  repo: z.string(), number: z.number().int().positive(), title: z.string(), url: z.string(),
  headBranch: z.string(), baseBranch: z.string(), headSha: z.string().min(1),
})
const feedback = summary.extend({
  state: z.enum(['open', 'closed', 'merged']).optional(),
  checks: z.array(z.object({
    id: z.string(), name: z.string(), state: z.enum(['pass', 'fail', 'pending', 'skip']), url: z.string().optional(),
  })),
  threads: z.array(z.object({
    id: z.string(), path: z.string(), line: z.number().nullable(), resolved: z.boolean(), outdated: z.boolean(),
    comments: z.array(z.object({ author: z.string(), body: z.string() })),
  })),
})

export function invoke(target: Target, method: 'get' | 'list' | 'logs' | 'reply' | 'resolve' | 'requestReview' | 'create', args: Record<string, unknown> = {}) {
  return window.agentkeeper.plugins.invoke(target.runtimeId, target.provider, target.provider + '.pullRequestProvider.' + method, { repo: target.repo, ...args })
}

export async function listPRs(target: Target): Promise<PullRequestSummary[]> {
  return summary.array().parse(await invoke(target, 'list')).filter(pr => pr.repo === target.repo)
}

export async function createPR(target: Target, input: Omit<PullRequestCreateInput, 'repo'>): Promise<PullRequestSummary> {
  const pr = summary.parse(await invoke(target, 'create', { ...input }))
  if (pr.repo !== target.repo) throw new Error('Mismatched pull request') // i18n-ignore: protocol error
  return pr
}

export async function readPR(link: Link): Promise<PullRequestFeedback> {
  const pr = feedback.parse(await invoke(link, 'get', { number: link.number }))
  if (pr.repo !== link.repo || pr.number !== link.number) throw new Error('Mismatched pull request') // i18n-ignore: protocol error
  return pr
}

export function closed(pr: PullRequestFeedback & { state?: string }) {
  return pr.state === 'closed' || pr.state === 'merged'
}

export function pendingFeedback(pr: PullRequestFeedback) {
  const failed = pr.checks.filter(check => check.state === 'fail')
  const open = pr.threads.filter(thread => !thread.resolved && !thread.outdated)
  return { failed, open, count: failed.length + open.length }
}

export function threadExcerpt(thread: PullRequestFeedback['threads'][number]) {
  const location = thread.path + (thread.line ? '#' + thread.line : '')
  const body = thread.comments.map(c => c.author + ' — ' + c.body).join('\n')
  return location + '\n' + (body.length > 4000 ? '…' + body.slice(-4000) : body)
}

export function feedbackQuery(link: Link) {
  return {
    queryKey: queryKeys.pullRequests.feedback(link.runtimeId, link.provider, link.repo, link.number),
    queryFn: () => readPR(link),
    retry: false,
    staleTime: 60_000,
  }
}
