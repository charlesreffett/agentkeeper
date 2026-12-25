import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { RemoteEndpointSettings, RemoteScope } from '../../shared/ipc-contract'

const service = vi.hoisted(() => {
  return {
    listProjects: vi.fn(() => [{ path: '/repo', apiKey: 'plain-secret' }]),
    stopSession: vi.fn(async () => true),
    publicSettings: () => ({}),
    listRuntimes: () => [],
    findSession: vi.fn((id: string) => (id === 's1' ? { localId: 's1' } : null)),
  }
})
vi.mock('../runtime/environment', () => ({ runtimePaths: () => ({ userData: '/tmp', temp: '/tmp' }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))
vi.mock('./tls-identity', () => ({ getTlsIdentity: vi.fn() }))
vi.mock('./debug-runtime', () => ({ getHarnessDiagnostics: vi.fn(), queryDatabase: vi.fn() }))
vi.mock('./service', () => service)

import { getRawSqlite, initDb } from '../db/index'
import { notifyDesktopChanged, setDesktopLookup } from './desktop-port'
import { mcpEndpoint, TOOLS } from './mcp-server'
import { issueToken, listAudit, revokeToken } from './tokens'

const windowTool = vi.fn(async (_method: string, [op]: unknown[]) => (op === 'screenshot' ? 'aGk=' : op === 'logs' ? [{ message: 'from the desktop' }] : { version: '1.0.0' }))
function connectDesktop(connected: boolean) {
  setDesktopLookup((capability) => (connected && capability === 'windowTools' ? { request: windowTool } : null))
  notifyDesktopChanged()
}

let dir: string
let port = 0
const clients: Client[] = []
const config = (extra: Partial<RemoteEndpointSettings> = {}): RemoteEndpointSettings => ({
  enabled: true, port, mode: 'loopback', lanAddress: '', tls: { kind: 'none' }, trustedProxies: [], allowedHosts: [], ...extra,
})

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-mcp-'))
  await initDb(dir, 'test')
  const probe = http.createServer()
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r))
  port = (probe.address() as { port: number }).port
  await new Promise((r) => probe.close(r))
})
afterEach(async () => { await Promise.all(clients.splice(0).map((c) => c.close())) })
afterAll(async () => { await mcpEndpoint.stop(); getRawSqlite().close(); fs.rmSync(dir, { recursive: true, force: true }) })

async function connect(secret: string, headers: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${secret}`, ...headers } },
  }))
  clients.push(client)
  return client
}

async function apply(extra: Partial<RemoteEndpointSettings> = {}) {
  await mcpEndpoint.sync(config(extra))
  // fetch pools sockets; let it notice when a restart closed them.
  await new Promise((r) => setTimeout(r, 30))
}

async function token(...scopes: RemoteScope[]) {
  const issued = issueToken({ name: scopes.join('+'), client: 'mcp', scopes })
  await apply()
  return issued
}

const names = async (client: Client) => (await client.listTools()).tools.map((t) => t.name).sort()
const inScope = (...scopes: RemoteScope[]) => Object.entries(TOOLS).filter(([, t]) => scopes.includes(t.scope)).map(([n]) => n).sort()
const textOf = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0]!.text

it('stays closed until a token exists', async () => {
  await mcpEndpoint.sync(config())
  expect(mcpEndpoint.status.state).toBe('needs-token')
  await token('read')
  expect(mcpEndpoint.status).toMatchObject({ state: 'running', urls: [`http://127.0.0.1:${port}/mcp`], insecure: false })
})

it('offers only the tools a token is scoped for', async () => {
  const read = await connect((await token('read')).secret)
  expect(await names(read)).toEqual(inScope('read'))
  expect((await read.callTool({ name: 'stop_session', arguments: { sessionId: 's1' } })).isError).toBe(true)
  expect(service.stopSession).not.toHaveBeenCalled()
  expect(listAudit()[0]).toMatchObject({ action: 'stop_session', result: 'denied', tokenName: 'read', address: '127.0.0.1' })

  const control = await connect((await token('control')).secret)
  expect(await names(control)).toEqual(inScope('control'))
  expect(JSON.parse(textOf(await control.callTool({ name: 'stop_session', arguments: { sessionId: 's1' } })))).toEqual({ stopped: true })
  expect(listAudit()[0]).toMatchObject({ action: 'stop_session', result: 'ok' })
  expect((await control.callTool({ name: 'stop_session', arguments: {} })).isError).toBe(true)
  expect(listAudit()[0]).toMatchObject({ action: 'stop_session', result: 'error' })
})

