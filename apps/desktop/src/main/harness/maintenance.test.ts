import { describe, expect, it } from 'vitest'
import type { HarnessMaintenanceDescriptor } from '@agentkeeper/core'
import { compareVersions, detectInstall, parseBrewLatest, parseVersion, type DetectDeps } from './maintenance'
import { codexStandaloneHome } from './codex'
import { grokLatestFromCheck } from './acp'

const deps = (executables: Record<string, string> = {}, files: string[] = []): DetectDeps => ({
  findExecutable: (name) => executables[name] ?? null,
  exists: (file) => files.includes(file),
})

const claude: HarnessMaintenanceDescriptor = {
  binary: () => '/Users/me/.local/bin/claude',
  npmPackage: '@anthropic-ai/claude-code',
  selfUpdate: { args: ['update'], owns: (p) => /\/\.local\/share\/claude\/|\/claude\/versions\//i.test(p) },
  latestSelfVersion: async () => '9.9.9',
}

describe('parseVersion', () => {
  it.each([
    ['2.1.341 (Claude Code)', '2.1.341'],
    ['codex-cli 0.175.0', '0.175.0'],
    ['grok 1.0.106 (f5c6f2a85b5a) [stable]', '1.0.106'],
    ['2026.11.19-f005e9d', '2026.11.19-f005e9d'],
    ['v1.19.6\n', '1.19.6'],
    ['no version here', null],
  ])('%s → %s', (input, expected) => {
    expect(parseVersion(input)).toBe(expected)
  })
})

describe('compareVersions', () => {
  it('orders numerically, not lexically', () => {
    expect(compareVersions('0.177.3', '0.175.0')).toBe(1)
    expect(compareVersions('2.1.10', '2.1.9')).toBe(1)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
  })
  it('ranks a release above its prerelease', () => {
    expect(compareVersions('1.2.0', '1.2.0-alpha.1')).toBe(1)
    expect(compareVersions('1.2.0-alpha.1', '1.2.0-alpha.2')).toBe(-1)
  })
  it('treats a stable channel behind the installed version as not newer', () => {
    expect(compareVersions('2.1.332', '2.1.341')).toBe(-1)
  })
})

describe('detectInstall', () => {
  it('uses the native updater for a versioned native install', () => {
    const plan = detectInstall('/Users/me/.local/share/claude/versions/2.1.341', '/Users/me/.local/bin/claude', claude, deps())
    expect(plan).toMatchObject({ source: 'self', executable: '/Users/me/.local/bin/claude', args: ['update'], command: 'claude update', latest: { kind: 'self' } })
  })

  it('updates npm globals through the prefix that owns them', () => {
    const plan = detectInstall(
      '/Users/me/.node_modules/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      '/Users/me/.node_modules/bin/claude',
      claude,
      deps({}, ['/Users/me/.node_modules/bin/npm']),
    )
    expect(plan).toMatchObject({
      source: 'npm',
      executable: '/Users/me/.node_modules/bin/npm',
      args: ['install', '-g', '--prefix', '/Users/me/.node_modules', '@anthropic-ai/claude-code@latest'],
      latest: { kind: 'npm', pkg: '@anthropic-ai/claude-code' },
    })
  })

  it('recognizes platform packages that share the npm package prefix', () => {
    const plan = detectInstall('/opt/homebrew/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/codex', '/opt/homebrew/bin/codex', { binary: () => null, npmPackage: '@openai/codex' }, deps({ npm: '/opt/homebrew/bin/npm' }))
    expect(plan.source).toBe('npm')
    expect(plan.args).toContain('/opt/homebrew')
  })

  it('detects pnpm and bun globals', () => {
    const pnpm = detectInstall('/Users/me/Library/pnpm/global/5/.pnpm/opencode-ai@1.0.0/node_modules/opencode-ai/bin/opencode', '/x', { binary: () => null, npmPackage: 'opencode-ai' }, deps({ pnpm: '/usr/local/bin/pnpm' }))
    expect(pnpm).toMatchObject({ source: 'pnpm', executable: '/usr/local/bin/pnpm', args: ['add', '-g', 'opencode-ai@latest'] })
    const bun = detectInstall('/Users/me/.bun/install/global/node_modules/opencode-ai/bin/opencode', '/x', { binary: () => null, npmPackage: 'opencode-ai' }, deps())
    expect(bun).toMatchObject({ source: 'bun', executable: null, command: 'bun add -g opencode-ai@latest' })
  })

  it('upgrades Homebrew casks and formulae with the keg prefix brew', () => {
    const cask = detectInstall('/opt/homebrew/Caskroom/claude-code/2.1.0/claude', '/opt/homebrew/bin/claude', claude, deps({}, ['/opt/homebrew/bin/brew']))
    expect(cask).toMatchObject({ source: 'homebrew', executable: '/opt/homebrew/bin/brew', args: ['upgrade', '--cask', 'claude-code'], latest: { kind: 'brew', cask: true, name: 'claude-code' } })
    const formula = detectInstall('/usr/local/Cellar/opencode/1.0.0/bin/opencode', '/usr/local/bin/opencode', { binary: () => null }, deps({ brew: '/usr/local/bin/brew' }))
    expect(formula).toMatchObject({ args: ['upgrade', 'opencode'], executable: '/usr/local/bin/brew' })
  })

  it('leaves unrecognized installs manual but still checks npm for news', () => {
    const plan = detectInstall('/Users/me/.local/bin/claude', '/Users/me/.local/bin/claude', claude, deps())
    expect(plan).toMatchObject({ source: 'unknown', executable: null, command: null, latest: { kind: 'npm' } })
  })

  it('normalizes Windows paths before matching', () => {
    const plan = detectInstall('C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js', 'C:\\x', { binary: () => null, npmPackage: '@openai/codex' }, deps({ npm: 'C:\\npm.cmd' }))
    expect(plan.source).toBe('npm')
    expect(plan.args).toContain('C:/Users/me/AppData/Roaming/npm')
  })
})

describe('adapter helpers', () => {
  it('finds the Codex home that owns a standalone install', () => {
    expect(codexStandaloneHome('/Users/me/.codex/packages/standalone/releases/0.175.0-aarch64-apple-darwin/bin/codex')).toBe('/Users/me/.codex')
    expect(codexStandaloneHome('/opt/homebrew/bin/codex')).toBeNull()
  })

  it('reads the latest Grok release from its check output', () => {
    expect(grokLatestFromCheck('{"currentVersion":"1.0.106","latestVersion":"1.0.107","updateAvailable":true}')).toBe('1.0.107')
    expect(grokLatestFromCheck('not json')).toBeNull()
  })

  it('parses brew info for formulae and casks', () => {
    expect(parseBrewLatest('{"formulae":[{"versions":{"stable":"1.2.3"}}]}', false)).toBe('1.2.3')
    expect(parseBrewLatest('{"casks":[{"version":"2.1.0,abc"}]}', true)).toBe('2.1.0')
    expect(parseBrewLatest('{"casks":[{"version":"latest"}]}', true)).toBeNull()
  })
})
