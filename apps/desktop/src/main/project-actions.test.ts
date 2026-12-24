import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const notices: unknown[] = []
vi.mock('electron', () => ({
  webContents: {
    getAllWebContents: () => [{
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => { if (channel === 'project-actions:notice') notices.push(payload) },
    }],
  },
}))

// node-pty needs Electron's ABI; a piped child stands in for the terminal.
vi.mock('./terminal', () => {
  const procs = new Map<string, ReturnType<typeof spawn>>()
  let n = 0
  return {
    spawnPty: (o: { file: string; args: string[]; cwd: string; env: Record<string, string>; onData?: (d: string) => void; onExit?: (code: number) => void }) => {
      const id = `pty-${++n}`
      const child = spawn(o.file, o.args, { cwd: o.cwd, env: o.env, detached: true })
      child.stdout?.on('data', (b: Buffer) => o.onData?.(b.toString()))
      child.on('close', (code) => o.onExit?.(code ?? 1))
      procs.set(id, child)
      return { id, pty: { kill: () => { try { process.kill(-child.pid!, 'SIGTERM') } catch { child.kill() } } } }
    },
    writeToPtyTab: () => {},
    killPty: (id: string) => procs.get(id)?.kill(),
  }
})

import { getRawSqlite, initDb } from './db/index'
import {
  appendTail,
  workspaceRevision,
  attachBrowserEvidence,
  cancelRun,
  copyFromMainCheckout,
  listRuns,
  liveRunsIn,
  OUTPUT_TAIL_MAX,
  portOffsetFor,
  releasePortOffset,
  runAction,
  runWorktreeCreatedHooks,
  runWorktreeRemovingHooks,
  shellInvocation,
  startAction,
  stopRunsIn,
  trustProject,
} from './project-actions'
import { TrustRequiredError } from './project-trust'
import { subscribe as subscribeRuntimeEvents } from './runtime/events'
import { forwardRuntimeEvent } from './runtime-event-forwarding'

subscribeRuntimeEvents((event) => forwardRuntimeEvent(event, 'local'))
import { invalidateProjectConfig } from './project-config'

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-actions-db-'))
let project: string
let worktree: string

function writeConfig(actions: Record<string, unknown>, local?: Record<string, unknown>): void {
  fs.mkdirSync(path.join(project, '.agentkeeper'), { recursive: true })
  fs.writeFileSync(path.join(project, '.agentkeeper/project.json'), JSON.stringify({ actions }))
  const localFile = path.join(project, '.agentkeeper/project.local.json')
  if (local) fs.writeFileSync(localFile, JSON.stringify({ actions: local }))
  else fs.rmSync(localFile, { force: true })
  invalidateProjectConfig(project)
}

async function trustCurrent(): Promise<void> {
  const { loadProjectConfig } = await import('./project-config')
  await trustProject(project, (await loadProjectConfig(project)).hash!)
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port
      server.close(() => resolve(port))
    })
  })
}

beforeAll(async () => {
  await initDb(dbDir, 'test')
})

afterAll(() => {
  getRawSqlite().close()
  fs.rmSync(dbDir, { recursive: true, force: true })
})

beforeEach(() => {
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-project-')))
  worktree = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-worktree-')))
  notices.length = 0
})

describe('helpers', () => {
  it('keeps only the last 64 KB of output', () => {
    const tail = appendTail('a'.repeat(OUTPUT_TAIL_MAX), 'xyz')
    expect(tail).toHaveLength(OUTPUT_TAIL_MAX)
    expect(tail.endsWith('xyz')).toBe(true)
  })

  it('runs through cmd.exe on Windows and a login shell elsewhere', () => {
    expect(shellInvocation('pnpm i', 'win32').args).toEqual(['/d', '/s', '/c', 'pnpm i'])
    expect(shellInvocation('pnpm i', 'linux').args).toEqual(['-lc', 'pnpm i'])
  })

  it('gives the main checkout offset 0 and each worktree a stable, distinct offset', () => {
    expect(portOffsetFor(project, project)).toBe(0)
    const a = portOffsetFor(project, '/wt/a')
    const b = portOffsetFor(project, '/wt/b')
    expect(a).toBeGreaterThan(0)
    expect(b).not.toBe(a)
    expect(portOffsetFor(project, '/wt/a')).toBe(a)
    releasePortOffset('/wt/a')
    expect(portOffsetFor(project, '/wt/c')).toBe(a)
    releasePortOffset('/wt/b')
    releasePortOffset('/wt/c')
  })
})