it('redacts secrets in results and reports service refusals as tool errors', async () => {
  const client = await connect((await token('read', 'control')).secret)
  const result = textOf(await client.callTool({ name: 'list_projects', arguments: {} }))
  expect(result).toContain('/repo')
  expect(result).not.toContain('plain-secret')
  const failed = await client.callTool({ name: 'stop_session', arguments: { sessionId: 'nope' } })
  expect(failed).toMatchObject({ isError: true })
  expect(textOf(failed)).toContain('Unknown session')
})

it('offers window tools only while a desktop is connected', async () => {
  const WINDOW_TOOLS = Object.entries(TOOLS).filter(([, t]) => t.needsWindow).map(([n]) => n).sort()
  expect(WINDOW_TOOLS).toEqual(['get_app_state', 'screenshot_window'])
  const client = await connect((await token('debug')).secret)
  expect(await names(client)).toEqual(inScope('debug').filter((name) => !WINDOW_TOOLS.includes(name)))
  expect((await client.callTool({ name: 'screenshot_window', arguments: {} })).isError).toBe(true)
  const logs = await client.callTool({ name: 'get_logs', arguments: { process: 'desktop' } })
  expect(textOf(logs)).toContain('No AgentKeeper window is connected')

  connectDesktop(true)
  expect(await names(client)).toEqual(inScope('debug'))
  expect(textOf(await client.callTool({ name: 'get_logs', arguments: { process: 'desktop' } }))).toContain('from the desktop')
  connectDesktop(false)
  expect(await names(client)).not.toContain('screenshot_window')
})

it('runs debug tools only for direct loopback requests', async () => {
  connectDesktop(true)
  const { secret } = await token('debug')
  const local = await connect(secret)
  expect(textOf(await local.callTool({ name: 'get_app_state', arguments: {} }))).toContain('1.0.0')
  expect(await local.callTool({ name: 'screenshot_window', arguments: {} })).toMatchObject({ content: [{ type: 'image', mimeType: 'image/png' }] })

  const forwarded = await connect(secret, { 'X-Forwarded-For': '203.0.113.5' })
  const refused = await forwarded.callTool({ name: 'get_app_state', arguments: {} })
  expect(refused.isError).toBe(true)
  expect(textOf(refused)).toContain('only over the loopback listener')

  await apply({ mode: 'proxy', trustedProxies: ['127.0.0.1'] })
  const proxied = await connect(secret)
  for (const name of inScope('debug')) {
    const args = name === 'db_query' ? { sql: 'SELECT 1' } : {}
    expect((await proxied.callTool({ name, arguments: args })).isError, name).toBe(true)
  }
})

it('rejects missing, wrong, and mobile tokens', async () => {
  await token('read')
  const post = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers, body: '{}' })
  expect((await post({})).status).toBe(401)
  expect((await post({ Authorization: 'Bearer nope' })).status).toBe(401)
  const mobile = issueToken({ name: 'phone', client: 'mobile', scopes: ['read'] })
  expect((await post({ Authorization: `Bearer ${mobile.secret}` })).status).toBe(401)
  expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404)
})

it('cuts off open sessions when their token is revoked', async () => {
  const keep = await connect((await token('read')).secret)
  const { token: revoked, secret } = await token('read')
  const client = await connect(secret)
  await client.listTools()
  revokeToken(revoked.id)
  await expect(client.listTools()).rejects.toThrow()
  await expect(keep.listTools()).resolves.toBeDefined()
})

it('binds an MCP session to the token that opened it', async () => {
  const owner = await connect((await token('read', 'control')).secret)
  const other = await token('read')
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${other.secret}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'Mcp-Session-Id': (owner.transport as StreamableHTTPClientTransport).sessionId!,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  expect(response.status).toBe(404)
})

it('refuses to serve MCP over the LAN without TLS', async () => {
  await token('read')
  await mcpEndpoint.sync(config({ mode: 'lan' }))
  expect(mcpEndpoint.status).toMatchObject({ state: 'error', urls: [] })
  expect(mcpEndpoint.status.error).toContain('needs TLS')
})
