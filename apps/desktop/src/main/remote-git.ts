import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { RemoteContext, RemoteGitReply, RemoteGitRequest } from '../shared/remote-assignment'
import { bundleCommits, historySample, importIncoming, knownCommits, readChunk, writeChunk } from './git-bundles'
import { exchangeGit } from './peers'
import { readWorkerCode, remoteProjectPath } from './remote-workers'
import { runtimePaths } from './runtime/environment'
import { t } from './translate'

const IMPORT_TIMEOUT_MS = 5 * 60_000

function transferFile(folder: 'incoming' | 'outgoing', name: string): string {
  return path.join(runtimePaths().userData, 'runtime', 'peers', folder, `${name}.bundle`)
}

/** Gives a linked clone the commits it needs to check out `revision`. Runs
 *  before dispatch, so any failure leaves the assignment safe to retry. */
export async function shareRevision(
  linkId: string, target: { id: string; projectId: string }, cwd: string, revision: string, wanted: () => boolean,
): Promise<void> {
  const exchange = async (request: RemoteGitRequest) => {
    if (!wanted()) throw new Error(t('errors.orchestrator.assignmentCanceledBeforeDispatch'))
    const reply = await exchangeGit(linkId, request)
    if (reply.error) throw new Error(reply.error)
    return reply
  }
  const commits = await historySample(cwd, revision)
  const have = new Set((await exchange({ kind: 'offer', ...target, commits })).have)
  if (have.has(revision)) return
  const shared = commits.find(commit => have.has(commit))
  // An unrelated project must not receive this one's history.
  if (!shared) throw new Error(t('errors.remoteWorker.unrelated'))

  const file = transferFile('outgoing', target.id)
  try {
    const { head, size, sha256 } = await bundleCommits(cwd, shared, file)
    if (head !== revision) throw new Error(t('errors.remoteWorker.moved'))
    const upload = { kind: 'upload' as const, ...target, revision, size, sha256 }
    let reply: RemoteGitReply = { id: target.id }
    for (let offset = 0; offset < size;) {
      const data = await readChunk(file, offset)
      if (!data.length) throw new Error(t('errors.remoteWorker.import'))
      reply = await exchange({ ...upload, offset, data: data.toString('base64') })
      offset += data.length
    }
    const deadline = Date.now() + IMPORT_TIMEOUT_MS
    while (!reply.done) {
      if (Date.now() > deadline) throw new Error(t('errors.remoteWorker.import'))
      await delay(500)
      reply = await exchange({ ...upload, offset: size, data: '' })
    }
  } finally {
    fs.rmSync(file, { force: true })
  }
}

interface Import { run: Promise<void>; result?: RemoteGitReply }
const imports = new Map<string, Import>()

export async function handleRemoteGit(context: RemoteContext, request: RemoteGitRequest): Promise<RemoteGitReply> {
  if (request.kind === 'download') return readWorkerCode(context, request)
  const { id, projectId } = request
  const repo = context.projects.some(project => project.id === projectId) ? remoteProjectPath(projectId) : undefined
  if (!repo) return { id, error: t('errors.remoteWorker.project') }
  try {
    if (request.kind === 'offer') return { id, have: await knownCommits(repo, request.commits) }

    const { revision, offset, size, sha256 } = request
    const key = `${context.linkId}-${id}`
    const file = transferFile('incoming', key)
    const data = Buffer.from(request.data, 'base64')
    if (offset + data.length > size) return { id, error: t('errors.remoteWorker.import') }
    if (data.length) {
      if (imports.has(key)) return { id, error: t('errors.remoteWorker.busy') }
      await writeChunk(file, offset, data)
    }
    if (offset + data.length < size) return { id }

    let entry = imports.get(key)
    if (!entry) {
      const started: Import = { run: Promise.resolve() }
      started.run = importIncoming(repo, file, revision, sha256).then(
        () => { started.result = { id, done: true } },
        error => {
          console.error('[remote-git] import failed', error)
          started.result = { id, error: t('errors.remoteWorker.import') }
        },
      ).finally(() => fs.rmSync(file, { force: true }))
      entry = started
      imports.set(key, entry)
    }
    // Indexing a large bundle can outlast one request, so the sender polls.
    await Promise.race([entry.run, delay(2_000)])
    if (!entry.result) return { id }
    imports.delete(key)
    return entry.result
  } catch (error) {
    console.error('[remote-git] request failed', error)
    return { id, error: t('errors.remoteWorker.import') }
  }
}
