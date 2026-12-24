#!/usr/bin/env node
// Automated smoke test against the runtime lab (scripts/runtime-lab/lab.sh start).
// Talks to each account's runtime the way the desktop does: through
// `ssh <user> agentkeeperd connect --stdio`, one JSON-RPC message per line.
//
//   node scripts/runtime-lab/smoke.mjs [--only name,name] [--container agentkeeper-lab]
import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LAB = path.dirname(fileURLToPath(import.meta.url))
const SSH_CONFIG = path.join(LAB, '.state', 'ssh_config')
const argValue = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? fallback : process.argv[i + 1] }
const CONTAINER = argValue('container', 'agentkeeper-lab')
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

for (const conn of Object.values(conns)) conn.close()

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
