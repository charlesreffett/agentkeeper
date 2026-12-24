import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { PluginManifestSchema, type PluginManifest } from '@agentkeeper/sdk'
import { localizeManifestFromArchive } from './plugin-l10n.js'
import { sha256File, stageLocalArchive, type StagedArchive } from './plugin-packages.js'
import { InternalError } from './translate'

interface LibraryEntry { manifest: PluginManifest; sha256: string }

/**
 * Packages of runtime-placed plugins the user installed from this desktop.
 * They let it offer the same plugin to another runtime that lacks it, without
 * needing the original file or download again. Nothing here is executed.
 */
export class PluginLibrary {
  constructor(private readonly directory: () => string) {}

  private folder(pluginId: string): string {
    return path.join(this.directory(), pluginId)
  }

  async save(staged: StagedArchive, manifest: PluginManifest): Promise<void> {
    const folder = this.folder(manifest.id)
    const incoming = `${folder}.incoming`
    await fsp.rm(incoming, { recursive: true, force: true })
    await fsp.mkdir(incoming, { recursive: true, mode: 0o700 })
    await fsp.copyFile(staged.path, path.join(incoming, 'package.akp'))
    await fsp.writeFile(path.join(incoming, 'entry.json'), JSON.stringify({ manifest, sha256: staged.sha256 } satisfies LibraryEntry), { mode: 0o600 })
    await fsp.rm(folder, { recursive: true, force: true })
    await fsp.rename(incoming, folder)
  }

  async remove(pluginId: string): Promise<void> {
    await fsp.rm(this.folder(pluginId), { recursive: true, force: true })
  }

  private read(pluginId: string): LibraryEntry | null {
    try {
      const entry = JSON.parse(fs.readFileSync(path.join(this.folder(pluginId), 'entry.json'), 'utf8')) as LibraryEntry
      const manifest = PluginManifestSchema.safeParse(entry.manifest)
      return manifest.success && manifest.data.id === pluginId && typeof entry.sha256 === 'string' ? { manifest: manifest.data, sha256: entry.sha256 } : null
    } catch {
      return null
    }
  }

  get(pluginId: string): PluginManifest | null {
    return this.read(pluginId)?.manifest ?? null
  }

  list(): PluginManifest[] {
    let names: string[]
    try { names = fs.readdirSync(this.directory()) } catch { return [] }
    return names.flatMap((name) => this.get(name) ?? [])
  }

  localize(manifest: PluginManifest, language: string): Promise<PluginManifest> {
    return localizeManifestFromArchive(manifest, path.join(this.folder(manifest.id), 'package.akp'), language).catch(() => manifest)
  }

  /** A private copy to install from, checked against the digest recorded when it was saved. */
  async stage(pluginId: string): Promise<StagedArchive> {
    const entry = this.read(pluginId)
    if (!entry) throw new InternalError(`No stored package for plugin ${pluginId}`)
    const staged = await stageLocalArchive(path.join(this.folder(pluginId), 'package.akp'))
    if (staged.sha256 !== entry.sha256 || await sha256File(staged.path) !== entry.sha256) {
      await fsp.rm(staged.dir, { recursive: true, force: true })
      throw new InternalError(`The stored package for plugin ${pluginId} has changed`)
    }
    return staged
  }
}
