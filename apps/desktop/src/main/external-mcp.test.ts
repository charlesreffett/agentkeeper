import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpServerEntry } from '../shared/ipc-contract'

vi.mock('./settings', () => ({ settingsStore: { get: () => ({}) } }))
import { externalMcpServers } from './external-mcp'
import { prepareCodexMcp } from './harness/codex-mcp'

const entry = (patch: Partial<McpServerEntry>): McpServerEntry => ({ id: 'a', name: 'a', type: 'stdio', command: 'server', enabledByDefault: true, ...patch })
type Stdio = { command: string; args: string[]; env: Record<string, string> }

afterEach(() => vi.unstubAllEnvs())

describe('external MCP servers', () => {
  it('uses enabled servers unless the session picks its own', () => {
    const entries = [entry({ id: '1', name: 'on' }), entry({ id: '2', name: 'off', enabledByDefault: false })]
    expect(Object.keys(externalMcpServers(entries))).toEqual(['on'])
    expect(Object.keys(externalMcpServers(entries, ['2']))).toEqual(['off'])
    expect(externalMcpServers(entries, [])).toEqual({})
    expect(externalMcpServers(undefined)).toEqual({})
  })

  it('turns display names into keys every harness accepts', async () => {
    const servers = externalMcpServers(['Blender MCP', 'Blender/MCP', 'agentkeeper', 'Блендер'].map((name, i) => entry({ id: String(i), name })))
    expect(Object.keys(servers)).toEqual(['Blender_MCP', 'Blender_MCP_2', 'agentkeeper_2', '_'])
    await (await prepareCodexMcp(servers)).close()
  })

  it('passes named variables through, and explicit values win', () => {
    vi.stubEnv('MCP_TEST_TOKEN', 'from-runtime')
    vi.stubEnv('MCP_TEST_BOTH', 'from-runtime')
    const { a } = externalMcpServers([entry({ envPassthrough: ['MCP_TEST_TOKEN', 'MCP_TEST_BOTH', 'MCP_TEST_UNSET'], env: { MCP_TEST_BOTH: 'explicit' } })])
    expect((a as Stdio).env).toMatchObject({ MCP_TEST_TOKEN: 'from-runtime', MCP_TEST_BOTH: 'explicit' })
    expect((a as Stdio).env).not.toHaveProperty('MCP_TEST_UNSET')
  })

  it('changes directory through cmd on Windows', () => {
    const { a } = externalMcpServers([entry({ command: 'no-such-server', args: ['x'], cwd: 'C:\\my code' })], undefined, 'win32')
    expect(a).toMatchObject({ command: 'cmd.exe', args: ['/d', '/c', 'cd', '/d', 'C:\\my code', '&&', 'no-such-server', 'x'] })
  })

  it.skipIf(process.platform === 'win32')('starts a real server in its directory with arguments intact', async () => {
    const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak mcp ')))
    const script = path.join(cwd, 'server.mjs')
    const sdk = (file: string) => JSON.stringify(pathToFileURL(createRequire(import.meta.url).resolve(`@modelcontextprotocol/sdk/server/${file}.js`)).href)
    fs.writeFileSync(script, `
      import { McpServer } from ${sdk('mcp')}
      import { StdioServerTransport } from ${sdk('stdio')}
      const server = new McpServer({ name: 'probe', version: '1' })
      server.registerTool('where', {}, async () => ({ content: [{ type: 'text', text: JSON.stringify([process.cwd(), process.argv.slice(2)]) }] }))
      await server.connect(new StdioServerTransport())
    `)
    const args = ['two words', '$HOME "quoted"']
    const { a } = externalMcpServers([entry({ command: process.execPath, args: ['server.mjs', ...args], cwd, env: { ELECTRON_RUN_AS_NODE: '1' } })])
    const client = new Client({ name: 'test', version: '1' })
    try {
      await client.connect(new StdioClientTransport(a as Stdio))
      const result = await client.callTool({ name: 'where', arguments: {} }) as { content: Array<{ text: string }> }
      expect(JSON.parse(result.content[0]!.text)).toEqual([cwd, args])
    } finally {
      await client.close()
      fs.rmSync(cwd, { recursive: true, force: true })
    }
  })
})
