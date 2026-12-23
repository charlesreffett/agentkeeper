import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const MAIN = path.resolve(__dirname, '..')

// Runtime modules that, with everything they import at runtime, must stay
// loadable without Electron so they can move into agentkeeperd.
const RUNTIME_MODULES = [
  'agent.ts',
  'approval-broker.ts',
  'approvals.ts',
  'harness-updates.ts',
  'models.ts',
  'orchestrator.ts',
  'plan-orchestration.ts',
  'plans.ts',
  'project-actions.ts',
  'remote/service.ts',
  'remote/tls-identity.ts',
  'reset.ts',
  'secrets.ts',
  'session-registry.ts',
  'sessions.ts',
  'settings.ts',
  'task-cleanup.ts',
  'terminal.ts',
  'usage/limits.ts',
  'usage/scanner.ts',
  'voice/stt/local.ts',
  'workflows/runtime.ts',
  'worktrees.ts',
  'runtime/browser-port.ts',
  'runtime/environment.ts',
  'runtime/events.ts',
  'runtime/session-api.ts',
  'runtime/workers.ts',
]

// No direct Electron import, but they still reach Electron through a
// dependency listed in docs/plans/headless-runtime.md.
const DIRECT_ONLY_MODULES = [
  'mobile-server.ts',
  'plugin-l10n.ts',
  'plugin-manager.ts',
  'remote/mcp-server.ts',
]

const ELECTRON_SPECIFIERS = new Set(['electron', './app-web-contents', '../app-web-contents'])
const IMPORT = /^\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/gm

function specifiers(file: string): string[] {
  const source = fs.readFileSync(path.join(MAIN, file), 'utf8')
  return [...source.matchAll(IMPORT)].map((match) => match[1] ?? match[2] ?? match[3]!)
}

function resolveLocal(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  const base = path.join(path.dirname(from), specifier.replace(/\?.*$/, '').replace(/\.js$/, ''))
  for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(path.join(MAIN, candidate))) return path.normalize(candidate)
  }
  return null
}

function isElectron(specifier: string): boolean {
  return ELECTRON_SPECIFIERS.has(specifier) || specifier.endsWith('/app-web-contents')
}

function electronChain(root: string): string[] | null {
  const parent = new Map<string, string | null>([[root, null]])
  const queue = [root]
  while (queue.length) {
    const file = queue.shift()!
    for (const specifier of specifiers(file)) {
      if (isElectron(specifier)) {
        const chain = [specifier, file]
        for (let at = parent.get(file); at; at = parent.get(at)) chain.push(at)
        return chain.reverse()
      }
      const next = resolveLocal(file, specifier)
      if (next && !parent.has(next)) {
        parent.set(next, file)
        queue.push(next)
      }
    }
  }
  return null
}

describe('runtime modules do not depend on Electron', () => {
  it.each(RUNTIME_MODULES)('%s', (file) => {
    expect(electronChain(file)).toBeNull()
  })

  it.each(DIRECT_ONLY_MODULES)('%s (direct imports only)', (file) => {
    expect(specifiers(file).filter(isElectron)).toEqual([])
  })

  it('sees an Electron import when one exists', () => {
    expect(electronChain('index.ts')).not.toBeNull()
  })
})
