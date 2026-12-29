export const WATCH_INTERVAL_MS = 5 * 60 * 1000
const MAX_WAIT_MS = 60 * 60 * 1000
// The next round starts less than an interval after a failure in this one.
const SLACK_MS = 60 * 1000

/** `retryAt` is when GitHub said it answers again, if it did. */
export class GitHubRequestError extends Error {
  readonly retryAt: number | undefined

  constructor(message: string, response: Response) {
    super(message)
    const after = Number(response.headers.get('retry-after'))
    const reset = Number(response.headers.get('x-ratelimit-reset'))
    if (after > 0) this.retryAt = Date.now() + after * 1000
    else if (response.headers.get('x-ratelimit-remaining') === '0' && reset > 0) this.retryAt = reset * 1000
  }
}

/** Polls repositories one after another. A failing one waits longer each time, without holding up the others. */
export function createPullRequestWatch(poll: (repo: string) => Promise<void>, failed: (repo: string, error: unknown) => void) {
  const failures = new Map<string, { count: number; until: number }>()
  let running = false
  return {
    reset(): void {
      failures.clear()
    },
    async run(repos: Iterable<string>): Promise<void> {
      if (running) return
      running = true
      try {
        for (const repo of [...repos]) {
          const failure = failures.get(repo)
          if (failure && Date.now() < failure.until) continue
          try {
            await poll(repo)
            failures.delete(repo)
          } catch (error) {
            const count = (failure?.count ?? 0) + 1
            const now = Date.now()
            const retryAt = error instanceof GitHubRequestError ? error.retryAt ?? 0 : 0
            const until = Math.min(now + MAX_WAIT_MS, Math.max(retryAt, now + WATCH_INTERVAL_MS * 2 ** (count - 1)))
            failures.set(repo, { count, until: retryAt >= until ? until : until - SLACK_MS })
            failed(repo, error)
          }
        }
      } finally {
        running = false
      }
    },
  }
}
