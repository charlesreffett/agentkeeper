import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PullRequestContext, PushedBranch } from '../shared/ipc-contract'
import { getBranch, getStatus, listBranches, readRemotes, remoteSources } from './git'
import { t } from './translate'

const exec = promisify(execFile)

const MAX_DIFF_CHARS = 40_000
const MAX_STAT_CHARS = 6_000
const MAX_LOG_CHARS = 8_000

async function git(cwd: string, args: string[]): Promise<string> {
  return (await exec('git', ['-C', cwd, ...args], { maxBuffer: 32 * 1024 * 1024 })).stdout.trim()
}

/** At most `limit` characters: git is stopped there, so a huge diff is never held in memory. */
async function gitUpTo(cwd: string, args: string[], limit: number): Promise<string> {
  try {
    return (await exec('git', ['-C', cwd, ...args], { maxBuffer: limit })).stdout.trim()
  } catch (error) {
    const { code, stdout } = error as { code?: unknown; stdout?: string }
    if (code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error
    return (stdout ?? '').slice(0, limit) + '\n…(truncated)' // i18n-ignore: model-facing text
  }
}

async function config(cwd: string, key: string): Promise<string | null> {
  return git(cwd, ['config', '--get', key]).then((value) => value || null, () => null)
}

export async function pullRequestContext(worktree: string, startedFrom?: string | null): Promise<PullRequestContext> {
  const [branch, status, all, remotes] = await Promise.all([
    getBranch(worktree), getStatus(worktree), listBranches(worktree), readRemotes(worktree),
  ])
  const shortName = (ref: string) => {
    const remote = remotes?.find(({ name }) => ref.startsWith(`${name}/`))
    return remote ? ref.slice(remote.name.length + 1) : ref
  }
  const names = all.map(({ name, isRemote, isDefault }) => ({ name: isRemote ? shortName(name) : name, isDefault }))
  const defaultBranch = names.find(({ isDefault }) => isDefault)?.name ?? null
  const branches = [...new Set(names.map(({ name }) => name))].filter((name) => name !== branch)
  // The recorded start can also be a tag or commit, which nothing can be merged into.
  const started = startedFrom ? [startedFrom, shortName(startedFrom)].find((name) => branches.includes(name)) : undefined
  const changed = new Set([...status.staged.map(({ path }) => path), ...status.unstaged.map(({ path }) => path), ...status.untracked])
  return { branch, defaultBranch, baseBranch: started ?? defaultBranch, branches, uncommitted: changed.size }
}

/** The commit HEAD left `baseBranch` at, judged by whichever copy of the base is most recent; null when no copy is here. */
async function forkPoint(cwd: string, baseBranch: string): Promise<{ sha: string; ahead: number } | null> {
  const remotes = await readRemotes(cwd) ?? []
  let best: { sha: string; ahead: number } | null = null
  for (const ref of [...remotes.map(({ name }) => `refs/remotes/${name}/${baseBranch}`), `refs/heads/${baseBranch}`]) {
    // A local base branch is often behind, so it only counts without a remote one.
    if (best && ref.startsWith('refs/heads/')) break
    try {
      const sha = await git(cwd, ['merge-base', 'HEAD', ref])
      const ahead = Number(await git(cwd, ['rev-list', '--count', `${ref}..HEAD`]))
      if (!best || ahead < best.ahead) best = { sha, ahead }
    } catch { /* not on this remote */ }
  }
  return best
}

export interface BranchChanges {
  log: string
  stat: string
  diff: string
}

export async function changesSince(worktree: string, baseBranch: string): Promise<BranchChanges> {
  const base = await forkPoint(worktree, baseBranch)
  if (!base) throw new Error(t('errors.git.pullRequest.unknownBase', { base: baseBranch }))
  if (!base.ahead) throw new Error(t('errors.git.pullRequest.noCommits', { base: baseBranch }))
  const range = `${base.sha}..HEAD`
  const plain = ['--no-ext-diff', '--no-textconv', '--no-color']
  const [log, stat, diff] = await Promise.all([
    gitUpTo(worktree, ['log', '--no-color', '--format=%s%n%b', range], MAX_LOG_CHARS),
    gitUpTo(worktree, ['diff', ...plain, '--stat', range], MAX_STAT_CHARS),
    gitUpTo(worktree, ['diff', ...plain, range], MAX_DIFF_CHARS),
  ])
  return { log, stat, diff }
}

export async function pushForPullRequest(worktree: string, expectedBranch: string, baseBranch: string, provider: string): Promise<PushedBranch> {
  const branch = await getBranch(worktree)
  if (!branch) throw new Error(t('errors.git.pullRequest.detached'))
  if (branch !== expectedBranch) throw new Error(t('errors.git.pullRequest.branchChanged', { branch, expected: expectedBranch }))
  const { defaultBranch } = await pullRequestContext(worktree)
  if (branch === defaultBranch || branch === baseBranch) throw new Error(t('errors.git.pullRequest.defaultBranch', { branch }))
  if ((await forkPoint(worktree, baseBranch))?.ahead === 0) throw new Error(t('errors.git.pullRequest.noCommits', { base: baseBranch }))

  const remotes = await readRemotes(worktree) ?? []
  const [tracked, merge, pushRemote, pushDefault] = await Promise.all([
    config(worktree, `branch.${branch}.remote`), config(worktree, `branch.${branch}.merge`),
    config(worktree, `branch.${branch}.pushRemote`), config(worktree, 'remote.pushDefault'),
  ])
  const upstream = tracked && tracked !== '.' && merge ? merge.replace(/^refs\/heads\//, '') : null
  // With a mirror on another host, only a push to the provider's own host helps.
  const hosted = (await remoteSources(remotes)).filter(({ type }) => type === provider).map((source) => source.remote)
  const names = hosted.length ? hosted : remotes.map(({ name }) => name)
  const configured = pushRemote ?? pushDefault
  const remote = configured ?? (upstream === branch ? tracked : null) ?? (names.includes('origin') ? 'origin' : names[0])
  if (!remote) throw new Error(t('errors.git.pullRequest.noRemote'))

  // A new worktree's branch tracks the base it started from. Pushing to that
  // would change the base itself, so the branch always goes to its own name.
  const setUpstream = upstream === null || (!configured && upstream !== branch && (upstream === baseBranch || upstream === defaultBranch))
  const ref = `refs/heads/${branch}`
  try {
    await exec('git', ['-C', worktree, 'push', ...(setUpstream ? ['--set-upstream'] : []), '--', remote, `${ref}:${ref}`], {
      maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    })
  } catch (error) {
    const { stderr, message } = error as { stderr?: string; message?: string }
    throw new Error(stderr?.trim() || message || t('errors.git.pushFailed'))
  }
  const url = await git(worktree, ['remote', 'get-url', '--push', remote]).catch(() => remote)
  const [source] = await remoteSources([{ name: remote, url }])
  return { branch, repository: source?.repo ?? null }
}
