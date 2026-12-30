import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RemoteContext, RemoteGitRequest } from '../shared/remote-assignment'

const mocks = vi.hoisted(() => ({ exchangeGit: vi.fn(), returnedCode: vi.fn(), getAssignment: vi.fn(), root: '' }))
vi.mock('./peers', () => mocks)
vi.mock('./runtime/environment', () => ({ runtimePaths: () => ({ userData: mocks.root }) }))
vi.mock('./remote-workers', () => ({ readWorkerCode: vi.fn(), remoteProjectPath: () => path.join(mocks.root, 'destination') }))
vi.mock('./remote-assignments', () => mocks)
vi.mock('./session-assignments', () => mocks)
vi.mock('./worktrees', () => ({
  worktreeHead: async (cwd: string) => git(cwd, 'rev-parse', 'HEAD'),
  createWorktree: async (repo: string, { baseRef, branchRequest }: { baseRef: string; branchRequest: string }) => {
    const target = path.join(mocks.root, 'integration')
    git(repo, 'worktree', 'add', '-q', '-b', branchRequest, target, baseRef)
    return { path: target, branch: branchRequest, head: baseRef }
  },
}))

import { integrateAssignments } from './integrate-assignments'
import { bundleCommits, importBundle } from './git-bundles'
import { handleRemoteGit, shareRevision } from './remote-git'

vi.setConfig({ testTimeout: 20_000 })

const projectId = createHash('sha256').update('project').digest('hex')
const peer = (peerId: string) => ({ peerId, host: peerId, owner: 'owner', profile: 'test' })
const context: RemoteContext = {
  source: peer('source'), destination: peer('destination'), linkId: 'link',
  projects: [{ id: projectId, name: 'Project' }], authorized: () => true,
}
const target = () => ({ id: randomUUID(), projectId })
let source: string
let destination: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
function commitFile(cwd: string, name: string, content: string | Buffer): string {
  fs.writeFileSync(path.join(cwd, name), content)
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-q', '-m', name)
  return git(cwd, 'rev-parse', 'HEAD')
}
const share = (revision = git(source, 'rev-parse', 'HEAD')) => shareRevision('link', target(), source, revision, () => true)
const uploads = () => mocks.exchangeGit.mock.calls.filter(([, request]) => (request as RemoteGitRequest).kind === 'upload').length

