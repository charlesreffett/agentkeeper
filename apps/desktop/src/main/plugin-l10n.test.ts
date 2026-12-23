import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PluginManifest } from '@agentkeeper/sdk'

vi.mock('./runtime/environment', () => ({ runtimePaths: () => ({ userData: tmpdir(), temp: tmpdir() }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))
vi.mock('./i18n.js', () => ({ getI18nState: () => ({ locale: 'en' }) }))

const { localizeManifestFromDirectory, parseManifestCatalog } = await import('./plugin-l10n')

const manifest = {
  description: '%manifest.description%',
  contributes: { routes: [], navigation: [{ id: 'nav', label: '%manifest.navigation%', route: 'r' }], settings: [] },
} as unknown as PluginManifest

function pluginDir(catalogs: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'ak-plugin-l10n-'))
  mkdirSync(join(root, 'l10n'))
  for (const [tag, catalog] of Object.entries(catalogs)) writeFileSync(join(root, 'l10n', `${tag}.json`), JSON.stringify(catalog))
  return root
}

describe('plugin manifest localization', () => {
  it('follows variant → base → English and keeps unknown keys literal', async () => {
    const root = pluginDir({
      en: { 'manifest.description': 'Work items', 'manifest.navigation': 'Board' },
      fr: { 'manifest.description': 'Éléments de travail' },
      'fr-CA': {},
    })
    const localized = await localizeManifestFromDirectory(manifest, root, 'fr-CA')
    expect(localized.description).toBe('Éléments de travail')
    expect(localized.contributes!.navigation[0]!.label).toBe('Board')
    expect((await localizeManifestFromDirectory(manifest, pluginDir({}), 'fr')).description).toBe('%manifest.description%')
  })

  it('keeps only plain display strings from untrusted catalogs', () => {
    expect(parseManifestCatalog(JSON.stringify({ ok: 'Fine', control: 'Bad\u0007', plural: { other: 'x' }, long: 'x'.repeat(3000) }))).toEqual({ ok: 'Fine' })
    expect(parseManifestCatalog('not json')).toEqual({})
    expect(parseManifestCatalog('[]')).toEqual({})
  })
})