describe('tasks', () => {
  it('refuses to run an untrusted config', async () => {
    writeConfig({ check: { run: 'echo hi' } })
    await expect(runAction({ projectPath: project, worktreePath: worktree, actionId: 'check', trigger: 'agent' }))
      .rejects.toBeInstanceOf(TrustRequiredError)
  })

  it('stops running once the config changes after trust', async () => {
    writeConfig({ check: { run: 'echo hi' } })
    await trustCurrent()
    writeConfig({ check: { run: 'echo changed' } })
    await expect(runAction({ projectPath: project, worktreePath: worktree, actionId: 'check', trigger: 'user' }))
      .rejects.toBeInstanceOf(TrustRequiredError)
  })

  it('records exit code, output, env, and history', async () => {
    writeConfig({ check: { run: 'echo "offset=$AGENTKEEPER_PORT_OFFSET action=$AGENTKEEPER_ACTION x=$X"; exit 3', env: { X: 'y' } } })
    await trustCurrent()
    const run = await runAction({ projectPath: project, worktreePath: worktree, actionId: 'check', trigger: 'agent', agentLocalId: null })
    expect(run).toMatchObject({ status: 'failed', exitCode: 3, trigger: 'agent' })
    expect(run.outputTail).toMatch(/offset=\d+ action=check x=y/)
    expect((await listRuns({ worktreePath: worktree }))[0]).toMatchObject({ id: run.id, status: 'failed', exitCode: 3 })
  })

  it('runs in a subdirectory and rejects one that escapes through a symlink', async () => {
    fs.mkdirSync(path.join(worktree, 'pkg'))
    fs.symlinkSync(os.tmpdir(), path.join(worktree, 'out'))
    writeConfig({ here: { run: 'pwd' }, away: { run: 'pwd', cwd: 'out' }, sub: { run: 'pwd', cwd: 'pkg' } })
    await trustCurrent()
    const sub = await runAction({ projectPath: project, worktreePath: worktree, actionId: 'sub', trigger: 'user' })
    expect(sub.outputTail.trim().endsWith(path.join(worktree, 'pkg'))).toBe(true)
    const rejected = await runAction({ projectPath: project, worktreePath: worktree, actionId: 'away', trigger: 'user' })
    expect(rejected.status).toBe('failed')
    expect(rejected.outputTail).toMatch(/outside the worktree/)
  })

  it('times out and cancels', async () => {
    writeConfig({ slow: { run: 'sleep 30', timeoutSec: 0.5 }, slower: { run: 'sleep 30' } })
    await trustCurrent()
    expect((await runAction({ projectPath: project, worktreePath: worktree, actionId: 'slow', trigger: 'user' })).status).toBe('timed_out')
    const { run, settled } = await startAction({ projectPath: project, worktreePath: worktree, actionId: 'slower', trigger: 'user' })
    expect(cancelRun(run.id)).toBe(true)
    expect((await settled).status).toBe('cancelled')
  }, 20_000)

  it('includes actions started in a worktree subdirectory', async () => {
    const nested = path.join(worktree, 'nested')
    fs.mkdirSync(nested)
    writeConfig({ slow: { run: 'sleep 30' } })
    await trustCurrent()
    const { run, settled } = await startAction({ projectPath: project, worktreePath: nested, actionId: 'slow', trigger: 'user' })
    expect(liveRunsIn(worktree)).toContainEqual({ id: run.id, actionId: 'slow', kind: 'task' })
    await stopRunsIn(worktree)
    expect((await settled).status).toBe('cancelled')
    expect(liveRunsIn(worktree)).toEqual([])
  }, 20_000)
})

describe('servers', () => {
  it('injects PORT with the worktree offset, reports the URL once listening, and runs once per worktree', async () => {
    const base = await freePort()
    writeConfig({
      dev: { run: `node -e "require('net').createServer().listen(Number(process.env.PORT), '127.0.0.1'); setInterval(() => {}, 1000)"`, port: base - portOffsetFor(project, worktree), timeoutSec: 15 },
    })
    await trustCurrent()
    const first = await startAction({ projectPath: project, worktreePath: worktree, actionId: 'dev', trigger: 'user' })
    const ready = await first.settled
    expect(ready).toMatchObject({ status: 'ready', url: `http://localhost:${base}` })
    expect(ready.terminalId).toBeTruthy()
    const second = await startAction({ projectPath: project, worktreePath: worktree, actionId: 'dev', trigger: 'user' })
    expect(second.run.id).toBe(first.run.id)
    cancelRun(first.run.id)
    await vi.waitFor(async () => expect((await listRuns({ worktreePath: worktree }))[0]!.status).toBe('cancelled'), { timeout: 10_000 })
  }, 30_000)
})

