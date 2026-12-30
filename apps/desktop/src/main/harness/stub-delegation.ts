import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { RemoteTarget, ReturnedCode } from '../../shared/remote-assignment'
import type { HarnessSessionOptions } from '@agentkeeper/core'

// Opt-in lab fixture. Exercise the actual session MCP tools without provider logins.
export async function stubDelegation(turn: string, options: HarnessSessionOptions): Promise<string> {
  const server = options.mcpServers?.agentkeeper as { instance: McpServer }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'delegation-test', version: '1' })
  await server.instance.connect(serverSide)
  await client.connect(clientSide)
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const response = await client.callTool({ name, arguments: args })
    const content = response.content as { text: string }[]
    if (response.isError) throw new Error(content[0]?.text)
    return JSON.parse(content[0]!.text)
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Stub', '-c', 'user.email=stub@example.com', ...args], { cwd: options.cwd })
  try {
    const hops = Number(/ak-chain-test:([012])/.exec(turn)?.[1])
    const token = /ak-chain-test:[012]:(\w+)/.exec(turn)![1]
    const incoming = /AgentKeeper assignment ([\w-]+)/.exec(turn)?.[1]
    let result = os.hostname()
    if (hops > 0) {
      const { destinations } = await call<{ destinations: RemoteTarget[] }>('delegation_capabilities', {})
      const [target] = destinations
      if (!target || destinations.length !== 1 || target.projects.length !== 1) throw new Error('Expected one lab target') // i18n-ignore: test harness
      type Outcome = { id: string; status: string; result?: string; code?: ReturnedCode }
      const [entry] = await call<Outcome[]>('assign_sessions', { assignments: [{
        key: token, title: 'Chain test', assignment: `ak-chain-test:${hops - 1}:${token}`, // i18n-ignore: lab fixture
        isolation: 'worktree', allowDelegation: hops === 2, destination: { linkId: target.linkId, projectId: target.projects[0]!.id },
      }] })
      if (!entry?.id) throw new Error(JSON.stringify(entry))
      const [outcome] = await call<Outcome[]>('assignment_results', { ids: [entry.id], waitSeconds: 24 })
      if (outcome?.status !== 'completed') throw new Error(JSON.stringify(outcome))
      if (outcome.code?.state !== 'ready' || !outcome.code.ref) throw new Error(JSON.stringify(outcome))
      result += ' ← ' + outcome.result
      if (incoming) git('merge', '--no-edit', outcome.code.ref)
      else result += ' ' + JSON.stringify(await call('integrate_assignments', { ids: [entry.id] }))
    } else {
      result += ' ' + token
    }
    if (incoming) {
      // Each hop adds a file, so the lead can check that every commit arrived.
      fs.writeFileSync(path.join(options.cwd, `chain-${hops}.txt`), result)
      git('add', '.')
      git('commit', '-m', `chain ${hops}`) // i18n-ignore: lab fixture
    }
    if (incoming) await call('report_assignment', { id: incoming, outcome: 'completed', result })
    return result
  } finally {
    await client.close()
  }
}
