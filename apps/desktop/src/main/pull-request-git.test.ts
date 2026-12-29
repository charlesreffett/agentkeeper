import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { changesSince, pullRequestContext, pushForPullRequest } from './pull-request-git'

const exec = promisify(execFile)
let root = ''
let repo = ''
const git = async (...args: string[]) => (await exec('git', ['-C', repo, ...args])).stdout.trim()
const remote = async (name: string, ...args: string[]) => (await exec('git', ['-C', path.join(root, name), ...args])).stdout.trim()

async function commit(file: string, content = file): Promise<string> {
  await writeFile(path.join(repo, file), content)
  await git('add', '--', file)
  await git('commit', '-m', `add ${file}`)
  return git('rev-parse', 'HEAD')
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'agentkeeper-pull-request-test-'))
  repo = path.join(root, 'repo')
  await exec('git', ['init', '-q', '--bare', '-b', 'main', path.join(root, 'origin')])
  await exec('git', ['init', '-q', '-b', 'main', repo])
  await git('config', 'user.email', 'test@example.com')
  await git('config', 'user.name', 'Test')
  await git('remote', 'add', 'origin', path.join(root, 'origin'))
  await commit('first.txt')
  await git('push', '-q', '-u', 'origin', 'main')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('pushForPullRequest', () => {
  it('pushes a new branch, sets its upstream, and can be repeated', async () => {
    await git('switch', '-q', '-c', 'feat/a')
    const head = await commit('a.txt')
    expect(await pushForPullRequest(repo, 'feat/a', 'main', 'github')).toEqual({ branch: 'feat/a', repository: null })
    expect(await remote('origin', 'rev-parse', 'feat/a')).toBe(head)
    expect(await git('rev-parse', '--abbrev-ref', 'feat/a@{upstream}')).toBe('origin/feat/a')
    await expect(pushForPullRequest(repo, 'feat/a', 'main', 'github')).resolves.toMatchObject({ branch: 'feat/a' })
  })

  it('never pushes a worktree branch to the base it tracks', async () => {
    const before = await remote('origin', 'rev-parse', 'main')
    await git('switch', '-q', '-c', 'feat', '--track', 'origin/main')
    const head = await commit('a.txt')
    await pushForPullRequest(repo, 'feat', 'main', 'github')
    expect(await remote('origin', 'rev-parse', 'main')).toBe(before)
    expect(await remote('origin', 'rev-parse', 'feat')).toBe(head)
    expect(await git('rev-parse', '--abbrev-ref', 'feat@{upstream}')).toBe('origin/feat')
  })

  it('does not force over a diverged remote branch', async () => {
    await git('switch', '-q', '-c', 'feat')
    const pushed = await commit('a.txt')
    await pushForPullRequest(repo, 'feat', 'main', 'github')
    await git('commit', '-q', '--amend', '-m', 'rewritten')
    await expect(pushForPullRequest(repo, 'feat', 'main', 'github')).rejects.toThrow(/rejected|non-fast-forward/)
    expect(await remote('origin', 'rev-parse', 'feat')).toBe(pushed)
  })

  it('follows a configured push remote and leaves the tracked base alone', async () => {
    await exec('git', ['init', '-q', '--bare', path.join(root, 'fork')])
    await git('remote', 'add', 'fork', path.join(root, 'fork'))
    await git('config', 'remote.pushDefault', 'fork')
    await git('switch', '-q', '-c', 'feat', '--track', 'origin/main')
    const head = await commit('a.txt')
    await pushForPullRequest(repo, 'feat', 'main', 'github')
    expect(await remote('fork', 'rev-parse', 'feat')).toBe(head)
    expect(await git('rev-parse', '--abbrev-ref', 'feat@{upstream}')).toBe('origin/main')
  })

  it('names the repository it pushed to, on the provider\'s host', async () => {
    await exec('git', ['init', '-q', '--bare', path.join(root, 'alex', 'project.git')])
    // Runs what a real host would, in the test folder.
    const ssh = path.join(root, 'ssh')
    await writeFile(ssh, `#!/bin/sh\nfor last; do :; done\ncd '${root}' && eval "$last"\n`, { mode: 0o755 })
    await git('config', 'core.sshCommand', ssh)
    await git('config', 'ssh.variant', 'ssh')
    await git('remote', 'add', 'mirror', 'git@github.com:alex/project.git')
    await git('switch', '-q', '-c', 'feat')
    const head = await commit('a.txt')
    expect(await pushForPullRequest(repo, 'feat', 'main', 'github')).toEqual({ branch: 'feat', repository: 'alex/project' })
    expect(await remote('alex/project.git', 'rev-parse', 'feat')).toBe(head)
  })

  it('refuses the default branch, a detached HEAD, another branch, and a branch without commits', async () => {
    await expect(pushForPullRequest(repo, 'main', 'develop', 'github')).rejects.toThrow('main is the default or base branch')
    await git('switch', '-q', '-c', 'feat')
    await expect(pushForPullRequest(repo, 'feat', 'main', 'github')).rejects.toThrow('no commits that main')
    await expect(pushForPullRequest(repo, 'other', 'main', 'github')).rejects.toThrow('moved from other to feat')
    await git('switch', '-q', '--detach')
    await expect(pushForPullRequest(repo, 'feat', 'main', 'github')).rejects.toThrow('detached HEAD')
    expect(await remote('origin', 'branch', '--format=%(refname:short)')).toBe('main')
  })
})

describe('pullRequestContext', () => {
  it('offers the branch the work started from and counts uncommitted files once', async () => {
    await git('branch', 'develop')
    await git('switch', '-q', '-c', 'feat')
    await writeFile(path.join(repo, 'first.txt'), 'staged')
    await git('add', 'first.txt')
    await writeFile(path.join(repo, 'first.txt'), 'and edited')
    await writeFile(path.join(repo, 'new.txt'), 'untracked')
    expect(await pullRequestContext(repo, 'develop')).toEqual({
      branch: 'feat', defaultBranch: 'main', baseBranch: 'develop', branches: ['main', 'develop'], uncommitted: 2,
    })
    expect(await pullRequestContext(repo, 'origin/main')).toMatchObject({ baseBranch: 'main' })
    expect(await pullRequestContext(repo, 'v1.0')).toMatchObject({ baseBranch: 'main' })
    await git('switch', '-q', '--detach')
    expect(await pullRequestContext(repo)).toMatchObject({ branch: null })
  })
})

describe('changesSince', () => {
  it('compares with the fork point and bounds the diff', async () => {
    await git('switch', '-q', '-c', 'feat')
    await commit('big.txt', 'line\n'.repeat(100_000))
    await git('switch', '-q', 'main')
    await commit('unrelated.txt')
    await git('push', '-q')
    await git('switch', '-q', 'feat')
    const { log, stat, diff } = await changesSince(repo, 'main')
    expect(log).toBe('add big.txt')
    expect(stat).toContain('big.txt')
    expect(diff).toContain('+line')
    expect(diff).toMatch(/…\(truncated\)$/)
    expect(diff.length).toBeLessThan(41_000)
    expect(stat + diff).not.toContain('unrelated.txt')
    await expect(changesSince(repo, '--output=x')).rejects.toThrow('was not found')
  })
})