describe('lifecycle hooks', () => {
  it('copies matches from the main checkout without overwriting', async () => {
    fs.writeFileSync(path.join(project, '.env'), 'A=main')
    fs.writeFileSync(path.join(project, '.env.local'), 'B=main')
    fs.mkdirSync(path.join(project, 'config'))
    fs.writeFileSync(path.join(project, 'config/dev.toml'), 'x')
    fs.writeFileSync(path.join(worktree, '.env'), 'A=worktree')
    const copied = await copyFromMainCheckout(project, worktree, ['.env*', 'config/*.toml'])
    expect(copied).toEqual(['.env.local', path.join('config', 'dev.toml')])
    expect(fs.readFileSync(path.join(worktree, '.env'), 'utf8')).toBe('A=worktree')
    expect(fs.readFileSync(path.join(worktree, '.env.local'), 'utf8')).toBe('B=main')
  })

  it('does not copy through symlinks out of either tree', async () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-outside-')))
    fs.writeFileSync(path.join(outside, 'secret.env'), 'x')
    fs.symlinkSync(outside, path.join(project, 'linked'))
    fs.mkdirSync(path.join(project, 'conf'))
    fs.writeFileSync(path.join(project, 'conf/app.env'), 'y')
    fs.symlinkSync(outside, path.join(worktree, 'conf'))
    const copied = await copyFromMainCheckout(project, worktree, ['linked/*.env', 'conf/*.env'])
    expect(copied).toEqual([])
    expect(fs.existsSync(path.join(outside, 'app.env'))).toBe(false)
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('skips worktree.created actions visibly when untrusted', async () => {
    fs.writeFileSync(path.join(project, '.env'), 'secret')
    writeConfig({ setup: { run: 'touch ran', on: ['worktree.created'], copy: ['.env'] } })
    const report = await runWorktreeCreatedHooks(project, worktree)
    expect(report.outcome).toBe('untrusted')
    expect(fs.existsSync(path.join(worktree, 'ran'))).toBe(false)
    expect(fs.existsSync(path.join(worktree, '.env'))).toBe(false)
    expect(notices).toContainEqual(expect.objectContaining({ kind: 'lifecycle-skipped', event: 'worktree.created' }))
  })

  it('copies then runs worktree.created actions once trusted, reporting failures without throwing', async () => {
    fs.writeFileSync(path.join(project, '.env'), 'secret')
    writeConfig({
      setup: { run: 'cat .env > seen', on: ['worktree.created'], copy: ['.env'] },
      broken: { run: 'exit 1', on: ['worktree.created'] },
    })
    await trustCurrent()
    const report = await runWorktreeCreatedHooks(project, worktree)
    expect(report.outcome).toBe('failed')
    expect(report.copied).toEqual(['.env'])
    expect(fs.readFileSync(path.join(worktree, 'seen'), 'utf8')).toBe('secret')
    expect(report.runs.map((r) => [r.actionId, r.status, r.trigger])).toEqual([
      ['setup', 'succeeded', 'lifecycle'],
      ['broken', 'failed', 'lifecycle'],
    ])
    expect(notices).toContainEqual(expect.objectContaining({ kind: 'lifecycle-failed', actionId: 'broken' }))
  })

  it('reports a failing worktree.removing action so removal can stop', async () => {
    writeConfig({ cleanup: { run: 'exit 2', on: ['worktree.removing'] } })
    await trustCurrent()
    const report = await runWorktreeRemovingHooks(project, worktree)
    expect(report.outcome).toBe('failed')
    expect(report.runs[0]).toMatchObject({ actionId: 'cleanup', exitCode: 2 })
  })
})


describe('verification receipts', () => {
  it('tracks committed, dirty, and untracked workspace revisions', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-C', worktree, ...args])
    git('init'); git('config', 'user.email', 'test@example.com'); git('config', 'user.name', 'Test')
    fs.writeFileSync(path.join(worktree, 'app.txt'), 'one')
    git('add', '.'); git('commit', '-m', 'initial')
    const clean = await workspaceRevision(worktree)
    expect(clean).toBeTruthy()
    writeConfig({ check: { run: 'true' } })
    await trustCurrent()
    const checked = await runAction({ projectPath: project, worktreePath: worktree, actionId: 'check', trigger: 'user' })
    expect((await listRuns({ worktreePath: worktree })).find(run => run.id === checked.id)?.historical).toBe(false)
    fs.writeFileSync(path.join(worktree, 'app.txt'), 'two')
    expect(await workspaceRevision(worktree)).not.toBe(clean)
    expect((await listRuns({ worktreePath: worktree })).find(run => run.id === checked.id)?.historical).toBe(true)
    fs.writeFileSync(path.join(worktree, 'app.txt'), 'one')
    expect(await workspaceRevision(worktree)).toBe(clean)
    fs.writeFileSync(path.join(worktree, 'new.txt'), 'untracked')
    expect(await workspaceRevision(worktree)).not.toBe(clean)
  })

  it('persists pre-spawn failures and permits retry after the workspace is repaired', async () => {
    writeConfig({ setup: { run: 'echo repaired', cwd: 'missing' } })
    await trustCurrent()
    const failed = await runAction({ projectPath: project, worktreePath: worktree, actionId: 'setup', trigger: 'user' })
    expect(failed.status).toBe('failed')
    expect((await listRuns({ worktreePath: worktree }))[0]!.outputTail).toBeTruthy()
    fs.mkdirSync(path.join(worktree, 'missing'))
    const retried = await runAction({ projectPath: project, worktreePath: worktree, actionId: 'setup', trigger: 'user' })
    expect(retried.status).toBe('succeeded')
    const evidence = { revision: null, url: 'http://localhost:3000', capturedAt: Date.now(), sessionLocalId: 'worker', tabId: 'tab', screenshot: 'png', consoleErrors: ['error'], networkErrors: [] }
    expect(() => attachBrowserEvidence(retried.id, project, evidence)).toThrow()
    attachBrowserEvidence(retried.id, worktree, evidence)
    expect((await listRuns({ worktreePath: worktree })).find(r => r.id === retried.id)?.evidence).toEqual([evidence])
  })
})
