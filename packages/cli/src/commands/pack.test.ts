import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PluginManifest } from '@agentkeeper/sdk'
import { collectPackageFiles, requireManifestStrings, requirePackagedFile, versionFloorWarning } from './pack.js'

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'agentkeeper-pack-'))
  mkdirSync(join(root, 'dist'))
  mkdirSync(join(root, 'src'))
  mkdirSync(join(root, 'renderer'))
  mkdirSync(join(root, 'node_modules'))
  writeFileSync(join(root, 'manifest.json'), '{}')
  writeFileSync(join(root, 'package.json'), '{}')
  writeFileSync(join(root, 'dist', 'index.js'), 'export default {}')
  writeFileSync(join(root, 'dist', 'renderer.js'), '(() => {})()')
  writeFileSync(join(root, 'dist', 'index.js.map'), '{}')
  writeFileSync(join(root, 'src', 'index.ts'), 'export default {}')
  writeFileSync(join(root, 'renderer', 'index.ts'), '')
  writeFileSync(join(root, 'node_modules', 'dependency.js'), '')
  writeFileSync(join(root, 'plugin.akp'), '')
  writeFileSync(join(root, 'tsconfig.json'), '{}')
  mkdirSync(join(root, 'l10n'))
  writeFileSync(join(root, 'l10n', 'en.json'), JSON.stringify({ 'manifest.description': 'Does things' }))
  return root
}

describe('plugin packaging', () => {
  it('includes only runtime package files', () => {
    expect(collectPackageFiles(fixture())).toEqual([
      'dist/index.js',
      'dist/renderer.js',
      'l10n/en.json',
      'manifest.json',
      'package.json',
    ])
  })

  it('requires built entries inside the plugin directory', () => {
    const root = fixture()
    expect(() => requirePackagedFile(root, 'dist/index.js', 'Plugin entry')).not.toThrow()
    expect(() => requirePackagedFile(root, 'dist/missing.js', 'Plugin entry')).toThrow(/Build the plugin/)
    expect(() => requirePackagedFile(root, '../outside.js', 'Plugin entry')).toThrow(/inside the plugin directory/)
  })

  it('requires every %key% manifest string in l10n/en.json', () => {
    const root = fixture()
    const manifest = (description: string, label: string) => ({ description, contributes: { routes: [], navigation: [{ id: 'n', label, route: 'r' }], settings: [] } }) as unknown as PluginManifest
    expect(() => requireManifestStrings(root, manifest('%manifest.description%', 'Literal'))).not.toThrow()
    expect(() => requireManifestStrings(root, manifest('%manifest.description%', '%manifest.nav%'))).toThrow(/manifest\.nav/)
  })

  it('asks for a version floor when a newer manifest field is declared', () => {
    const manifest = { backend_placement: 'runtime' } as PluginManifest
    expect(versionFloorWarning(manifest)).toContain('min_app_version')
    expect(versionFloorWarning({ ...manifest, min_app_version: '0.11.0' })).toBeNull()
    expect(versionFloorWarning({} as PluginManifest)).toBeNull()
    const settings = (kind?: 'secret') => ({ settings_schema: { type: 'object', properties: { token: { type: 'string', ...(kind ? { kind } : {}) } } } }) as unknown as PluginManifest
    expect(versionFloorWarning(settings('secret'))).toContain('kind of a setting')
    expect(versionFloorWarning(settings())).toBeNull()
  })
})
