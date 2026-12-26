import os from 'node:os'
import path from 'node:path'
import type { McpServerEntry } from '../shared/ipc-contract'
import type { ExternalMcpConfig } from './agent'
import { executableSearchDirs, findExecutable } from './harness/bin'

// Claude, Codex, and AgentKeeper itself register their own servers under these.
const RESERVED = ['agentkeeper', 'agentkeeper-approvals']

const expandHome = (value: string) => value.replace(/^~(?=$|[/\\])/, () => os.homedir())

/** Harnesses build tool ids and config keys from the name, and Codex refuses to start on any other character. */
function serverKey(name: string, taken: ReadonlySet<string>): string {
  const base = name.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'server'
  let key = base
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`
  return key
}

// Only Codex accepts a working directory for a server, so the command changes
// into it itself. That works the same in every harness.
function inDirectory(cwd: string, command: string, args: string[], platform: NodeJS.Platform): { command: string; args: string[] } {
  return platform === 'win32'
    ? { command: 'cmd.exe', args: ['/d', '/c', 'cd', '/d', cwd, '&&', command, ...args] }
    : { command: '/bin/sh', args: ['-c', 'cd -- "$1" && shift && exec "$@"', 'sh', cwd, command, ...args] }
}

function stdioConfig(entry: McpServerEntry, command: string, platform: NodeJS.Platform): ExternalMcpConfig {
  const passed = (entry.envPassthrough ?? []).flatMap((name) => {
    const value = process.env[name]
    return value === undefined ? [] : [[name, value] as const]
  })
  const expanded = expandHome(command)
  const cwd = entry.cwd?.trim()
  const launch = { command: findExecutable(expanded) ?? expanded, args: entry.args ?? [] }
  return {
    type: 'stdio',
    ...(cwd ? inDirectory(expandHome(cwd), launch.command, launch.args, platform) : launch),
    // An app opened from the Dock has a minimal PATH, where npx cannot find node.
    env: { PATH: executableSearchDirs().join(path.delimiter), ...Object.fromEntries(passed), ...entry.env },
  }
}

/** What to hand a harness for the servers a session uses: the given ids, or every enabled server. */
export function externalMcpServers(
  entries: McpServerEntry[] | undefined,
  ids?: string[],
  platform: NodeJS.Platform = process.platform,
): Record<string, ExternalMcpConfig> {
  const servers: Record<string, ExternalMcpConfig> = {}
  const taken = new Set(RESERVED)
  for (const entry of entries ?? []) {
    if (ids ? !ids.includes(entry.id) : !entry.enabledByDefault) continue
    const command = entry.command?.trim()
    const url = entry.url?.trim()
    const config: ExternalMcpConfig | null = entry.type === 'stdio'
      ? command ? stdioConfig(entry, command, platform) : null
      : url ? { type: entry.type, url, ...(entry.headers ? { headers: entry.headers } : {}) } : null
    if (!config) continue
    const key = serverKey(entry.name, taken)
    taken.add(key)
    servers[key] = config
  }
  return servers
}
