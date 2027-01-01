import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { bundleCommits, historySample, importBundle, knownCommits } from './git-bundles'
import { repositoryId } from './worker-placement'
import { detectProjectRemotes, recentProjectsStore } from './store'
import { createWorktree, getWorktreeRecord } from './worktrees'
import type { TransferredFile, WorkspaceTransfer, WorkspaceHistory } from '../shared/ipc-contract'

const exec = promisify(execFile)
const hash = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
const history = z.object({ repository: hash, commits: z.array(hash).min(1).max(2048) })
const MAX_NEW_FILES = 1000
// Leave headroom below the device transport's 24 MiB message limit.
const limit = 12 * 1024 * 1024
const encoded = z.string().max(limit * 4 / 3).base64()
const packet = z.object({
  repository: hash, head: hash, base: hash, staged: encoded, patch: encoded,
  bundle: z.object({ data: encoded, sha256: hash }).optional(),
  newFiles: z.array(z.object({ patch: encoded.optional() })).max(MAX_NEW_FILES),
})
const unavailable = () => new Error('Workspace transfer requires matching registered Git repositories with shared history.') // i18n-ignore: Git diagnosis
const large = () => new Error('Workspace transfer exceeds 12 MiB. Push commits or continue with messages only.') // i18n-ignore: Git diagnosis

async function identify(cwd: string) {
  const projects = recentProjectsStore.list()
  const root = projects.some(item => item.path === cwd) ? cwd : getWorktreeRecord(cwd)?.projectPath
  const project = projects.find(item => item.path === root)
  const remotes = project && await detectProjectRemotes(cwd)
  const key = remotes && repositoryId({ remotes })
  if (!project || !key || key !== repositoryId(project)) throw unavailable()
  return key
}

async function scratch<T>(run: (dir: string) => Promise<T>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ak-transfer-'))
  try { return await run(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

export async function workspaceHistory(cwd: string): Promise<WorkspaceHistory> {
  const repository = await identify(cwd)
  return { repository, commits: await historySample(cwd, 'HEAD') }
}

export async function workspaceBase(cwd: string, input: WorkspaceHistory): Promise<string> {
  const { repository, commits } = history.parse(input)
  if (repository !== await identify(cwd)) throw unavailable()
  const [base] = await knownCommits(cwd, commits)
  if (!base) throw unavailable()
  return base
}

/** Files Git neither tracks nor ignores, each as a patch that creates it. They fill what is left of the limit; the rest are only named. */
async function newFiles(cwd: string, room: number): Promise<TransferredFile[]> {
  const root = (await exec('git', ['rev-parse', '--show-toplevel'], { cwd })).stdout.trimEnd()
  const options = { cwd: root, maxBuffer: limit, timeout: 30000 }
  // A name ending in a slash is another repository inside this one.
  const names = (await exec('git', ['ls-files', '--others', '--exclude-standard', '-z'], options)).stdout.split('\0').filter(name => name && !name.endsWith('/'))
  const files: TransferredFile[] = []
  for (const name of names) {
    const info = await fs.lstat(path.join(root, name)).catch(() => null)
    if (!info) continue
    const file: TransferredFile = { path: name, size: info.size }
    files.push(file)
    if (info.size > room || files.length > MAX_NEW_FILES) continue
    // Nothing compared these files yet, so line endings must arrive exactly as they are.
    const patch = await exec('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/',
      '--binary', '--full-index', '--', '/dev/null', name], { ...options, encoding: 'buffer' })
      .then(() => null, (error: { code?: unknown; stdout?: Buffer }) => {
        // `--no-index` exits with 1 when it found a difference, which a new file always is.
        if (error.code === 1 && error.stdout) return error.stdout
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return null
        throw error
      })
    if (!patch?.length || patch.length > room) continue
    room -= patch.length
    file.patch = patch.toString('base64')
  }
  return files
}

export async function exportWorkspace(cwd: string, base: string): Promise<WorkspaceTransfer> {
  hash.parse(base)
  const repository = await identify(cwd)
  return scratch(async dir => {
    const file = path.join(dir, 'commits.bundle')
    const info = await bundleCommits(cwd, base, file)
    if (info.size > limit) throw large()
    // Git config can recolor, reprefix or narrow a diff so that it no longer applies.
    const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=all',
      '--no-color', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/']
    const options = { cwd, maxBuffer: limit, timeout: 30000, encoding: 'buffer' as const }
    const changes = async (cached: boolean) => {
      const range = cached ? ['--cached', info.head] : []
      const diff = async (...flags: string[]) => (await exec('git', [...args, ...flags, ...range, '--'], options)).stdout
      const data = await diff('--binary', '--full-index')
      const names = await diff('--name-only', '-z')
      if (!(await diff('--binary', '--full-index')).equals(data)) {
        throw new Error('The checkout changed during transfer. Try again.') // i18n-ignore: Git diagnosis
      }
      return { data, files: names.toString().split('\0').filter(Boolean) }
    }
    const index = await changes(true)
    const working = await changes(false)
    if (working.data.length + index.data.length + info.size > limit) throw large()
    const patch = working.data.toString('base64')
    const staged = index.data.toString('base64')
    const bundle = info.size ? { data: (await fs.readFile(file)).toString('base64'), sha256: info.sha256 } : undefined
    const files = [...new Set([...index.files, ...working.files])]
    const added = await newFiles(cwd, limit - working.data.length - index.data.length - info.size)
    return { repository, head: info.head, base, bundle, staged, patch, commits: info.commits, files, newFiles: added }
  })
}

export async function restoreWorkspace(cwd: string, input: WorkspaceTransfer) {
  const { repository, head, base, bundle, staged, patch, newFiles } = packet.parse(input)
  const created = Buffer.concat(newFiles.map(file => Buffer.from(file.patch ?? '', 'base64')))
  if (repository !== await identify(cwd) || !(await knownCommits(cwd, [base])).length) throw unavailable()
  if (((bundle?.data.length ?? 0) + staged.length + patch.length) * 3 / 4 + created.length > limit + 4) throw large()
  return scratch(async dir => {
    const ref = 'refs/agentkeeper/transfers/' + randomUUID()
    try {
      if (bundle) {
        const file = path.join(dir, 'commits.bundle')
        await fs.writeFile(file, Buffer.from(bundle.data, 'base64'))
        await importBundle(cwd, file, { base, head, sha256: bundle.sha256 }, ref)
      } else if (head !== base) throw unavailable()
      const patches = []
      if (staged || patch || created.length) {
        // Apply the patches to a disposable index in order before touching
        // any checkout. Each diff is relative to the one before it.
        const options = { cwd, env: { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') } }
        await exec('git', ['read-tree', head], options)
        for (const [name, data] of [['staged', Buffer.from(staged, 'base64')], ['working', Buffer.from(patch, 'base64')], ['new', created]] as const) {
          if (!data.length) continue
          const file = path.join(dir, name)
          await fs.writeFile(file, data)
          await exec('git', ['apply', '--cached', '--whitespace=nowarn', file], options)
          patches.push({ file, index: name === 'staged' })
        }
      }
      const wt = await createWorktree(cwd, { baseRef: head, branchRequest: 'agentkeeper/continue-' + randomUUID().slice(0, 8), skipSetup: true })
      for (const { file, index } of patches) {
        await exec('git', ['apply', ...(index ? ['--index'] : []), '--whitespace=nowarn', file], { cwd: wt.path })
      }
      return wt
    } finally {
      if (bundle) await exec('git', ['update-ref', '-d', ref, head], { cwd }).catch(() => {})
    }
  })
}
