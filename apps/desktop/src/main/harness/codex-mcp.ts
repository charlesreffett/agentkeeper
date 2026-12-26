import type { HarnessSessionOptions } from '@agentkeeper/core'
import { bridgeSdkMcpServer } from './mcp-http-bridge'
import { InternalError } from '../translate'

function toml(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(toml).join(', ')}]`
  if (value && typeof value === 'object') {
    return `{ ${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)} = ${toml(item)}`).join(', ')} }`
  }
  throw new InternalError('Invalid Codex MCP configuration')
}

export async function prepareCodexMcp(servers: HarnessSessionOptions['mcpServers']) {
  const bridges: Awaited<ReturnType<typeof bridgeSdkMcpServer>>[] = []
  const args: string[] = []
  const close = async () => { await Promise.all(bridges.map(bridge => bridge.close())) }
  try {
    for (const [name, raw] of Object.entries(servers ?? {})) {
      if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new InternalError(`Invalid Codex MCP server name: ${name}`)
      const server = raw as { type?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string> }
      let config: Record<string, unknown>
      if (server.type === 'sdk') {
        const bridge = await bridgeSdkMcpServer(raw)
        bridges.push(bridge)
        // Push reviews include project checks and another model turn, which
        // routinely exceed Codex's default 60-second MCP tool timeout.
        config = { url: bridge.url, tool_timeout_sec: 3600 }
      } else if (server.command) {
        config = { command: server.command, ...(server.args ? { args: server.args } : {}), ...(server.env ? { env: server.env } : {}) }
      } else if (server.url && server.type !== 'sse') {
        config = { url: server.url, ...(server.headers ? { http_headers: server.headers } : {}) }
      } else if (server.url) {
        console.warn(`[codex] skipping MCP server ${name}: Codex has no SSE transport`)
        continue
      } else {
        throw new InternalError(`Unsupported Codex MCP server: ${name}`)
      }
      // AgentKeeper's own server must fail startup instead of leaving an agent
      // with instructions to call tools it cannot access. One of the user's
      // servers being down must not stop every chat. Overrides stay process-local.
      args.push('--config', `mcp_servers.${name}=${toml({ ...config, enabled: true, required: server.type === 'sdk' })}`)
    }
    return { args, close }
  } catch (error) {
    await close()
    throw error
  }
}
