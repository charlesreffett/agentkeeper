import { describe, expect, it } from 'vitest'
import { PluginManifestSchema } from '@agentkeeper/sdk'
import { pluginMachine, pluginSettingsPage, pluginSetupGaps } from './pluginSetup'

const manifest = PluginManifestSchema.parse({
  schema_version: 1, id: 'tracker', name: 'Tracker', version: '1.0.0', entry: 'index.js', permissions: ['secrets', 'ui'],
  renderer: { entry: 'renderer.js', views: ['main'] },
  contributes: { routes: [{ id: 'setup', path: 'connection/setup', view: 'main' }], settings: [{ id: 's', label: 'Tracker', route: 'setup' }] },
  settings_schema: {
    type: 'object', required: ['url', 'token'],
    properties: { url: { type: 'string', title: 'Site URL' }, token: { type: 'string', kind: 'secret', title: 'Token' }, extra: { type: 'string', kind: 'secret' } },
  },
})

describe('plugin setup', () => {
  it('names what is missing and tells optional secrets apart', () => {
    expect(pluginSetupGaps({ manifest, setup: { missingSettings: ['url'], secrets: { token: false, extra: false }, signInFailed: true } }))
      .toEqual({ required: ['Site URL', 'Token'], optional: ['extra'], signInFailed: false })
    expect(pluginSetupGaps({ manifest, setup: { missingSettings: [], secrets: { token: true, extra: true }, signInFailed: true } }))
      .toEqual({ required: [], optional: [], signInFailed: true })
  })

  it('stays quiet when nothing is missing, unknown, or not installed', () => {
    expect(pluginSetupGaps({ manifest, setup: { missingSettings: [], secrets: { token: true }, signInFailed: false } })).toBeNull()
    expect(pluginSetupGaps({ manifest })).toBeNull()
  })

  it('links to the settings page of one machine', () => {
    expect(pluginSettingsPage({ id: 'tracker', enabled: true, manifest }, 'rt-1a2b3c4d')).toBe('/plugin/tracker/settings/connection/setup?machine=rt-1a2b3c4d')
    expect(pluginSettingsPage({ id: 'tracker', enabled: false, manifest }, 'rt-1a2b3c4d')).toBeNull()
    expect(pluginMachine({ placement: 'client' }, 'rt-1a2b3c4d')).toBe('local')
    expect(pluginMachine({ placement: 'both' }, 'rt-1a2b3c4d')).toBe('rt-1a2b3c4d')
  })
})
