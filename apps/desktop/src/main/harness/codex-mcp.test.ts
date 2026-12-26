import { describe, expect, it } from 'vitest'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { prepareCodexMcp } from './codex-mcp'

function endpoint(args: string[]): string {
  return JSON.parse(args[1]!.match(/"url" = ("[^"]+")/)![1]!)
}

describe('Codex session MCP', () => {
  it('preserves caller-bound tools across fresh connections on queued turns and resume', async () => {
    const sessionId = 'ak-session-1'
    const server = createSdkMcpServer({ name: 'agentkeeper', tools: [
      tool('review_push', 'Review this session', {}, async () => ({ content: [{ type: 'text', text: sessionId }] })),
      tool('update_plan', 'Update this session plan', {}, async () => ({ content: [{ type: 'text', text: sessionId }] })),
    ] })
    for (let turn = 0; turn < 3; turn++) {
      const mcp = await prepareCodexMcp({ agentkeeper: server })
      const url = endpoint(mcp.args)
      const client = new Client({ name: 'codex-test', version: '1' })
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(url)))
        expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['review_push', 'update_plan'])
        expect(await client.callTool({ name: 'review_push', arguments: {} })).toMatchObject({ content: [{ text: sessionId }] })
        expect(mcp.args[1]).toContain('"required" = true')
        expect(mcp.args[1]).toContain('"tool_timeout_sec" = 3600')
      } finally {
        await client.close()
        await mcp.close()
      }
      await expect(fetch(url)).rejects.toThrow()
    }
  })

  it('releases bridges when a later server fails configuration', async () => {
    const server = createSdkMcpServer({ name: 'agentkeeper', tools: [] })
    await expect(prepareCodexMcp({ agentkeeper: server, invalid: {} })).rejects.toThrow('Unsupported Codex MCP server')
    const retry = await prepareCodexMcp({ agentkeeper: server })
    await retry.close()
  })

  it('maps external stdio and HTTP servers without persisting configuration', async () => {
    const mcp = await prepareCodexMcp({
      local: { command: 'server', args: ['a"b'], env: { KEY: 'value' } },
      remote: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer test' } },
    })
    expect(mcp.args.join(' ')).toContain('"http_headers" = { "Authorization" = "Bearer test" }')
    expect(mcp.args.join(' ')).toContain('"args" = ["a\\"b"]')
    await mcp.close()
  })

  it('rejects names that would change the CLI override path', async () => {
    await expect(prepareCodexMcp({ 'a.b': { command: 'server' } })).rejects.toThrow('Invalid Codex MCP server name')
  })

  it('starts without a server whose transport Codex lacks', async () => {
    const mcp = await prepareCodexMcp({ legacy: { type: 'sse', url: 'http://localhost/sse' }, local: { command: 'server' } })
    expect(mcp.args).toHaveLength(2)
    expect(mcp.args[1]).toMatch(/^mcp_servers\.local=.*"required" = false/)
  })
})
