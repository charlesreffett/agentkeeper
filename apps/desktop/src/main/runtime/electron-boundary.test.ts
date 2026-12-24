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
  'plugin-engine.ts',
  'plugin-host.ts',
  'plugin-manager.ts',
  'plugin-node-sandbox.ts',
  'plugin-store.ts',
  'remote/debug-runtime.ts',
  'remote/tokens.ts',
  'runtime/browser-agent-tools.ts',
  'runtime/browser-port.ts',
  'runtime/client-facade.ts',
  'runtime/daemon.ts',
  'runtime/cli.ts',
  'runtime/request-context.ts',
  'runtime/harness-folders.ts',
  'harness/stub.ts',
  'secrets-file.ts',
  'runtime/daemon-services.ts',
  'runtime/environment.ts',
  'runtime/event-store.ts',
  'runtime/events.ts',
  'runtime/handlers.ts',
  'runtime/locale.ts',
  'runtime/plugin-service.ts',
  'runtime/session-api.ts',
  'runtime/snapshot.ts',
  'runtime/workers.ts',
]

// Only agentkeeperd opens the database. The desktop reaching it, even
// indirectly, would make a second writer.
const DESKTOP_ENTRY = 'index.ts'
const RUNTIME_ONLY = new Set(['agent.ts', 'runtime/handlers.ts', 'runtime/daemon-services.ts', 'runtime/plugin-service.ts'])
const runtimeOnly = (_specifier: string, resolved: string | null) =>
  resolved !== null && (resolved.startsWith('db/') || RUNTIME_ONLY.has(resolved))

// No direct Electron import, but they still reach Electron through a
// dependency listed in docs/plans/headless-runtime.md.
const DIRECT_ONLY_MODULES = [
  'mobile-server.ts',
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

function chainTo(root: string, isTarget: (specifier: string, resolved: string | null) => boolean): string[] | null {
  const parent = new Map<string, string | null>([[root, null]])
  const queue = [root]
  while (queue.length) {
    const file = queue.shift()!
    for (const specifier of specifiers(file)) {
      const next = resolveLocal(file, specifier)
      if (isTarget(specifier, next)) {
        const chain = [next ?? specifier, file]
        for (let at = parent.get(file); at; at = parent.get(at)) chain.push(at)
        return chain.reverse()
      }
      if (next && !parent.has(next)) {
        parent.set(next, file)
        queue.push(next)
      }
    }
  }
  return null
}

const electronChain = (root: string) => chainTo(root, (specifier) => isElectron(specifier))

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

describe('the desktop process does not load runtime-only modules', () => {
  it('index.ts never reaches the database or session core', () => {
    expect(chainTo(DESKTOP_ENTRY, runtimeOnly)).toBeNull()
  })

  it('sees a runtime-only import when one exists', () => {
    expect(chainTo('runtime/daemon.ts', runtimeOnly)).not.toBeNull()
  })
})
