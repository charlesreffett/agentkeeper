import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { runtimePaths } from './runtime/environment'
import { localizeManifest, pluginLocaleChain, type PluginCatalog, type PluginManifest } from '@agentkeeper/sdk'
import { readPluginArchiveFile } from './plugin-archive.js'
import { getI18nState } from './i18n.js'

const CATALOG_BYTES = 512 * 1024

/**
 * Only plain display strings are kept: the host reads these catalogs for
 * manifest labels, and the same limits as manifest display strings apply.
 */
export function parseManifestCatalog(data: string): PluginCatalog {
  let parsed: unknown
  try { parsed = JSON.parse(data) } catch { return {} }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const catalog: Record<string, string> = Object.create(null)
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'string' && value.length <= 2_048 && !/[\u0000-\u001f\u007f]/.test(value)) catalog[key] = value
  }
  return catalog
}

async function readCatalogs(read: (relativePath: string) => Promise<string | null>, language: string): Promise<PluginCatalog[]> {
  const catalogs: PluginCatalog[] = []
  for (const tag of pluginLocaleChain(language)) {
    const data = await read(`l10n/${tag}.json`).catch(() => null)
    if (data !== null) catalogs.push(parseManifestCatalog(data))
  }
  return catalogs
}

function currentLanguage(): string {
  return getI18nState().locale
}

export function installedPluginRoot(manifest: Pick<PluginManifest, 'id' | 'version'>, devPath: string | null): string {
  return devPath ?? path.join(runtimePaths().userData, 'plugins', 'installed', `${manifest.id}@${manifest.version}`)
}

/** Resolves `%key%` manifest strings from an unpacked or installed plugin directory. */
export async function localizeManifestFromDirectory(manifest: PluginManifest, root: string, language = currentLanguage()): Promise<PluginManifest> {
  const catalogs = await readCatalogs(async (relativePath) => {
    const file = path.join(root, relativePath)
    const stat = await fsp.lstat(file)
    if (!stat.isFile() || stat.size > CATALOG_BYTES) return null
    return fsp.readFile(file, 'utf8')
  }, language)
  return catalogs.length ? localizeManifest(manifest, catalogs) : manifest
}

/** Resolves `%key%` manifest strings for an install preview, straight from the `.akp`. */
export async function localizeManifestFromArchive(manifest: PluginManifest, archivePath: string, language = currentLanguage()): Promise<PluginManifest> {
  const catalogs = await readCatalogs(
    async relativePath => (await readPluginArchiveFile(archivePath, relativePath, CATALOG_BYTES)).toString('utf8'),
    language,
  )
  return catalogs.length ? localizeManifest(manifest, catalogs) : manifest
}
