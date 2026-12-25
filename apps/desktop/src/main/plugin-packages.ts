import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { PluginManifestSchema, type PluginManifest, type PluginPermission } from '@agentkeeper/sdk'
import { readPluginArchiveFile } from './plugin-archive.js'
import { t } from './translate'

export const MAX_AKP_BYTES = 200 * 1024 * 1024

export interface PluginAuthority {
  permissions: PluginPermission[]
  networkHosts: string[]
  environmentVariables: string[]
}

export interface StagedArchive {
  dir: string
  path: string
  sha256: string
}

function sortedUnique<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort()
}

export function pluginAuthority(manifest: PluginManifest): PluginAuthority {
  return {
    permissions: sortedUnique(manifest.permissions),
    networkHosts: sortedUnique(manifest.network?.hosts ?? []),
    environmentVariables: sortedUnique(manifest.environment?.variables ?? []),
  }
}

export function authorityExpansion(granted: PluginAuthority, requested: PluginAuthority): PluginAuthority {
  return {
    permissions: requested.permissions.filter(value => !granted.permissions.includes(value)),
    networkHosts: requested.networkHosts.filter(value => !granted.networkHosts.includes(value)),
    environmentVariables: requested.environmentVariables.filter(value => !granted.environmentVariables.includes(value)),
  }
}

export function hasAuthorityExpansion(expansion: PluginAuthority): boolean {
  return expansion.permissions.length > 0
    || expansion.networkHosts.length > 0
    || expansion.environmentVariables.length > 0
}

export function parseAuthority(value: string): PluginAuthority {
  try {
    const parsed = JSON.parse(value) as Partial<PluginAuthority>
    return {
      permissions: sortedUnique(Array.isArray(parsed.permissions)
        ? parsed.permissions.filter((item): item is PluginPermission => typeof item === 'string')
        : []),
      networkHosts: sortedUnique(Array.isArray(parsed.networkHosts)
        ? parsed.networkHosts.filter((item): item is string => typeof item === 'string')
        : []),
      environmentVariables: sortedUnique(Array.isArray(parsed.environmentVariables)
        ? parsed.environmentVariables.filter((item): item is string => typeof item === 'string')
        : []),
    }
  } catch {
    return { permissions: [], networkHosts: [], environmentVariables: [] }
  }
}

export function assertHttpsUrl(value: string, label: string): URL {
  let url: URL
  try { url = new URL(value) } catch { throw new Error(t('errors.pluginManager.mustBeAValidUrl', { label })) }
  if (url.protocol !== 'https:') throw new Error(t('errors.pluginManager.mustUseHttps', { label }))
  if (url.username || url.password) throw new Error(t('errors.pluginManager.mustNotContainCredentials', { label }))
  return url
}

export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const s = fs.createReadStream(filePath)
    s.on('error', reject)
    s.on('data', (chunk) => hash.update(chunk))
    s.on('end', () => resolve(hash.digest('hex')))
  })
}

export async function createStagingArea(): Promise<{ dir: string; archivePath: string }> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-plugin-'))
  await fsp.chmod(dir, 0o700)
  return { dir, archivePath: path.join(dir, 'package.akp') }
}

export async function stageLocalArchive(sourcePath: string): Promise<StagedArchive> {
  const { dir, archivePath } = await createStagingArea()
  const hash = crypto.createHash('sha256')
  let source: fsp.FileHandle | undefined
  let destination: fsp.FileHandle | undefined
  try {
    source = await fsp.open(sourcePath, 'r')
    const stat = await source.stat()
    if (!stat.isFile()) throw new Error(t('errors.pluginManager.pluginPackageMustBeARegular'))
    if (stat.size > MAX_AKP_BYTES) throw new Error(t('errors.pluginManager.pluginPackageExceedsThe200Mib'))
    destination = await fsp.open(archivePath, 'wx', 0o600)
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    let position = 0
    while (true) {
      const { bytesRead } = await source.read(buffer, 0, buffer.length, position)
      if (bytesRead === 0) break
      position += bytesRead
      if (position > MAX_AKP_BYTES) throw new Error(t('errors.pluginManager.pluginPackageExceedsThe200Mib'))
      const chunk = buffer.subarray(0, bytesRead)
      hash.update(chunk)
      await destination.write(chunk)
    }
    await destination.sync()
    return { dir, path: archivePath, sha256: hash.digest('hex') }
  } catch (error) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
    throw error
  } finally {
    await source?.close().catch(() => {})
    await destination?.close().catch(() => {})
  }
}

export async function downloadToTmp(urlValue: string): Promise<StagedArchive> {
  const url = assertHttpsUrl(urlValue, t('errors.pluginManager.packageUrl'))
  const { dir, archivePath } = await createStagingArea()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30_000)
  let destination: fsp.FileHandle | undefined
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'error' })
    if (!res.ok) throw new Error(t('errors.pluginManager.downloadFailed', { status: res.status, url }))
    const declaredLength = Number(res.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AKP_BYTES) {
      throw new Error(t('errors.pluginManager.pluginPackageExceedsThe200Mib'))
    }
    if (!res.body) throw new Error(t('errors.pluginManager.pluginPackageDownloadReturnedNoBody'))

    destination = await fsp.open(archivePath, 'wx', 0o600)
    const hash = crypto.createHash('sha256')
    const reader = res.body.getReader()
    let received = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > MAX_AKP_BYTES) {
        controller.abort()
        throw new Error(t('errors.pluginManager.pluginPackageExceedsThe200Mib'))
      }
      const chunk = Buffer.from(value)
      hash.update(chunk)
      await destination.write(chunk)
    }
    await destination.sync()
    return { dir, path: archivePath, sha256: hash.digest('hex') }
  } catch (error) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
    throw error
  } finally {
    clearTimeout(timeout)
    await destination?.close().catch(() => {})
  }
}

export async function readArchiveManifest(archivePath: string): Promise<PluginManifest> {
  const manifestData = await readPluginArchiveFile(archivePath, 'manifest.json', 1024 * 1024)
  const raw = JSON.parse(manifestData.toString('utf8')) as unknown
  const result = PluginManifestSchema.safeParse(raw)
  if (!result.success) throw new Error(t('errors.pluginManager.invalidManifest', { detail: JSON.stringify(result.error.flatten()) }))
  return result.data
}

