import type { HarnessSessionOptions } from '@agentkeeper/core'
import { bridgeSdkMcpServer } from './mcp-http-bridge'
import { InternalError } from '../translate'

/** Convert host MCP definitions to ACP transports, keeping SDK bridges alive
 * for the session and closing them even when startup fails. */
export async function prepareAcpMcp(config: HarnessSessionOptions['mcpServers']) {
  const bridges: Awaited<ReturnType<typeof bridgeSdkMcpServer>>[] = []
  const servers: Record<string, unknown>[] = []
  const close = async () => { await Promise.all(bridges.map(bridge => bridge.close())) }
  const entries = (values?: Record<string, string>) => Object.entries(values ?? {}).map(([name, value]) => ({ name, value }))
  try {
    for (const [name, raw] of Object.entries(config ?? {})) {
      if (!raw || typeof raw !== 'object') throw new InternalError(`Invalid ACP MCP server: ${name}`)
      const server = raw as { type?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string> }
      if (server.type === 'sdk') {
        const bridge = await bridgeSdkMcpServer(raw)
        bridges.push(bridge)
        servers.push({ name, type: 'http', url: bridge.url, headers: [] })
      } else if (server.command) {
        servers.push({ name, command: server.command, args: server.args ?? [], env: entries(server.env) })
      } else if (server.url) {
        servers.push({ name, type: server.type === 'sse' ? 'sse' : 'http', url: server.url, headers: entries(server.headers) })
      } else {
        throw new InternalError(`Unsupported ACP MCP server: ${name}`)
      }
    }
    return { servers, close }
  } catch (error) {
    await close()
    throw error
  }
}
