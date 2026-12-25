import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EventLog, RuntimeClient, RuntimeServer, runtimeSocketPath } from '@agentkeeper/runtime'
import { RuntimePorts, runtimePortsId } from './runtime-ports'
import { loopbackHost, SocksGateway } from './socks-gateway'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step() })

async function site(body: string): Promise<number> {
  const server = http.createServer((_req, res) => res.end(body))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => { server.closeAllConnections(); server.close() })
  return (server.address() as net.AddressInfo).port
}

async function remote(): Promise<RuntimePorts> {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-ports-'))
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const socketPath = runtimeSocketPath(dir)
  const server = new RuntimeServer({ token: 't', log: new EventLog({ capacity: 5 }), version: 'test', snapshot: () => ({}), call: () => null })
  await server.listen(socketPath)
  cleanup.push(() => server.close())
  const client = new RuntimeClient({ endpoint: () => ({ socketPath, token: 't' }), client: { name: 'test', capabilities: [] }, topics: [], onEvent: () => {}, onSnapshot: () => {} })
  await client.start()
  cleanup.push(() => client.stop())
  const ports = new RuntimePorts({ id: 'ssh:box:', label: () => 'alice@box', connection: client })
  cleanup.push(() => ports.dispose())
  return ports
}

function connect(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => resolve(socket))
    socket.once('error', reject)
  })
}

/** Asks a SOCKS proxy for host:port, then GETs /. Returns the reply code and the body. */
async function viaProxy(proxyPort: number, host: string, port: number, type = 3): Promise<{ code: number; text: string }> {
  const socket = await connect(proxyPort)
  const chunks: Buffer[] = []
  socket.on('data', (chunk) => chunks.push(chunk))
  const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()))
  const address = type === 1 ? Buffer.from(host.split('.').map(Number)) : Buffer.from([host.length, ...Buffer.from(host)])
  const portBytes = Buffer.alloc(2)
  portBytes.writeUInt16BE(port)
  // All at once: the gateway must keep bytes that arrive before it is ready for them.
  socket.write(Buffer.concat([Buffer.from([5, 1, 0]), Buffer.from([5, 1, 0, type]), address, portBytes, Buffer.from(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)]))
  await closed
  const all = Buffer.concat(chunks)
  return { code: all[3]!, text: all.subarray(12).toString() }
}

describe('RuntimePorts', () => {
  it('ties browser profiles to an environment, not to the address it has now', () => {
    const at = (port: number, id?: string) => runtimePortsId({ kind: 'ssh', target: `ssh://dev@127.0.0.1:${port}`, ...(id ? { environment: { id, identity: 'agentkeeper' as const } } : {}) })
    expect(at(2200, 'ak-0123456789ab')).toBe(at(2201, 'ak-0123456789ab'))
    expect(at(2200, 'ak-0123456789ab')).not.toBe(at(2200, 'ak-ba9876543210'))
    expect(at(2200)).toBe('ssh:ssh://dev@127.0.0.1:2200:')
  })

  it('leads localhost in a tab to the runtime, only on opened ports, per partition', async () => {
    const port = await site('from the runtime')
    const ports = await remote()
    const blocked: string[] = []
    ports.onBlocked((partition) => blocked.push(partition))
    const a = await ports.proxyFor('a')
    const b = await ports.proxyFor('b')
    expect(a).not.toBe(b)
    expect((await viaProxy(a, 'localhost', port)).code).toBe(2)
    expect(ports.blockedPorts('a')).toEqual([port])
    expect(blocked).toEqual(['a'])
    ports.openPort('a', port)
    expect(ports.blockedPorts('a')).toEqual([])
    const page = await viaProxy(a, 'localhost', port)
    expect(page.code).toBe(0)
    expect(page.text).toContain('from the runtime')
    expect((await viaProxy(a, '127.0.0.1', port, 1)).text).toContain('from the runtime')
    expect((await viaProxy(b, 'localhost', port)).code).toBe(2)
    ports.release('a', false)
    expect((await viaProxy(a, 'localhost', port)).code).toBe(2)
  })

  it('remembers only a few refused ports, so a scan cannot flood the panel', async () => {
    const ports = await remote()
    const proxy = await ports.proxyFor('a')
    for (let port = 2000; port < 2012; port++) await viaProxy(proxy, 'localhost', port)
    expect(ports.blockedPorts('a')).toHaveLength(5)
  })

  it('serves a runtime port on a free loopback port here, and stops', async () => {
    const port = await site('forwarded')
    const ports = await remote()
    let changes = 0
    ports.onForwardsChanged(() => { changes++ })
    const forwarded = await ports.forward(port)
    expect(forwarded.localPort).not.toBe(port)
    expect(await ports.forward(port)).toEqual(forwarded)
    expect(await (await fetch(`http://127.0.0.1:${forwarded.localPort}/`)).text()).toBe('forwarded')
    expect(ports.listForwards()).toEqual([forwarded])
    ports.stopForward(port)
    expect(ports.listForwards()).toEqual([])
    expect(changes).toBeGreaterThanOrEqual(2)
    await expect(connect(forwarded.localPort)).rejects.toThrow()
  })
})

describe('SocksGateway', () => {
  async function gateway(lookup: (host: string) => Promise<Array<{ address: string; family: number }>>) {
    const asked: string[] = []
    const target = await site('elsewhere')
    const proxy = new SocksGateway({
      loopback: async (host, port) => { asked.push(`${host}:${port}`); throw new Error('stop here') },
      lookup,
    })
    cleanup.push(() => proxy.close())
    return { asked, target, port: await proxy.listen() }
  }

  it('sends a name that resolves to this computer to the runtime instead', async () => {
    const { asked, port, target } = await gateway(async () => [{ address: '127.0.0.1', family: 4 }])
    expect((await viaProxy(port, 'lvh.me', target)).code).toBe(1)
    expect(asked).toEqual([`localhost:${target}`])
  })

  it('sends 0.0.0.0 to the runtime too', async () => {
    const { asked, port, target } = await gateway(async () => [])
    await viaProxy(port, '0.0.0.0', target, 1)
    expect(asked).toEqual([`localhost:${target}`])
  })

  it('turns away HTTP sent straight to its port', async () => {
    const { asked, port } = await gateway(async () => [])
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow()
    expect(asked).toEqual([])
  })

  it('recognizes every spelling of this machine', () => {
    for (const host of ['0.0.0.0', '::', '[::]', '0:0:0:0:0:0:0:0', '::ffff:0:0']) expect(loopbackHost(host)).toBe('localhost')
    expect(loopbackHost('::ffff:7f00:1')).toBe('127.0.0.1')
    expect(loopbackHost('0:0:0:0:0:0:0:1')).toBe('::1')
    expect(loopbackHost('App.LocalHost.')).toBe('app.localhost')
    for (const host of ['10.0.0.1', 'example.com', '::ffff:a00:1', 'localhost.example.com']) expect(loopbackHost(host)).toBeNull()
  })
})
