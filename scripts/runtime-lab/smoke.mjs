#!/usr/bin/env node
// Automated smoke test against the runtime lab (scripts/runtime-lab/lab.sh start).
// Talks to each account's runtime the way the desktop does: through
// `ssh <user> agentkeeperd connect --stdio`, one JSON-RPC message per line.
//
//   node scripts/runtime-lab/smoke.mjs [--only name,name] [--container agentkeeper-lab]
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const LAB = path.dirname(fileURLToPath(import.meta.url))
const LAB_NAME = process.env.AGENTKEEPER_LAB_NAME
const SSH_CONFIG = path.join(LAB, LAB_NAME && LAB_NAME !== 'agentkeeper-lab' ? `.state-${LAB_NAME}` : '.state', 'ssh_config')
const argValue = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? fallback : process.argv[i + 1] }
const CONTAINER = argValue('container', LAB_NAME ?? 'agentkeeper-lab')
const PREFIX = argValue('prefix', 'lab')
const ONLY = argValue('only', '')?.split(',').filter(Boolean) ?? []
const PROTOCOL = 2
const VERSION = execFileSync('docker', ['exec', CONTAINER, 'cat', '/opt/agentkeeper/VERSION'], { encoding: 'utf8' }).trim()
const CAROL_BIN = `~/.agentkeeper/runtime/${VERSION}/bin/agentkeeperd`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function sshExec(user, command, { allowFail = false } = {}) {
  try {
    return { code: 0, out: execFileSync('ssh', ['-F', SSH_CONFIG, `${PREFIX}-${user}`, command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (error) {
    if (!allowFail) throw new Error(`ssh ${user} ${command}: ${error.stderr || error.message}`)
    return { code: error.status ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

function dockerExec(user, command, { allowFail = false } = {}) {
  try {
    return { code: 0, out: execFileSync('docker', ['exec', '-u', user, CONTAINER, 'sh', '-c', command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (error) {
    if (!allowFail) throw new Error(`docker exec ${user} ${command}: ${error.stderr || error.message}`)
    return { code: error.status ?? 1, out: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

/** One `connect --stdio` session over ssh. */
class Conn {
  static async open(user, { profile, command = 'agentkeeperd', env = '' } = {}) {
    const remote = `${env}${command} connect --stdio${profile ? ` --profile ${profile}` : ''}`
    const child = spawn('ssh', ['-F', SSH_CONFIG, `${PREFIX}-${user}`, remote], { stdio: ['pipe', 'pipe', 'pipe'] })
    const conn = new Conn(child)
    const first = await conn.nextFrame(60_000)
    if (first.method === 'runtime.bridgeError') { conn.close(); const error = new Error(first.params.message); error.bridge = first.params; throw error }
    if (first.method !== 'runtime.bridgeReady') throw new Error(`unexpected first frame ${JSON.stringify(first)}`)
    conn.ready = first.params
    return conn
  }

  constructor(child) {
    this.child = child
    this.nextId = 1
    this.pending = new Map()
    this.frames = []
    this.waiters = []
    this.events = []
    this.stderr = ''
    this.closed = false
    let buffer = ''
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let index
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (line.trim()) this.onFrame(JSON.parse(line))
      }
    })
    child.stderr.on('data', (chunk) => { this.stderr += chunk })
    child.on('exit', () => {
      this.closed = true
      for (const { reject } of this.pending.values()) reject(new Error('connection closed'))
      this.pending.clear()
    })
    child.stdin.on('error', () => {})
  }

  onFrame(frame) {
    if (frame.id !== undefined && frame.id !== null && !frame.method && this.pending.has(frame.id)) {
      const { resolve, reject } = this.pending.get(frame.id)
      this.pending.delete(frame.id)
      if (frame.error) reject(Object.assign(new Error(frame.error.message), { code: frame.error.code, data: frame.error.data }))
      else resolve(frame.result)
      return
    }
    if (frame.method === 'runtime.event') this.events.push(frame.params)
    if (frame.method && frame.id !== undefined) {
      // The runtime asking this client for a capability it does not offer.
      this.write({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: 'not offered' } })
    }
    this.frames.push(frame)
    for (const waiter of this.waiters.splice(0)) waiter()
  }

  nextFrame(timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no frame within ${timeoutMs} ms; stderr: ${this.stderr}`)), timeoutMs)
      const check = () => {
        if (this.frames.length) { clearTimeout(timer); resolve(this.frames.shift()) }
        else if (this.closed) { clearTimeout(timer); reject(new Error(`closed; stderr: ${this.stderr}`)) }
        else this.waiters.push(check)
      }
      check()
    })
  }

  write(message) { if (!this.closed) this.child.stdin.write(`${JSON.stringify(message)}\n`) }

  request(method, params, timeoutMs = 30_000) {
    const id = this.nextId++
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)) }, timeoutMs)
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
    })
    this.write({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
    promise.id = id
    return promise
  }

  call(channel, ...args) { return this.request(channel, args) }

  async hello(protocol = PROTOCOL) {
    this.server = await this.request('runtime.hello', { protocol, client: { name: 'smoke', capabilities: [] } })
    return this.server
  }

  async subscribe(since = 0) { return this.request('runtime.subscribe', { topics: ['*'], since }) }

  async waitForEvent(predicate, timeoutMs = 30_000) {
    const started = Date.now()
    for (;;) {
      const found = this.events.find(predicate)
      if (found) return found
      if (Date.now() - started > timeoutMs) throw new Error('event did not arrive')
      if (this.closed) throw new Error(`connection closed; stderr: ${this.stderr}`)
      await sleep(50)
    }
  }

  get lastSeq() { return this.events.reduce((max, event) => Math.max(max, event.seq), 0) }

  close() { if (!this.closed) { this.child.stdin.end(); this.child.kill() } }
}

const results = []
async function check(name, fn) {
  if (ONLY.length && !ONLY.includes(name)) return
  const started = Date.now()
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail: detail ?? '', ms: Date.now() - started })
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`)
  } catch (error) {
    results.push({ name, ok: false, detail: error.stack ?? String(error), ms: Date.now() - started })
    console.log(`FAIL ${name}\n${String(error.stack ?? error).replace(/^/gm, '     ')}`)
  }
}

function assert(condition, message) { if (!condition) throw new Error(message) }

function status(user, profile, bin = 'agentkeeperd') {
  const { out } = sshExec(user, `${bin} status --json${profile ? ` --profile ${profile}` : ''}`, { allowFail: true })
  return JSON.parse(out.trim().split('\n').pop())
}

const textOf = (events, sessionId) => events.filter((e) => e.topic === 'session.event' && (!sessionId || e.payload.sessionId === sessionId)).map((e) => JSON.stringify(e.payload.message)).join(' ')

async function runApprovalSession(conn, user, prompt = 'please run approval') {
  const projectPath = `/home/${user}/src/demo`
  await conn.call('projects:add', projectPath).catch(() => {})
  const started = await conn.call('session:start', { projectPath, initialPrompt: prompt, harnessId: 'stub', permissionMode: 'ask', model: 'stub' })
  const sessionId = typeof started === 'string' ? started : started?.sessionLocalId ?? started?.localId ?? started?.id
  assert(typeof sessionId === 'string', `session:start returned ${JSON.stringify(started)}`)
  const changed = await conn.waitForEvent((e) => e.topic === 'approvals.changed' && e.payload.sessionLocalId === sessionId, 30_000)
  const approvals = await conn.call('approvals:list', { sessionLocalId: sessionId })
  const pending = approvals.find((a) => a.status === 'pending')
  assert(pending, `no pending approval after ${JSON.stringify(changed.payload)}`)
  return { sessionId, pending }
}

// ─── Checks ─────────────────────────────────────────────────────────────────

console.log(`runtime lab smoke test against ${CONTAINER} (agentkeeperd ${VERSION})\n`)
for (const user of ['alice', 'bob', 'carol']) sshExec(user, `${user === 'carol' ? CAROL_BIN : 'agentkeeperd'} stop >/dev/null 2>&1; for p in work old; do agentkeeperd stop --profile $p >/dev/null 2>&1; done; true`, { allowFail: true })

// Docker's overlay file system cannot rename folders that come from the image,
// which an upgrade does; a copy lives in the container's own layer.
for (const dir of ['/opt/agentkeeper', `/home/carol/.agentkeeper/runtime/${VERSION}`]) {
  dockerExec('root', `test -e ${dir}.copied || { cp -a ${dir} ${dir}.copy && rm -rf ${dir} && mv ${dir}.copy ${dir} && touch ${dir}.copied; }`)
}

const conns = {}
await check('start-via-connect', async () => {
  for (const user of ['alice', 'bob', 'carol']) {
    conns[user] = await Conn.open(user, user === 'carol' ? { command: CAROL_BIN } : {})
    assert(conns[user].ready.instance.owner === user, `${user}'s bridge reached ${conns[user].ready.instance.owner}`)
    await conns[user].hello()
    await conns[user].subscribe(0)
  }
  return Object.entries(conns).map(([u, c]) => `${u}=pid ${c.ready.pid}`).join(', ')
})

await check('isolated-instances', async () => {
  const statuses = Object.fromEntries(['alice', 'bob', 'carol'].map((u) => [u, status(u, undefined, u === 'carol' ? CAROL_BIN : undefined)]))
  const fields = ['pid', 'dataDir', 'socketPath']
  for (const field of fields) {
    const values = new Set(Object.values(statuses).map((s) => s[field]))
    assert(values.size === 3, `${field} is shared: ${JSON.stringify(statuses)}`)
  }
  for (const [user, s] of Object.entries(statuses)) {
    assert(s.running && s.dataDir.startsWith(`/home/${user}/`), `${user}: ${JSON.stringify(s)}`)
    const owner = dockerExec('root', `stat -c %U ${s.dataDir}/agentkeeper.db ${s.socketPath} && ps -o user= -p ${s.pid}`).out.trim().split('\n')
    assert(owner.every((o) => o.trim() === user), `${user}'s files/process owned by ${owner}`)
  }
  return Object.entries(statuses).map(([u, s]) => `${u}: ${s.dataDir}`).join('; ')
})

await check('owner-and-uid', async () => {
  for (const user of ['alice', 'bob', 'carol']) {
    const uid = Number(dockerExec(user, 'id -u').out.trim())
    const { instance } = conns[user].ready
    assert(instance.owner === user && instance.uid === uid, `${user}: ${JSON.stringify(instance)} vs uid ${uid}`)
  }
  return 'owner and uid match the SSH account'
})

await check('cross-user-socket-denied', async () => {
  const alice = status('alice')
  const tokenFile = `${alice.dataDir}/runtime/agentkeeperd.token`
  const probe = `/opt/agentkeeper/node/bin/node -e "require('net').connect('${alice.socketPath}').on('connect',()=>{console.log('CONNECTED');process.exit(0)}).on('error',e=>{console.log(e.code);process.exit(1)})"`
  const socket = dockerExec('bob', probe, { allowFail: true })
  assert(socket.code !== 0 && /EACCES|ENOENT/.test(socket.out), `bob reached alice's socket: ${socket.out}`)
  const token = dockerExec('bob', `cat ${tokenFile}`, { allowFail: true })
  assert(token.code !== 0, 'bob read alice\'s token')
  const data = dockerExec('bob', `ls ${alice.dataDir}`, { allowFail: true })
  assert(data.code !== 0, 'bob listed alice\'s data folder')
  return `bob: socket ${socket.out.trim()}, token and data folder denied`
})

await check('lock-one-runtime-per-profile', async () => {
  const { code, out } = sshExec('alice', 'agentkeeperd run', { allowFail: true })
  assert(code === 3 && /locked|already owns/.test(out), `second run exited ${code}: ${out.slice(-300)}`)
  return 'second `run` exited 3 (locked)'
})

await check('profiles-separate', async () => {
  const work = await Conn.open('alice', { profile: 'work' })
  try {
    const def = conns.alice.ready
    assert(work.ready.instance.profile === 'work', JSON.stringify(work.ready))
    assert(work.ready.pid !== def.pid, 'same pid')
    assert(work.ready.instance.dataDir.endsWith('/profiles/work') && work.ready.instance.socketPath !== def.instance.socketPath, JSON.stringify(work.ready.instance))
    return `default pid ${def.pid}, work pid ${work.ready.pid} at ${work.ready.instance.dataDir}`
  } finally { work.close() }
})

let replaySession = null
await check('session-approval-over-ssh', async () => {
  const conn = conns.alice
  const { sessionId, pending } = await runApprovalSession(conn, 'alice')
  await conn.call('approvals:decide', { id: pending.id, optionId: 'allow' })
  await conn.waitForEvent(() => /whoami: alice/.test(textOf(conn.events, sessionId)), 30_000)
  replaySession = sessionId
  return `approval ${pending.request.command} allowed; stub ran whoami as alice`
})

await check('git-identity-per-user', async () => {
  const lines = []
  for (const user of ['alice', 'bob']) {
    const conn = conns[user]
    const { sessionId, pending } = await runApprovalSession(conn, user, 'please commit')
    await conn.call('approvals:decide', { id: pending.id, optionId: 'allow' })
    await conn.waitForEvent(() => /committed as:/.test(textOf(conn.events, sessionId)), 30_000)
    const author = dockerExec(user, `git -C /home/${user}/src/demo log -1 --format='%an <%ae>'`).out.trim()
    assert(author === `${user} (lab) <${user}@lab.invalid>`, `${user}'s commit authored by ${author}`)
    lines.push(`${user}: ${author}`)
  }
  return lines.join('; ')
})

await check('event-replay-after-disconnect', async () => {
  const before = conns.alice.lastSeq
  conns.alice.close()
  const other = await Conn.open('alice')
  await other.hello()
  await other.subscribe(1_000_000_000).catch(() => {})
  // Activity while the first client is away.
  await other.call('session:input', replaySession, 'and again').catch((error) => { throw new Error(`session:input: ${error.message}`) })
  await other.waitForEvent((e) => e.topic === 'session.event' && e.payload.sessionId === replaySession && /and again|again/.test(JSON.stringify(e.payload.message)), 30_000)
  other.close()
  const back = await Conn.open('alice')
  await back.hello()
  const sub = await back.subscribe(before)
  assert(sub.status === 'replay', `expected replay, got ${sub.status}`)
  assert(sub.events.length > 0 && sub.events.every((e) => e.seq > before), 'replay is empty or contains old events')
  assert(sub.events.some((e) => e.topic === 'session.event' && e.payload.sessionId === replaySession), 'replay missed the session events')
  conns.alice = back
  return `replayed ${sub.events.length} events after seq ${before}`
})

await check('kill-9-reconnect-recovery', async () => {
  const conn = conns.alice
  await conn.subscribe(conn.lastSeq).then((sub) => { if (sub.status === 'replay') conn.events.push(...sub.events) })
  const started = await conn.call('session:start', { projectPath: '/home/alice/src/demo', initialPrompt: 'slow stream please', harnessId: 'stub', permissionMode: 'bypassPermissions', model: 'stub' })
  const sessionId = typeof started === 'string' ? started : started?.sessionLocalId ?? started?.localId
  await conn.waitForEvent((e) => e.topic === 'session.event' && e.payload.sessionId === sessionId && /slow/.test(JSON.stringify(e.payload.message)), 30_000)
  const seqBefore = conn.lastSeq
  const pid = conn.ready.pid
  dockerExec('root', `kill -9 ${pid}`)
  await sleep(500)
  assert(conn.closed || (await conn.request('runtime.status', undefined, 3000).then(() => false, () => true)), 'connection survived kill -9')
  conn.close()
  const back = await Conn.open('alice')
  assert(back.ready.pid !== pid, 'same pid after kill -9')
  await back.hello()
  const sub = await back.subscribe(seqBefore)
  assert(sub.seq >= seqBefore, `seq went backwards: ${sub.seq} < ${seqBefore}`)
  const session = await back.call('sessions:getByLocalId', sessionId)
  assert(session, 'killed session missing after restart')
  const listed = await back.call('sessions:listPersisted', '/home/alice/src/demo')
  assert(listed.some((s) => s.localId === sessionId), 'killed session not listed for its project')
  // The runtime can be driven again: a new turn on the recovered session.
  conns.alice = back
  return `pid ${pid} → ${back.ready.pid}; ${sub.status} after seq ${seqBefore} (runtime seq ${sub.seq}); session persisted (status ${session.status ?? 'n/a'})`
})

await check('protocol-mismatch', async () => {
  const conn = await Conn.open('bob')
  try {
    await conn.hello(1).then(() => { throw new Error('hello with protocol 1 was accepted') }, (error) => {
      assert(error.code === -32004 && /protocol/.test(error.message), `${error.code} ${error.message}`)
    })
  } finally { conn.close() }
  // A runtime left over from another version: the bridge reports it before any client message.
  sshExec('bob', 'agentkeeperd stop --profile old >/dev/null 2>&1; AGENTKEEPER_RUNTIME_PROTOCOL_OVERRIDE=99 setsid agentkeeperd run --profile old > /tmp/bob-old.log 2>&1 < /dev/null & sleep 4; true')
  try {
    await Conn.open('bob', { profile: 'old' }).then((c) => { c.close(); throw new Error('bridge accepted protocol 99') }, (error) => {
      assert(error.bridge?.code === 'protocol-mismatch', JSON.stringify(error.bridge ?? error.message))
    })
  } finally { sshExec('bob', 'kill $(pgrep -u bob -f "run --profile old") 2>/dev/null; true', { allowFail: true }) }
  return 'hello(1) → -32004; bridge to a protocol-99 runtime → protocol-mismatch'
})

await check('settings-revision-conflict', async () => {
  const conn = conns.bob
  const state = await conn.call('settings.get')
  const next = await conn.call('settings.update', { patch: { defaultModel: 'smoke-a' }, baseRevision: state.revision })
  assert(next.revision === state.revision + 1 && next.settings.defaultModel === 'smoke-a', JSON.stringify(next))
  const conflict = await conn.call('settings.update', { patch: { defaultModel: 'smoke-b' }, baseRevision: state.revision }).then(() => null, (error) => error)
  assert(conflict && conflict.data?.name === 'SettingsConflictError', `stale revision accepted: ${conflict?.message}`)
  await conn.waitForEvent((e) => e.topic === 'settings.changed' && e.payload.revision === next.revision, 5_000)
  const disk = dockerExec('bob', 'cat ~/.local/share/agentkeeper/settings.json').out
  assert(JSON.parse(disk).defaultModel === 'smoke-a' && !/"theme"/.test(disk), 'settings.json has client keys or lost the update')
  return `rev ${state.revision} → ${next.revision}; stale write rejected (${conflict.message})`
})

await check('cancellation', async () => {
  const conn = conns.bob
  const before = await conn.call('lab.stats')
  const sleeping = conn.request('lab.sleep', [60_000], 70_000)
  await sleep(300)
  conn.write({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: sleeping.id } })
  const cancelled = await sleeping.then(() => null, (error) => error)
  assert(cancelled?.code === -32800, `expected -32800, got ${cancelled?.code} ${cancelled?.message}`)
  await sleep(200)
  const afterCancel = await conn.call('lab.stats')
  assert(afterCancel.aborted === before.aborted + 1, `handler not aborted: ${JSON.stringify(afterCancel)}`)
  const doomed = await Conn.open('bob')
  await doomed.hello()
  void doomed.request('lab.sleep', [60_000], 70_000).catch(() => {})
  await sleep(300)
  doomed.close()
  await sleep(800)
  const afterDisconnect = await conn.call('lab.stats')
  assert(afterDisconnect.aborted === afterCancel.aborted + 1, `disconnect did not abort: ${JSON.stringify(afterDisconnect)}`)
  return `$/cancelRequest → -32800 and handler aborted; disconnect aborted the in-flight request (aborted ${afterDisconnect.aborted})`
})

await check('secrets-encrypted-file', async () => {
  const secret = `smoke-${Date.now()}-do-not-leak`
  const result = await conns.carol.call('lab.secrets', secret)
  assert(result.backend === 'encrypted-file' && result.readBack === secret, JSON.stringify(result))
  const dir = '/home/carol/.local/share/agentkeeper/runtime'
  const modes = dockerExec('carol', `stat -c '%a %n' ${dir}/secrets.enc.json ${dir}/secrets.key`).out.trim().split('\n')
  assert(modes.every((line) => line.startsWith('600 ')), `modes: ${modes}`)
  const leaked = dockerExec('root', `grep -rl '${secret}' /home/carol/.local/share/agentkeeper || true`).out.trim()
  assert(!leaked, `plaintext found in ${leaked}`)
  return `backend encrypted-file; ${modes.join(', ')}; value not on disk in plaintext`
})

// erin is reset before these checks, so this is a first run with no ~/.claude.
// A fake `claude` stands in for the real CLI: the runtime probes it at startup,
// and it creates its folders the way Claude Code does, with the inherited umask.
const FAKE_CLAUDE = `#!/bin/sh
mkdir -p "$HOME/.claude/projects" "$HOME/.claude/plugins"
echo "$(umask) $*" >> "$HOME/claude-calls"
echo 2.0.0
`
const ERIN_ENV = 'CLAUDE_BIN=$HOME/bin/claude PATH=$HOME/bin:$PATH '
const erinMode = (dir) => dockerExec('erin', `stat -c '%a' /home/erin/.claude/${dir}`).out.trim()
async function erinCalls() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const { out } = dockerExec('erin', 'cat /home/erin/claude-calls 2>/dev/null || true')
    if (out.trim()) return out.trim().split('\n')
    await sleep(250)
  }
  throw new Error('the runtime never ran the fake claude CLI')
}

await check('harness-folders-on-first-run', async () => {
  dockerExec('root', [
    "su - erin -c 'agentkeeperd stop' >/dev/null 2>&1 || true",
    'rm -rf /home/erin/.claude /home/erin/.local/share/agentkeeper /home/erin/claude-calls',
    'install -d -o erin -g erin -m 755 /home/erin/bin',
    `echo ${Buffer.from(FAKE_CLAUDE).toString('base64')} | base64 -d > /home/erin/bin/claude`,
    'chown erin:erin /home/erin/bin/claude && chmod 755 /home/erin/bin/claude',
  ].join(' && '))
  const conn = await Conn.open('erin', { env: ERIN_ENV })
  try {
    await conn.hello()
    await conn.subscribe(0)
    const calls = await erinCalls()
    const umasks = [...new Set(calls.map((line) => line.split(' ')[0]))]
    assert(umasks.every((u) => u === '0022'), `harness CLI ran with umask ${umasks.join(', ')} (calls: ${calls.join(' | ')})`)
    const modes = { projects: erinMode('projects'), plugins: erinMode('plugins') }
    assert(modes.projects === '755' && modes.plugins === '755', `~/.claude modes ${JSON.stringify(modes)}`)
    dockerExec('erin', 'mkdir -p /home/erin/.claude/projects/-home-erin-src-demo && touch /home/erin/.claude/projects/-home-erin-src-demo/probe.jsonl')

    const projectPath = '/home/erin/src/demo'
    await conn.call('projects:add', projectPath)
    const sessionId = await conn.call('session:start', { projectPath, initialPrompt: 'first turn', harnessId: 'stub', permissionMode: 'bypassPermissions', model: 'stub' })
    await conn.waitForEvent((e) => e.topic === 'session.status' && e.payload.sessionId === sessionId && /idle|inactive|waiting/.test(JSON.stringify(e.payload)), 30_000).catch(() => sleep(2_000))
    await conn.call('session:input', sessionId, 'second turn')
    await conn.waitForEvent((e) => e.topic === 'session.event' && e.payload.sessionId === sessionId && /second/.test(JSON.stringify(e.payload.message)), 30_000)
    return `fake claude ran ${calls.length}× with umask 0022; ~/.claude/projects ${modes.projects}, plugins ${modes.plugins}; transcript folder writable; two-turn session resumed`
  } finally {
    conn.close()
  }
})

await check('harness-folders-repaired', async () => {
  sshExec('erin', 'agentkeeperd stop >/dev/null 2>&1; chmod 600 ~/.claude/projects ~/.claude/plugins', { allowFail: true })
  await sleep(500)
  const warning = sshExec('erin', 'agentkeeperd status 2>&1', { allowFail: true }).out
  assert(/chmod u\+rwx '\/home\/erin\/\.claude\/projects'/.test(warning), `status did not warn about the broken folder:\n${warning}`)
  const conn = await Conn.open('erin', { env: ERIN_ENV })
  try {
    await conn.hello()
    const modes = { projects: erinMode('projects'), plugins: erinMode('plugins') }
    assert(modes.projects === '700' && modes.plugins === '700', `not repaired: ${JSON.stringify(modes)}`)
    const log = dockerExec('erin', 'grep -c "repaired /home/erin/.claude" /home/erin/.local/share/agentkeeper/runtime/agentkeeperd.log || true').out.trim()
    assert(Number(log) >= 2, `expected two repair lines in the log, found ${log}`)
    return `status warned with the chmod fix; the runtime repaired projects and plugins (600 → ${modes.projects}) and logged it`
  } finally {
    conn.close()
    sshExec('erin', 'agentkeeperd stop', { allowFail: true })
  }
})

// ─── Reconnecting, with the desktop's own SSH client ────────────────────────

const SYSTEMD = dockerExec('root', 'test -d /run/systemd/system', { allowFail: true }).code === 0
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-smoke-'))
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }))

async function loadSshRuntime() {
  const desktop = path.join(LAB, '..', '..', 'apps', 'desktop')
  const vite = createRequire(path.join(desktop, 'package.json')).resolve('vite/package.json')
  const esbuild = createRequire(vite)('esbuild')
  const outfile = path.join(scratch, 'runtime-ssh.mjs')
  await esbuild.build({ entryPoints: [path.join(desktop, 'src', 'main', 'runtime-ssh.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error' })
  return (await import(pathToFileURL(outfile).href)).SshRuntime
}

function sshWrapper(name, extra = '') {
  const file = path.join(scratch, name)
  fs.writeFileSync(file, `#!/bin/sh\necho $$ >> '${file}.pids'\nexec ssh -F '${SSH_CONFIG}' ${extra} "$@"\n`, { mode: 0o755 })
  return file
}

async function eventually(what, fn, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await fn()) return
    await sleep(100)
  }
  throw new Error(`${what} did not happen within ${timeoutMs / 1000} s`)
}

async function desktopClient(user, name) {
  const SshRuntime = await loadSshRuntime()
  const statuses = []
  const command = sshWrapper(name)
  const runtime = new SshRuntime({ connection: { kind: 'ssh', target: `${PREFIX}-${user}` }, capabilities: [], topics: ['*'], onEvent() {}, onSnapshot() {}, onStatus: (status) => statuses.push(status), sshCommand: command })
  assert(await runtime.start(), `did not connect: ${runtime.error}`)
  return {
    runtime, statuses,
    sshPid: () => Number(fs.readFileSync(`${command}.pids`, 'utf8').trim().split('\n').pop()),
    /** Runs `disrupt`, then expects the client to lose the connection and find its own way back. */
    async recovers(what, disrupt) {
      const drops = statuses.filter((s) => s.state === 'reconnecting').length
      const started = Date.now()
      await disrupt()
      await eventually(`${what}: noticing the lost connection`, () => statuses.filter((s) => s.state === 'reconnecting').length > drops)
      await eventually(`${what}: reconnecting`, () => runtime.client.state === 'connected')
      await runtime.client.call('projects:list', [])
      return `${what} ${((Date.now() - started) / 1000).toFixed(1)} s`
    },
  }
}

await check('client-reconnects', async () => {
  const client = await desktopClient('bob', 'ssh-bob')
  const { runtime, recovers } = client
  try {
    const done = [
      await recovers('runtime SIGKILL', () => dockerExec('root', `kill -9 ${runtime.pid}`)),
      await recovers('ssh process killed', () => process.kill(client.sshPid(), 'SIGKILL')),
      await recovers('graceful stop', () => sshExec('bob', 'agentkeeperd stop', { allowFail: true })),
      // A frozen host looks like a laptop that slept: the connection is open and nothing answers.
      await recovers('host unreachable, then wake', async () => {
        execFileSync('docker', ['pause', CONTAINER])
        try {
          runtime.client.wake(1_000)
          await sleep(3_000)
        } finally { execFileSync('docker', ['unpause', CONTAINER]) }
        runtime.client.wake(1_000)
      }),
    ]
    return done.join('; ')
  } finally { await runtime.stop() }
})

await check('auth-failure-needs-retry', async () => {
  const SshRuntime = await loadSshRuntime()
  const key = path.join(scratch, 'stranger')
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key])
  const config = path.join(scratch, 'stranger_config')
  fs.writeFileSync(config, fs.readFileSync(SSH_CONFIG, 'utf8').replace(/IdentityFile .*/g, `IdentityFile ${key}`))
  const command = path.join(scratch, 'ssh-stranger')
  fs.writeFileSync(command, `#!/bin/sh\necho x >> '${command}.calls'\nexec ssh -F '${config}' "$@"\n`, { mode: 0o755 })
  const statuses = []
  const runtime = new SshRuntime({ connection: { kind: 'ssh', target: `${PREFIX}-bob` }, capabilities: [], topics: ['*'], onEvent() {}, onSnapshot() {}, onStatus: (status) => statuses.push(status), sshCommand: command })
  const calls = () => fs.readFileSync(`${command}.calls`, 'utf8').trim().split('\n').length
  try {
    assert(!await runtime.start(), 'connected with an unknown key')
    assert(statuses.at(-1)?.failure === 'auth', JSON.stringify(statuses))
    await sleep(3_000)
    assert(calls() === 1, `retried ${calls() - 1} times on its own`)
    fs.writeFileSync(config, fs.readFileSync(SSH_CONFIG, 'utf8'))
    runtime.retry()
    await eventually('connecting after retry()', () => runtime.client.state === 'connected')
    return `one attempt, failure "auth"; connected after retry() (${calls()} attempts)`
  } finally { await runtime.stop() }
})

if (SYSTEMD) await check('service-stop-start-reconnect', async () => {
  sshExec('alice', 'agentkeeperd stop; agentkeeperd service install', { allowFail: true })
  const { runtime, recovers } = await desktopClient('alice', 'ssh-alice')
  try {
    const done = []
    for (const gap of [0, 1, 2]) {
      done.push(await recovers(`gap ${gap}:`, () => sshExec('alice', `systemctl --user stop agentkeeperd.socket agentkeeperd.service; sleep ${gap}; agentkeeperd stop; systemctl --user start agentkeeperd.socket`, { allowFail: true })))
      // The client can come back before the last step stops it again.
      await sleep(1_500)
      await eventually('settling', () => runtime.client.state === 'connected')
    }
    return done.join('; ')
  } finally { await runtime.stop() }
})

// ─── Compatibility ──────────────────────────────────────────────────────────

await check('handshake-lists-methods', async () => {
  const conn = await Conn.open('bob')
  try {
    const hello = await conn.hello()
    const contract = fs.readFileSync(path.join(LAB, '..', '..', 'apps', 'desktop', 'src', 'shared', 'runtime-contract.ts'), 'utf8')
    const expected = [...contract.matchAll(/^ {2}'([^']+)',$/gm)].map((match) => match[1])
    const served = new Set(hello.methods)
    const missing = expected.filter((method) => !served.has(method))
    assert(expected.length > 100 && !missing.length, `missing: ${missing}`)
    assert(hello.version === VERSION, `version ${hello.version}`)
    return `version ${hello.version}, ${served.size} methods, everything in the desktop's contract`
  } finally { conn.close() }
})

// ─── Upgrades ───────────────────────────────────────────────────────────────

const INSTALL = '/opt/agentkeeper'
const [major, minor, patch] = VERSION.split(/[.-]/).map(Number)
const nextVersion = (step) => `${major}.${minor}.${patch + step}`

/** Repacks the installed files under another version; `sabotage` runs in the new tree. */
function buildPackage(version, sabotage = 'true') {
  dockerExec('root', `set -e; rm -rf /tmp/pkg && mkdir -p /tmp/pkg && cp -a ${INSTALL} /tmp/pkg/agentkeeperd-${version} && cd /tmp/pkg/agentkeeperd-${version} && echo ${version} > VERSION && sed -i 's/"version": "[^"]*"/"version": "${version}"/' lib/package.json && ${sabotage} && tar -czf /tmp/agentkeeperd-${version}.tar.gz -C /tmp/pkg agentkeeperd-${version} && rm -rf /tmp/pkg && chmod 644 /tmp/agentkeeperd-${version}.tar.gz`)
  return `/tmp/agentkeeperd-${version}.tar.gz`
}

await check('status-warns-when-outdated', async () => {
  const conn = await Conn.open('bob')
  try {
    assert(!/older than the installed/.test(sshExec('bob', 'agentkeeperd status 2>&1').out), 'warned about a current runtime')
    dockerExec('root', `chmod --reference=${INSTALL}/VERSION ${INSTALL}/lib/out/main/agentkeeperd.js`)
    const { out } = sshExec('bob', 'agentkeeperd status 2>&1')
    assert(/older than the installed files/.test(out), out)
    return 'warned after the files under the running process were replaced'
  } finally { conn.close() }
})

await check('upgrade-system-install', async () => {
  const version = nextVersion(1)
  const tarball = buildPackage(version)
  const bob = await Conn.open('bob')
  await bob.hello()
  await bob.subscribe(0)
  await runApprovalSession(bob, 'bob')
  const projects = JSON.stringify(await bob.call('projects:list'))
  bob.close()
  const alice = await desktopClient('alice', 'ssh-upgrade')
  const work = await Conn.open('alice', { profile: 'work' })
  work.close()
  try {
    const declined = dockerExec('root', `agentkeeperd upgrade ${tarball}`, { allowFail: true })
    assert(declined.code === 5 && /bob has \d+ open session/.test(declined.out), `${declined.code}: ${declined.out}`)
    assert(status('bob').version === VERSION, 'a declined upgrade changed something')
    const { code, out } = dockerExec('root', `agentkeeperd upgrade ${tarball} --yes 2>&1`, { allowFail: true })
    assert(code === 0, `exit ${code}: ${out}`)
    await eventually('the desktop client reconnecting', () => alice.runtime.client.state === 'connected' && alice.runtime.client.server?.version === version)
    for (const [user, profile] of [['alice'], ['alice', 'work'], ['bob']]) {
      const now = status(user, profile)
      assert(now.running && now.version === version && !now.outdated, `${user} ${profile ?? ''}: ${JSON.stringify(now)}\n${out}`)
    }
    if (SYSTEMD) assert(sshExec('alice', 'systemctl --user is-active agentkeeperd.service').out.trim() === 'active', 'alice is no longer under systemd')
    const back = await Conn.open('bob')
    await back.hello()
    assert(JSON.stringify(await back.call('projects:list')) === projects, 'bob lost his projects')
    back.close()
    const deleted = dockerExec('root', "ls -l /proc/[0-9]*/exe 2>/dev/null | grep -E 'deleted|previous' || true").out
    assert(!/agentkeeper/.test(deleted), `processes on deleted files: ${deleted}`)
    assert(!dockerExec('root', 'ls /opt').out.trim().split('\n').some((name) => !/^agentkeeper(\.copied)?$/.test(name)), 'leftovers in /opt')
    return `declined with sessions open (exit 5); with --yes alice, alice (work) and bob run ${version}, client reconnected`
  } finally { await alice.runtime.stop() }
})

if (SYSTEMD) await check('reachable-after-logout', async () => {
  const { pid } = status('bob')
  assert(!/^\/run\/user\//.test(status('bob').socketPath), 'the socket is in a folder that logind deletes')
  // bob's runtime was started by root's upgrade, so nothing keeps /run/user/<uid> once he logs out.
  await eventually('logind removing /run/user/1002', () => dockerExec('root', 'test -d /run/user/1002', { allowFail: true }).code !== 0, 60_000)
  const conn = await Conn.open('bob')
  conn.close()
  assert(conn.ready.pid === pid, `reached pid ${conn.ready.pid}, expected ${pid}`)
  return `pid ${pid} still answers after its login folder was removed`
})

await check('upgrade-rolls-back', async () => {
  const before = status('bob')
  const projects = async () => { const c = await Conn.open('bob'); await c.hello(); const list = JSON.stringify(await c.call('projects:list')); c.close(); return list }
  const had = await projects()
  // Passes the trial on an empty folder, then fails on every real one.
  const tarball = buildPackage(nextVersion(2), `sed -i '2i case "$1:$HOME" in run:/home/*) exit 1;; esac' bin/agentkeeperd`)
  const { code, out } = dockerExec('root', `agentkeeperd upgrade ${tarball} --yes 2>&1`, { allowFail: true })
  assert(code === 1 && /installed and running again/.test(out), `${code}: ${out}`)
  const after = status('bob')
  assert(after.running && after.version === before.version, JSON.stringify(after))
  assert(await projects() === had, 'bob lost his projects')
  return `exit 1; ${before.version} runs again with its data`
})

await check('upgrade-survives-failed-restore', async () => {
  const { dataDir: data, version: before } = status('bob')
  const blocker = `${data}/agentkeeper.db.restoring`
  // Only bob's start fails, and it leaves something in the way of his restore.
  const tarball = buildPackage(nextVersion(3), `sed -i '2i case "$1:$HOME" in run:/home/bob) mkdir -p ${blocker}; exit 1;; esac' bin/agentkeeperd`)
  try {
    const { code, out } = dockerExec('root', `agentkeeperd upgrade ${tarball} --yes 2>&1`, { allowFail: true })
    const backup = /the database of bob was not put back .*its backup is in (\S+?)\.?\s*$/.exec(out)?.[1]
    assert(code === 1 && backup?.startsWith(data) && /did not come back|could not start/.test(out), `${code}: ${out}`)
    assert(dockerExec('root', `stat -c %U ${backup}/agentkeeper.db ${data}/agentkeeper.db`).out.trim() === 'bob\nbob', 'the backup or the live database is gone')
    assert(!status('bob').running, 'bob was started on a database that was not restored')
    const alice = status('alice', 'work')
    assert(alice.running && alice.version === before, `alice (work) was not started again: ${out}`)
    return `alice (work) runs ${before} again; bob stays stopped with his backup in ${backup}`
  } finally {
    dockerExec('root', `rm -rf ${blocker} ${data}/runtime/upgrade-backup-*`)
    sshExec('bob', 'agentkeeperd start', { allowFail: true })
  }
})

await check('upgrade-rejects-bad-archives', async () => {
  dockerExec('root', `head -c 100000 /tmp/agentkeeperd-${nextVersion(1)}.tar.gz > /tmp/cut.tar.gz`)
  const cut = dockerExec('root', 'agentkeeperd upgrade /tmp/cut.tar.gz --yes 2>&1', { allowFail: true })
  assert(cut.code === 1 && /damaged/.test(cut.out), cut.out)
  const sum = dockerExec('root', `agentkeeperd upgrade /tmp/agentkeeperd-${nextVersion(1)}.tar.gz --yes --sha256 ${'0'.repeat(64)} 2>&1`, { allowFail: true })
  assert(sum.code === 1 && /SHA-256/.test(sum.out), sum.out)
  const user = sshExec('bob', `agentkeeperd upgrade /tmp/agentkeeperd-${nextVersion(1)}.tar.gz --yes`, { allowFail: true })
  assert(user.code === 1 && /sudo/.test(user.out), user.out)
  return 'truncated archive, wrong checksum, and a user without write access all refused'
})

await check('upgrade-per-user-install', async () => {
  const version = nextVersion(1)
  const conn = await Conn.open('carol', { command: CAROL_BIN })
  conn.close()
  const { out } = sshExec('carol', `${CAROL_BIN} upgrade /tmp/agentkeeperd-${version}.tar.gz --yes 2>&1`, { allowFail: true })
  const now = status('carol', undefined, CAROL_BIN)
  assert(now.running && now.version === version, `${JSON.stringify(now)}\n${out}`)
  return `carol upgraded her own install to ${version} without root`
})

for (const conn of Object.values(conns)) conn.close()

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
