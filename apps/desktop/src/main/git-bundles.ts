import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { MAX_BUNDLE_BYTES, type RemoteCode } from '../shared/remote-assignment'
import { gitWithLockRetry, inRepositoryQueue } from './git-repository-queue'

const exec = promisify(execFile)
const CHUNK_BYTES = 512 * 1024
const incoming = (revision: string) => `refs/agentkeeper/incoming/${revision}`
export const assignmentRef = (id: string) => `refs/agentkeeper/assignments/${id}`

async function git(cwd: string, args: string[]): Promise<string> {
  return (await exec('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 5 * 60_000 })).stdout.trim()
}

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

async function bundleHead(cwd: string, file: string): Promise<string | undefined> {
  return /^([a-f0-9]{40}|[a-f0-9]{64}) HEAD$/.exec(await git(cwd, ['bundle', 'list-heads', file]))?.[1]
}

/** Bundles everything on HEAD that `base` lacks. HEAD must descend from it. */
export async function bundleCommits(cwd: string, base: string, file: string): Promise<RemoteCode> {
  const dirty = !!(await git(cwd, ['status', '--porcelain', '-uall']))
  if (await git(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']) === base) { // i18n-ignore: git revspec
    return { base, head: base, commits: 0, dirty, size: 0, sha256: '' }
  }
  await git(cwd, ['merge-base', '--is-ancestor', base, 'HEAD'])
  await fs.mkdir(path.dirname(file), { recursive: true })
  try {
    await git(cwd, ['bundle', 'create', '-q', file, 'HEAD', `^${base}`])
    // HEAD can move while the bundle is written, so report what it contains.
    const head = await bundleHead(cwd, file)
    const { size } = await fs.stat(file)
    if (!head || size > MAX_BUNDLE_BYTES) throw new Error('Bundle unavailable or too large') // i18n-ignore: internal
    return { base, head, commits: await countCommits(cwd, base, head), dirty, size, sha256: await digest(file) }
  } catch (error) {
    await fs.rm(file, { force: true })
    throw error
  }
}

async function countCommits(cwd: string, base: string, head: string): Promise<number> {
  return Number(await git(cwd, ['rev-list', '--count', `${base}..${head}`]))
}

/** Imports a bundle from another machine under a private ref. Never touches a
 *  branch, index or working directory. Returns the number of new commits. */
export async function importBundle(
  repo: string, file: string, expected: { base?: string; head: string; sha256: string }, ref: string,
): Promise<number> {
  if (await digest(file) !== expected.sha256 || await bundleHead(repo, file) !== expected.head) {
    throw new Error('Bundle does not match its description') // i18n-ignore: internal
  }
  await git(repo, ['bundle', 'verify', '-q', file])
  await inRepositoryQueue(repo, () => gitWithLockRetry(repo, [
    // The sender chose these objects, so check them like an untrusted remote's.
    '-c', 'fetch.fsckObjects=true', 'fetch', '-q', '--no-tags', '--no-write-fetch-head', '--no-auto-maintenance',
    '--no-recurse-submodules', file, `+HEAD:${ref}`,
  ]))
  if (!expected.base) return 0
  await git(repo, ['merge-base', '--is-ancestor', expected.base, expected.head])
  return countCommits(repo, expected.base, expected.head)
}

export async function importIncoming(repo: string, file: string, head: string, sha256: string): Promise<void> {
  await importBundle(repo, file, { head, sha256 }, incoming(head))
}

/** The ref only keeps transferred commits alive until a worktree branch does. */
export async function releaseIncoming(repo: string, revision: string): Promise<void> {
  await inRepositoryQueue(repo, () => gitWithLockRetry(repo, ['update-ref', '-d', incoming(revision)])).catch(() => {})
}

/** The subset of `commits` this repository already has. */
export async function knownCommits(repo: string, commits: string[]): Promise<string[]> {
  const run = exec('git', ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { cwd: repo, maxBuffer: 16 * 1024 * 1024 })
  run.child.stdin!.on('error', () => {})
  run.child.stdin!.end(commits.join('\n') + '\n')
  return (await run).stdout.split('\n').filter(line => line.endsWith(' commit')).map(line => line.split(' ')[0]!)
}

/** Commits to look for in another clone: every recent one, then ever sparser
 *  steps back to the root, so an old clone still finds a shared ancestor. */
export async function historySample(cwd: string, revision: string): Promise<string[]> {
  const all = (await git(cwd, ['rev-list', '--first-parent', revision])).split('\n')
  const sample = all.slice(0, 1000)
  for (let i = 1000, step = 2; i < all.length; i += step, step *= 2) sample.push(all[i]!)
  if (all.length > 1000) sample.push(all.at(-1)!)
  return sample
}

export async function readChunk(file: string, offset: number): Promise<Buffer> {
  const handle = await fs.open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(CHUNK_BYTES), 0, CHUNK_BYTES, offset)
    return buffer.subarray(0, bytesRead)
  } finally { await handle.close() }
}

export async function fileSize(file: string): Promise<number> {
  return (await fs.stat(file).catch(() => undefined))?.size ?? 0
}

/** Appends at `offset`, which must be the end of the file. Zero starts over. */
export async function writeChunk(file: string, offset: number, data: Buffer): Promise<void> {
  if (offset && await fileSize(file) !== offset) throw new Error('Chunk out of order') // i18n-ignore: internal
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, data, { mode: 0o600, flag: offset ? 'a' : 'w' })
}
