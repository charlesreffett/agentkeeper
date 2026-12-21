import { describe, expect, it, vi } from 'vitest'

const close = vi.fn(async () => {})
vi.mock('./mcp-http-bridge', () => ({ bridgeSdkMcpServer: async () => ({ url: 'http://localhost:1234', close }) }))
vi.mock('../translate', () => ({ InternalError: Error }))
const { prepareAcpMcp } = await import('./acp-mcp')

describe('ACP MCP transports', () => {
  it('converts stdio and remote headers to ACP name/value lists', async () => {
    const mcp = await prepareAcpMcp({
      local: { command: 'server', env: { KEY: 'value' } },
      remote: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'token' } },
    })
    expect(mcp.servers).toEqual([
      { name: 'local', command: 'server', args: [], env: [{ name: 'KEY', value: 'value' }] },
      { name: 'remote', type: 'http', url: 'https://example.test/mcp', headers: [{ name: 'Authorization', value: 'token' }] },
    ])
    await mcp.close()
  })

  it('closes SDK bridges if a subsequent server is invalid', async () => {
    close.mockClear()
    await expect(prepareAcpMcp({ sdk: { type: 'sdk' }, invalid: {} })).rejects.toThrow('Unsupported ACP MCP server')
    expect(close).toHaveBeenCalledOnce()
  })
})
