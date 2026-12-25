import { execFileSync } from 'node:child_process'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_NODE_FLAGS } from './plugin-node-sandbox'
import { PLUGIN_NODE_SANDBOX_SOURCE } from './plugin-node-sandbox-source'

// The worst case: code that somehow kept Node's own `require` and `process`
// from before the lockdown. OS confinement is left out on purpose, so this
// holds on machines that have none.
let server: http.Server
let port = 0
let hits = 0
beforeAll(async () => {
  server = http.createServer((_request, response) => { hits++; response.end('reached') })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

function withStolenNode(body: string, lockdown = true): string {
  const source = `
    const kept = { require, process, fetch, exit: process.exit.bind(process) }
    let state = 'not locked'
    let written = false
    const write = (value) => { if (written) return; written = true; kept.require('node:fs').writeSync(1, state + ' ' + value); kept.exit(0) }
    // A refused connect throws inside Node, so the promise below never settles.
    process.once('exit', () => write('denied: never completed'))
    process.send = (message) => { if (message.ready) state = 'locked' }
    ${lockdown ? `new (require('node:vm').Script)(${JSON.stringify(PLUGIN_NODE_SANDBOX_SOURCE)}).runInThisContext()(require, process)` : ''}
    ;(async () => { ${body} })().then(write, (error) => write('denied: ' + (error.code ?? error.message)))
  `
  return execFileSync(process.execPath, [...PLUGIN_NODE_FLAGS, '--eval', source], {
    encoding: 'utf8', timeout: 20_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
}

const socketProbe = (code: string) => `return await new Promise((resolve, reject) => { ${code} })`

describe('plugin lockdown, with Node access already stolen', () => {
  it('would reach the network without the lockdown', () => {
    // Synchronous child, so the server cannot answer; connecting is enough.
    expect(withStolenNode(socketProbe(`const s = kept.require('node:net').connect(${port}, '127.0.0.1'); s.on('connect', () => resolve('connected')); s.on('error', reject)`), false)).toBe('not locked connected')
  })

  it.each([
    ['net', (p: number) => socketProbe(`const s = kept.require('node:net').connect(${p}, '127.0.0.1'); s.on('connect', () => resolve('connected')); s.on('error', reject)`)],
    ['http', (p: number) => socketProbe(`kept.require('node:http').get('http://127.0.0.1:${p}', () => resolve('connected')).on('error', reject)`)],
    ['fetch', (p: number) => `await kept.fetch('http://127.0.0.1:${p}'); return 'connected'`],
    ['unix sockets', () => socketProbe(`const s = kept.require('node:net').connect('/var/run/docker.sock'); s.on('connect', () => resolve('connected')); s.on('error', reject)`)],
    ['udp', () => socketProbe(`const s = kept.require('node:dgram').createSocket('udp4'); s.on('error', reject); s.send('x', 53, '127.0.0.1', (e) => e ? reject(e) : resolve('sent'))`)],
    ['listening', () => socketProbe(`const s = kept.require('node:net').createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => resolve('listening'))`)],
    ['dns lookup', () => socketProbe(`kept.require('node:dns').lookup('localhost', (e, a) => e ? reject(e) : resolve(a))`)],
    ['dns queries', () => socketProbe(`new (kept.require('node:dns').Resolver)().resolve4('example.com', (e, a) => e ? reject(e) : resolve(a))`)],
    ['files', () => `return kept.require('node:fs').readFileSync('/etc/hosts', 'utf8')`],
    ['subprocesses', () => `return kept.require('node:child_process').execFileSync('/bin/echo', ['hi'])`],
    ['threads', () => `new (kept.require('node:worker_threads').Worker)('1', { eval: true }); return 'started'`],
    ['signals', () => `kept.process.kill(${process.pid}, 0); return 'signalled'`],
    ['native addons', () => `kept.process.dlopen({ exports: {} }, '/x.node'); return 'loaded'`],
    ['module lookup', () => `return typeof kept.process.getBuiltinModule('fs')`],
  ])('denies %s', (_name, body) => {
    expect(withStolenNode(body(port))).toMatch(/^locked denied: /)
    expect(hits).toBe(0)
  })
})
