import fs from 'node:fs'
import path from 'node:path'
import type { HarnessMaintenanceDescriptor } from '@agentkeeper/core'
import type { HarnessInstallSource } from '../../shared/ipc-contract'
import { t } from '../translate'

export type LatestLookup =
  | { kind: 'npm'; pkg: string }
  | { kind: 'self' }
  | { kind: 'brew'; brew: string; name: string; cask: boolean }
  | { kind: 'none' }

export interface InstallPlan {
  source: HarnessInstallSource
  /** Null when AgentKeeper must not run the update itself. */
  executable: string | null
  args: string[]
  env?: Record<string, string>
  /** Shell form for display; null when the install's owner is unknown. */
  command: string | null
  latest: LatestLookup
}

const VERSION_PATTERN = /(?<![\w.])v?(\d+(?:\.\d+)+(?:-[0-9A-Za-z.]+)?)/

export function parseVersion(text: string): string | null {
  return VERSION_PATTERN.exec(text)?.[1] ?? null
}

/** Numeric dotted compare; a release outranks its own prerelease. Date-stamped
 *  versions (Cursor's 2026.11.19-abc) order correctly by their numeric part. */
export function compareVersions(a: string, b: string): number {
  const [coreA, preA] = splitVersion(a)
  const [coreB, preB] = splitVersion(b)
  for (let i = 0; i < Math.max(coreA.length, coreB.length); i++) {
    const diff = (coreA[i] ?? 0) - (coreB[i] ?? 0)
    if (diff !== 0) return Math.sign(diff)
  }
  if (preA === preB) return 0
  if (preA === null) return 1
  if (preB === null) return -1
  return preA < preB ? -1 : 1
}

function splitVersion(version: string): [number[], string | null] {
  const clean = version.replace(/^v/, '')
  const dash = clean.indexOf('-')
  const core = dash === -1 ? clean : clean.slice(0, dash)
  return [core.split('.').map((part) => Number.parseInt(part, 10) || 0), dash === -1 ? null : clean.slice(dash + 1)]
}

function shellWord(word: string): string {
  return /^[\w./:@=+-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`
}

export function shellCommand(executable: string, args: string[]): string {
  return [shellWord(executable), ...args.map(shellWord)].join(' ')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const HOMEBREW_KEG = /^(.*)\/(cellar|caskroom)\/([^/]+)\/[^/]+\//i

export interface DetectDeps {
  findExecutable(name: string): string | null
  exists(file: string): boolean
}

export const defaultDetectDeps = (findExecutable: (name: string) => string | null): DetectDeps => ({
  findExecutable,
  exists: (file) => fs.existsSync(file),
})

/** Who owns the install at `realPath`, and how to update it. The order matters
 *  only for overlapping layouts: a CLI's own updater knows its install best,
 *  and npm globals living under a Homebrew prefix still belong to npm. */
export function detectInstall(
  realPath: string,
  binary: string,
  maintenance: HarnessMaintenanceDescriptor,
  deps: DetectDeps,
): InstallPlan {
  const slashPath = realPath.replaceAll('\\', '/')
  const fallbackLatest: LatestLookup = maintenance.npmPackage ? { kind: 'npm', pkg: maintenance.npmPackage } : { kind: 'none' }

  const self = maintenance.selfUpdate
  if (self?.owns(slashPath)) {
    return {
      source: 'self',
      executable: binary,
      args: self.args,
      env: self.env?.(slashPath),
      command: shellCommand(path.basename(binary), self.args),
      latest: maintenance.latestSelfVersion ? { kind: 'self' } : fallbackLatest,
    }
  }

  const pkg = maintenance.npmPackage
  if (pkg && new RegExp(`/node_modules/${escapeRegExp(pkg)}[^/]*/`).test(slashPath)) { // i18n-ignore: regex
    const spec = `${pkg}@latest`
    if (slashPath.includes('/.bun/install/global/')) {
      return packageManagerPlan('bun', ['add', '-g', spec], deps.findExecutable('bun'), pkg)
    }
    if (/\/pnpm\/global\//i.test(slashPath)) {
      return packageManagerPlan('pnpm', ['add', '-g', spec], deps.findExecutable('pnpm'), pkg)
    }
    const marker = slashPath.includes('/lib/node_modules/') ? '/lib/node_modules/' : '/node_modules/'
    const prefix = slashPath.slice(0, slashPath.indexOf(marker)) || '/'
    const prefixNpm = [path.join(prefix, 'bin', 'npm'), path.join(prefix, 'npm.cmd')].find(deps.exists)
    return packageManagerPlan('npm', ['install', '-g', '--prefix', prefix, spec], prefixNpm ?? deps.findExecutable('npm'), pkg)
  }

  const keg = HOMEBREW_KEG.exec(slashPath)
  if (keg) {
    const [, prefix, kind, name] = keg as unknown as [string, string, string, string]
    const cask = kind.toLowerCase() === 'caskroom'
    const kegBrew = path.join(prefix, 'bin', 'brew')
    const brew = deps.exists(kegBrew) ? kegBrew : deps.findExecutable('brew')
    const args = cask ? ['upgrade', '--cask', name] : ['upgrade', name]
    return {
      source: 'homebrew',
      executable: brew,
      args,
      command: shellCommand('brew', args),
      latest: brew ? { kind: 'brew', brew, name, cask } : fallbackLatest,
    }
  }

  return { source: 'unknown', executable: null, args: [], command: null, latest: fallbackLatest }
}

function packageManagerPlan(source: 'npm' | 'pnpm' | 'bun', args: string[], executable: string | null, pkg: string): InstallPlan {
  return { source, executable, args, command: shellCommand(source, args), latest: { kind: 'npm', pkg } }
}

export function latestLookupKey(lookup: LatestLookup, harnessId: string): string {
  switch (lookup.kind) {
    case 'npm': return `npm:${lookup.pkg}`
    case 'brew': return `brew:${lookup.brew}:${lookup.cask ? 'cask' : 'formula'}:${lookup.name}`
    case 'self': return `self:${harnessId}`
    case 'none': return `none:${harnessId}`
  }
}

export function parseBrewLatest(infoJson: string, cask: boolean): string | null {
  try {
    const info = JSON.parse(infoJson) as {
      formulae?: Array<{ versions?: { stable?: string } }>
      casks?: Array<{ version?: string }>
    }
    const raw = cask ? info.casks?.[0]?.version?.split(',')[0] : info.formulae?.[0]?.versions?.stable
    return raw && raw !== 'latest' ? raw : null
  } catch {
    return null
  }
}

export async function fetchNpmLatest(pkg: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(`https://registry.npmjs.org/${pkg.replace('/', '%2F')}/latest`, {
    headers: { accept: 'application/json' },
    signal: signal ?? AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error(t('errors.maintenance.npmRegistryAnsweredFor', { status: response.status, pkg }))
  const body = await response.json() as { version?: unknown }
  if (typeof body.version !== 'string') throw new Error(t('errors.maintenance.npmRegistryReturnedNoVersionFor', { pkg }))
  return body.version
}
