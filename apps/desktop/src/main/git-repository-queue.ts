import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { canonicalPath } from './canonical-path'

const exec = promisify(execFile)
const tails = new Map<string, Promise<unknown>>()

/** Runs worktree and branch writes one at a time per repository. Linked
 *  worktrees share a queue because they share refs and config. Never call it
 *  from inside an operation already queued for the same repository. */
export async function inRepositoryQueue<T>(cwd: string, operation: () => Promise<T>): Promise<T> {
  const { stdout } = await exec('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd })
  const key = canonicalPath(stdout.replace(/\r?\n$/, ''))
  const run = (tails.get(key) ?? Promise.resolve()).then(operation)
  const tail = run.catch(() => {})
  tails.set(key, tail)
  try {
    return await run
  } finally {
    if (tails.get(key) === tail) tails.delete(key)
  }
}

const LOCK_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1600]

/** "File exists" is what separates a held lock from one that can never be
 *  taken, such as a read-only .git folder. */
export function isGitLockError(err: unknown): boolean {
  const { stderr, message } = (err ?? {}) as { stderr?: string; message?: string }
  return /could not lock config file .*: File exists|Unable to create '.*\.lock': File exists/.test(stderr || message || '')
}

/** Runs git, waiting out a lock held by another process. The lock file is
 *  never removed: its owner may still be writing. */
export async function gitWithLockRetry(cwd: string, args: string[]): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      // Lock errors are recognized by their text, so it must not be translated.
      const { stdout } = await exec('git', args, { cwd, env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 10 * 1024 * 1024 })
      return stdout
    } catch (err) {
      const wait = LOCK_RETRY_DELAYS_MS[attempt]
      if (wait === undefined || !isGitLockError(err)) throw err
      // Jitter keeps two processes that collided once from colliding again.
      await delay(wait * (0.75 + Math.random() / 2))
    }
  }
}
