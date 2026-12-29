import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'

const fakeCodexDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-fake-'))
const fakeCodex = path.join(fakeCodexDir, 'fake-codex.js')
fs.writeFileSync(fakeCodex, `#!/usr/bin/env node
const readline = require('node:readline')
const prompt = process.argv.at(-1)
const send = (event) => process.stdout.write(JSON.stringify(event) + '\\n')
const config = process.argv.find(arg => arg.startsWith('mcp_servers.'))
async function checkMcp() {
  if (!config) return ''
  if (!config.includes('"required" = true')) throw Error('MCP is not required')
  const url = JSON.parse(config.match(/"url" = ("[^"]+")/)[1])
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
  const call = async (body) => {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })
    const id = res.headers.get('mcp-session-id')
    if (id) headers['mcp-session-id'] = id
    if (!res.ok) throw Error('MCP HTTP ' + res.status)
    return res.status === 202 ? null : res.json()
  }
  await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fake-codex', version: '1' } } })
  await call({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const result = await call({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'review_push', arguments: {} } })
  return result.result.content[0].text + ':'
}
async function main() {
  const prefix = await checkMcp()
  if (!process.argv.includes('app-server')) {
    send({ type: 'thread.started', thread_id: 'thread-1' })
    send({ type: 'item.completed', item: { type: 'agent_message', text: prefix + 'echo:' + prompt } })
    return
  }
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const msg = JSON.parse(line)
    if (!msg.id) continue
    if (msg.method === 'turn/start') {
      send({ id: msg.id, result: { turn: { id: 'turn-1' } } })
      send({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'm1', text: prefix + 'echo:' + msg.params.input[0].text, questions: msg.params.input[0].text === 'ask' ? [{ title: 'Which?', options: ['A', 'B'] }] : null } } })
      send({ method: 'turn/completed', params: { turn: { status: 'completed' } } })
    } else send({ id: msg.id, result: { thread: { id: 'thread-1' } } })
  }
}
main().catch(error => { console.error(error); process.exit(1) })
`, { mode: 0o755 })

vi.mock('./configuration', () => ({ resolveHarnessEnvironment: async () => ({}), resolveHarnessPath: (_adapter: unknown, _field: string, fallback: string) => fallback }))

vi.mock('./bin', () => ({ resolveBin: () => fakeCodex }))

const { CodexHarnessAdapter } = await import('./codex')

afterEach(() => vi.unstubAllEnvs())

afterAll(() => fs.rmSync(fakeCodexDir, { recursive: true, force: true }))

describe('Codex queued turns', () => {
  it('resumes a fresh exec process for every queued message', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'first' } }
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'second' } }
    }
    const results: unknown[] = []
    const adapter = new CodexHarnessAdapter()

    for await (const event of adapter.runSession('', { cwd: fakeCodexDir, messageQueue: messages() })) {
      if (event.type === 'result') results.push(event.result)
    }

    expect(results).toEqual(['echo:first', 'echo:second'])
  })
})

describe.each(['0', '1'])('Codex instruction delivery with app-server=%s', appServer => {
  it.each([undefined, 'thread-1'])('preserves clean user turns on resume=%s', async resume => {
    vi.stubEnv('AGENTKEEPER_CODEX_APP_SERVER', appServer)
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'first' } }
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'PR it' } }
    }
    const results: unknown[] = []
    for await (const event of new CodexHarnessAdapter().runSession('', {
      cwd: fakeCodexDir, resume, messageQueue: messages(), systemPrompt: 'Use AgentKeeper tools. Reply in English.',
    })) {
      if (event.type === 'result') results.push(event.result)
    }
    expect(results).toEqual(['echo:first', 'echo:PR it'])
  })
})

describe.each(['0', '1'])('Codex MCP with app-server=%s', appServer => {
  it('calls the caller-bound review tool on queued turns and resumed sessions', async () => {
    vi.stubEnv('AGENTKEEPER_CODEX_APP_SERVER', appServer)
    const server = createSdkMcpServer({ name: 'agentkeeper', tools: [
      tool('review_push', 'Review', {}, async () => ({ content: [{ type: 'text', text: 'ak-session' }] })),
    ] })
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'first' } }
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'second' } }
    }
    const adapter = new CodexHarnessAdapter()
    const results: unknown[] = []
    for await (const event of adapter.runSession('', { cwd: fakeCodexDir, resume: 'thread-1', messageQueue: messages(), mcpServers: { agentkeeper: server } })) {
      if (event.type === 'result') results.push(event.result)
    }
    expect(results).toEqual(['ak-session:echo:first', 'ak-session:echo:second'])
    expect(adapter.capabilities.mcpServers).toBe(true)
  })
})

describe('Codex question that does not wait', () => {
  it('reports the app-server question as the tool call codex exec reports', async () => {
    vi.stubEnv('AGENTKEEPER_CODEX_APP_SERVER', '1')
    const tools: unknown[] = []
    for (const prompt of ['ask', 'work']) {
      for await (const event of new CodexHarnessAdapter().runSession(prompt, { cwd: fakeCodexDir })) {
        if (event.type === 'stream_event') tools.push(event.event)
      }
    }
    expect(tools).toEqual([{ type: 'item.completed', item: { id: 'm1:question', type: 'tool_call', tool: 'request_user_input_async' } }])
  })
})
