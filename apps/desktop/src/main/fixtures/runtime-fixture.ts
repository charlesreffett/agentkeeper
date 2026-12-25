// A runtime without sessions or a database, for runtime-process.test.ts.
import fs from 'node:fs'
import path from 'node:path'
import {
  acquireRuntimeLock, DesktopLease, ensurePrivateDirectory, EventLog, LOCK_FILE, RuntimeServer, runtimeDirectory, runtimeSocketPath, writeTokenFile,
} from '@agentkeeper/runtime'

const env = process.env
const userData = env['AGENTKEEPER_RUNTIME_USER_DATA']!
const version = env['AGENTKEEPER_RUNTIME_VERSION']!
const setup = JSON.parse(fs.readFileSync(path.join(userData, 'fixture.json'), 'utf8')) as { methods: string[]; sessions: number; protocol?: number }
const dir = runtimeDirectory(userData)
ensurePrivateDirectory(dir)
const socketPath = runtimeSocketPath(userData)
const lock = acquireRuntimeLock(path.join(dir, LOCK_FILE), { pid: process.pid, socketPath, version, startedAt: Date.now() })
const stop = () => { void server.close().finally(() => { lock.release(); process.exit(0) }) }
const desktop = new DesktopLease({ keepRunning: env['AGENTKEEPER_RUNTIME_KEEP_RUNNING'] === '1', onExpired: stop, pollMs: 50 })
const log = new EventLog({ capacity: 100 })
const server = new RuntimeServer({
  token: writeTokenFile(dir), log, version, desktop,
  ...(setup.protocol ? { protocol: setup.protocol } : {}),
  methods: () => setup.methods,
  work: () => ({ sessions: setup.sessions, tasks: 0 }),
  snapshot: () => ({}),
  call: (_method, [topic]) => { server.publish({ seq: log.lastSeq + 1, at: Date.now(), topic: String(topic), payload: {} }) },
  onShutdownRequest: stop,
})
process.on('SIGTERM', stop)
process.stdout.on('error', () => {})
process.stdin.on('end', () => desktop.parentGone()).resume()
void server.listen(socketPath).then(() => process.stdout.write('agentkeeperd:ready {}\n'))