beforeEach(() => {
  mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-remote-git-'))
  source = path.join(mocks.root, 'source')
  destination = path.join(mocks.root, 'destination')
  for (const [key, value] of Object.entries({ GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' })) vi.stubEnv(key, value)
  git(mocks.root, 'init', '-q', '-b', 'main', source)
  commitFile(source, 'file', 'one\n')
  git(mocks.root, 'clone', '-q', source, destination)
  // No machine may fall back to a shared remote.
  git(destination, 'remote', 'remove', 'origin')
  mocks.exchangeGit.mockReset().mockImplementation((_: string, request: RemoteGitRequest) =>
    handleRemoteGit(context, JSON.parse(JSON.stringify(request))))
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(mocks.root, { recursive: true, force: true })
})

it('sends only missing history, in pieces, without moving the destination', async () => {
  const before = git(destination, 'rev-parse', 'HEAD')
  await share()
  expect(uploads()).toBe(0)
  const revision = commitFile(source, 'large', Buffer.from(Array.from({ length: 700_000 }, () => Math.floor(Math.random() * 256))))
  await share()
  expect(uploads()).toBeGreaterThan(1)
  expect(git(destination, 'rev-parse', `refs/agentkeeper/incoming/${revision}`)).toBe(revision)
  expect(git(destination, 'rev-parse', 'HEAD')).toBe(before)
  expect(git(destination, 'status', '--porcelain')).toBe('')
  expect(fs.readdirSync(path.join(mocks.root, 'runtime/peers/incoming'))).toEqual([])
  expect(fs.readdirSync(path.join(mocks.root, 'runtime/peers/outgoing'))).toEqual([])
})

it('sends nothing to an unrelated repository', async () => {
  fs.rmSync(destination, { recursive: true })
  git(mocks.root, 'init', '-q', '-b', 'main', destination)
  commitFile(destination, 'other', 'unrelated')
  await expect(share()).rejects.toThrow(/shares no history/)
  expect(uploads()).toBe(0)
})

it('rejects a damaged upload and a project outside the grant', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const revision = commitFile(source, 'new', 'data')
  mocks.exchangeGit.mockImplementation((_: string, request: RemoteGitRequest) =>
    handleRemoteGit(context, request.kind === 'upload' ? { ...request, sha256: '0'.repeat(64) } : request))
  await expect(share()).rejects.toThrow()
  expect(() => git(destination, 'cat-file', '-e', revision)).toThrow()
  const reply = await handleRemoteGit({ ...context, projects: [] }, { kind: 'offer', ...target(), commits: [revision] })
  expect(reply).not.toHaveProperty('have')
})

it('stops sending once the assignment is canceled', async () => {
  commitFile(source, 'new', 'data')
  await expect(shareRevision('link', target(), source, git(source, 'rev-parse', 'HEAD'), () => false)).rejects.toThrow()
  expect(mocks.exchangeGit).not.toHaveBeenCalled()
})

async function returned(name: string, content: string) {
  const base = git(source, 'rev-parse', 'HEAD')
  git(destination, 'checkout', '-q', '--detach', base)
  commitFile(destination, name, content)
  const bundle = path.join(mocks.root, 'result.bundle')
  const code = await bundleCommits(destination, base, bundle)
  const id = randomUUID()
  const ref = `refs/agentkeeper/assignments/${id}`
  expect(await importBundle(source, bundle, code, ref)).toBe(1)
  return { id, ref }
}

it('merges parallel results in a new worktree and leaves a conflict there to resolve', async () => {
  const results = [await returned('added', 'fine\n'), await returned('file', 'left\n'), await returned('file', 'right\n'), await returned('last', 'x\n')]
  const refs = new Map<string, string>(results.map(({ id, ref }) => [id, ref]))
  mocks.getAssignment.mockReturnValue({ parentSessionId: 'parent' })
  mocks.returnedCode.mockImplementation((id: string) => ({ state: 'ready', ref: refs.get(id) }))
  fs.writeFileSync(path.join(source, 'draft'), 'unsaved')
  const head = git(source, 'rev-parse', 'HEAD')
  const parent = { localId: 'parent', projectPath: source }
  const outcome = await integrateAssignments(parent, results.map(({ id }) => id))
  expect(outcome).toMatchObject({
    base: head, merged: [results[0]!.id, results[1]!.id], conflict: { ...results[2], files: ['file'] }, remaining: [results[3]],
  })
  expect(git(outcome.worktreePath, 'diff', '--name-only', outcome.base, outcome.head).split('\n')).toEqual(['added', 'file'])
  expect(git(source, 'rev-parse', 'HEAD')).toBe(head)
  expect(git(source, 'status', '--porcelain')).toBe('?? draft')

  await expect(integrateAssignments({ ...parent, localId: 'other' }, [results[0]!.id])).rejects.toThrow(/no returned commits/)
})

it('refuses to bundle rewritten history and flags uncommitted files', async () => {
  const base = git(destination, 'rev-parse', 'HEAD')
  const bundle = path.join(mocks.root, 'result.bundle')
  fs.writeFileSync(path.join(destination, 'draft'), 'unsaved')
  expect(await bundleCommits(destination, base, bundle)).toMatchObject({ commits: 0, dirty: true, size: 0 })
  git(destination, 'checkout', '-q', '--orphan', 'rewritten')
  git(destination, 'commit', '-q', '-m', 'rewritten')
  await expect(bundleCommits(destination, base, bundle)).rejects.toThrow()
  expect(fs.existsSync(bundle)).toBe(false)
})
