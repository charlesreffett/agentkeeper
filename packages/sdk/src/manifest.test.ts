import { describe, expect, it } from 'vitest'
import { isNetworkOriginAllowed, pluginBackendPlacement, pluginSettingKind, PluginManifestSchema, satisfiesMinimumAppVersion, UpdateManifestSchema } from './manifest'

describe('plugin manifests', () => {
  it('uses min_app_version as the host compatibility contract', () => {
    expect(satisfiesMinimumAppVersion('1.4.0')).toBe(true)
    expect(satisfiesMinimumAppVersion('1.4.0', '1.3.0')).toBe(true)
    expect(satisfiesMinimumAppVersion('1.4.0', '1.4.0')).toBe(true)
    expect(satisfiesMinimumAppVersion('1.4.0', '1.5.0')).toBe(false)
    expect(satisfiesMinimumAppVersion('development', '1.0.0')).toBe(false)
  })

  it('accepts project-aware UI contributions', () => {
    const result = PluginManifestSchema.parse({
      schema_version: 1,
      id: 'example',
      name: 'Example',
      version: '1.0.0',
      entry: 'dist/index.js',
      permissions: ['commands', 'projects', 'ui'],
      renderer: { entry: 'dist/renderer.js', views: ['dashboard'] },
      contributes: {
        navigation: [{ id: 'example', label: 'Example', route: 'dashboard' }],
        routes: [{ id: 'dashboard', path: 'dashboard', view: 'dashboard' }],
      },
    })
    expect(result.permissions).toContain('projects')
    expect(result.contributes?.routes[0]?.view).toBe('dashboard')
  })

  it('rejects routes that can escape the plugin namespace', () => {
    const result = PluginManifestSchema.safeParse({
      schema_version: 1,
      id: 'example',
      name: 'Example',
      version: '1.0.0',
      entry: 'dist/index.js',
      renderer: { entry: 'dist/renderer.js', views: ['dashboard'] },
      contributes: { routes: [{ id: 'bad', path: '../settings', view: 'dashboard' }] },
    })
    expect(result.success).toBe(false)
  })

  it('rejects unsafe identities and package entry paths', () => {
    const base = {
      schema_version: 1,
      name: 'Unsafe',
      version: '1.0.0',
      entry: 'dist/index.js',
    }
    expect(PluginManifestSchema.safeParse({ ...base, id: '../../escape' }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, id: 'safe', version: '1.0.0../../escape' }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, id: 'safe', entry: '../outside.js' }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, id: 'safe', entry: '/tmp/outside.js' }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({
      ...base,
      id: 'safe',
      renderer: { entry: '..\\outside.js', views: ['main'] },
    }).success).toBe(false)
  })

  it('validates a release update feed', () => {
    expect(UpdateManifestSchema.parse({
      id: 'example',
      releases: [{
        version: '1.2.0',
        url: 'https://example.com/example-1.2.0.akp',
        sha256: 'a'.repeat(64),
      }],
    }).releases).toHaveLength(1)
  })

  it('requires HTTPS for update feeds and release packages', () => {
    const base = {
      schema_version: 1 as const,
      id: 'example',
      name: 'Example',
      version: '1.0.0',
      entry: 'dist/index.js',
      permissions: [],
    }
    expect(PluginManifestSchema.safeParse({ ...base, update_url: 'http://example.com/feed.json' }).success).toBe(false)
    expect(UpdateManifestSchema.safeParse({
      id: 'example',
      releases: [{ version: '1.1.0', url: 'http://example.com/plugin.akp', sha256: 'a'.repeat(64) }],
    }).success).toBe(false)
  })

  it('requires explicit canonical origin grants for network access', () => {
    const base = {
      schema_version: 1 as const,
      id: 'example',
      name: 'Example',
      version: '1.0.0',
      entry: 'dist/index.js',
    }
    expect(PluginManifestSchema.safeParse({
      ...base,
      permissions: ['network'],
      network: { hosts: ['https://api.example.com', 'https://*.example.org:8443'] },
    }).success).toBe(true)
    expect(PluginManifestSchema.safeParse({ ...base, permissions: ['network'] }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, permissions: [], network: { hosts: ['https://example.com'] } }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, permissions: ['network'], network: { hosts: ['example.com'] } }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, permissions: ['network'], network: { hosts: ['http://example.com'] } }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({ ...base, permissions: ['network'], network: { hosts: ['http://localhost:3000'] } }).success).toBe(true)
  })

  it('matches network grants by scheme, hostname, and port', () => {
    const patterns = ['https://*.example.com', 'http://localhost:3000']
    expect(isNetworkOriginAllowed(patterns, 'https://api.example.com/resource')).toBe(true)
    expect(isNetworkOriginAllowed(patterns, 'https://example.com/resource')).toBe(true)
    expect(isNetworkOriginAllowed(patterns, 'https://api.example.com:8443/resource')).toBe(false)
    expect(isNetworkOriginAllowed(patterns, 'http://api.example.com/resource')).toBe(false)
    expect(isNetworkOriginAllowed(patterns, 'http://localhost:3000/resource')).toBe(true)
  })

  it('accepts the high-risk native process permission', () => {
    const result = PluginManifestSchema.parse({
      schema_version: 1,
      id: 'native-tool',
      name: 'Native Tool',
      version: '1.0.0',
      entry: 'dist/index.js',
      permissions: ['nativeProcess'],
    })

    expect(result.permissions).toEqual(['nativeProcess'])
  })

  it('requires environment variables and permission together', () => {
    const base = {
      schema_version: 1,
      id: 'environment-tool',
      name: 'Environment Tool',
      version: '1.0.0',
      entry: 'dist/index.js',
    } as const

    expect(PluginManifestSchema.safeParse({
      ...base,
      permissions: ['environment'],
    }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({
      ...base,
      environment: { variables: ['EXAMPLE_TOKEN'] },
    }).success).toBe(false)
    expect(PluginManifestSchema.safeParse({
      ...base,
      permissions: ['environment'],
      environment: { variables: ['EXAMPLE_TOKEN'] },
    }).success).toBe(true)
  })

  it('declares where the backend runs and defaults to the desktop', () => {
    const base = { schema_version: 1, id: 'placed', name: 'Placed', version: '1.0.0', entry: 'dist/index.js' } as const
    const legacy = PluginManifestSchema.parse(base)
    // Absent stays absent: hosts store and compare the manifest a user approved.
    expect(legacy).not.toHaveProperty('backend_placement')
    expect(pluginBackendPlacement(legacy)).toBe('client')
    for (const placement of ['client', 'runtime', 'both'] as const) {
      expect(pluginBackendPlacement(PluginManifestSchema.parse({ ...base, backend_placement: placement }))).toBe(placement)
    }
    for (const invalid of ['server', '', null, ['client', 'runtime']]) {
      expect(PluginManifestSchema.safeParse({ ...base, backend_placement: invalid }).success).toBe(false)
    }
  })

  it('classifies settings and treats an undeclared free-form one as unknown', () => {
    const manifest = (property: object, permissions: string[] = ['secrets']) => PluginManifestSchema.safeParse({
      schema_version: 1, id: 'kinds', name: 'Kinds', version: '1.0.0', entry: 'dist/index.js', permissions,
      settings_schema: { type: 'object', properties: { value: property } },
    })
    expect(manifest({ type: 'string' }).data?.settings_schema?.properties.value).toEqual({ type: 'string' })
    expect(manifest({ type: 'string', kind: 'secret' }).success).toBe(true)
    expect(manifest({ type: 'string', kind: 'secret' }, []).success).toBe(false)
    expect(manifest({ type: 'string', kind: 'secret', default: 'x' }).success).toBe(false)
    expect(manifest({ type: 'number', kind: 'secret' }).success).toBe(false)
    expect(manifest({ type: 'string', kind: 'private' }).success).toBe(false)

    expect(pluginSettingKind({ type: 'string' })).toBe('unknown')
    expect(pluginSettingKind({ type: 'number' })).toBe('unknown')
    expect(pluginSettingKind({ type: 'boolean' })).toBe('plain')
    expect(pluginSettingKind({ type: 'string', enum: ['a', 'b'] })).toBe('plain')
    expect(pluginSettingKind({ type: 'boolean', kind: 'machine' })).toBe('machine')
  })
})
