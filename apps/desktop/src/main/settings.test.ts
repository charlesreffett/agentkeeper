import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ userDataPath: '' }))

vi.mock('./runtime/environment', () => ({ runtimePaths: () => ({ userData: state.userDataPath, temp: os.tmpdir() }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))

import { settingsStore, SettingsConflictError } from './settings'
import { clientSettings, migrateClientSettings } from './client-settings'
import { SETTINGS_DEFAULTS } from './settings'
import { CLIENT_SETTING_KEYS, RUNTIME_SETTING_KEYS, SETTINGS_OWNERS } from '../shared/settings-ownership'
import { subscribe } from './runtime/events'
import { DEFAULT_THEMES } from '../shared/theme'
import { normalizeVoice } from '../shared/voice-settings'

beforeEach(() => {
  state.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-settings-'))
})

afterEach(() => {
  fs.rmSync(state.userDataPath, { recursive: true, force: true })
})

const clientFile = () => path.join(state.userDataPath, 'client-settings.json')
const runtimeFile = () => path.join(state.userDataPath, 'settings.json')

describe('settings ownership', () => {
  it('gives every setting exactly one owner', () => {
    expect(Object.keys(SETTINGS_OWNERS).sort()).toEqual(Object.keys(SETTINGS_DEFAULTS).sort())
    expect([...RUNTIME_SETTING_KEYS, ...CLIENT_SETTING_KEYS].sort()).toEqual(Object.keys(SETTINGS_OWNERS).sort())
  })

  it('keeps notification mutes, and shows the badge unless it is turned off', () => {
    expect(clientSettings.get()).toMatchObject({ notificationBadge: true, notificationMutes: { projects: [], runtimes: [] } })
    clientSettings.set({ notificationBadge: false, notificationMutes: { projects: ['local~/w/app'], runtimes: ['rt-aaaaaaaa'] } })
    expect(clientSettings.get()).toMatchObject({ notificationBadge: false, notificationMutes: { projects: ['local~/w/app'], runtimes: ['rt-aaaaaaaa'] } })
  })

  it('keeps each store to its own keys', () => {
    settingsStore.update({ theme: 'light', defaultModel: 'opus' })
    clientSettings.set({ theme: 'light', defaultModel: 'opus' })
    const runtimeOnDisk = JSON.parse(fs.readFileSync(runtimeFile(), 'utf8'))
    const clientOnDisk = JSON.parse(fs.readFileSync(clientFile(), 'utf8'))
    expect(runtimeOnDisk.defaultModel).toBe('opus')
    expect(runtimeOnDisk).not.toHaveProperty('theme')
    expect(clientOnDisk.theme).toBe('light')
    expect(clientOnDisk).not.toHaveProperty('defaultModel')
  })
})

describe('runtime settings revisions', () => {
  it('bumps the revision on every update and emits settings.changed', () => {
    const seen: unknown[] = []
    const stop = subscribe((event) => { if (event.topic === 'settings.changed') seen.push(event.payload) })
    expect(settingsStore.state().revision).toBe(0)
    const first = settingsStore.update({ defaultModel: 'a' }, 0)
    expect(first.revision).toBe(1)
    expect(settingsStore.update({ defaultModel: 'b' }, 1).revision).toBe(2)
    stop()
    expect(seen).toHaveLength(2)
    expect(seen[1]).toMatchObject({ revision: 2, keys: ['defaultModel'], settings: { defaultModel: 'b' } })
  })

  it('rejects a patch made against a stale revision', () => {
    settingsStore.update({ defaultModel: 'a' })
    expect(() => settingsStore.update({ defaultModel: 'b' }, 0)).toThrow(SettingsConflictError)
    expect(settingsStore.get().defaultModel).toBe('a')
  })

  it('writes atomically, leaving no temp files behind', () => {
    for (let i = 0; i < 5; i++) settingsStore.update({ defaultModel: String(i) })
    expect(fs.readdirSync(state.userDataPath).sort()).toEqual(['settings.json'])
    expect(fs.statSync(runtimeFile()).mode & 0o777).toBe(0o600)
  })
})

describe('client settings migration', () => {
  it('copies client keys out of a pre-split settings.json once', () => {
    fs.writeFileSync(runtimeFile(), JSON.stringify({ theme: 'light', uiFontSize: 16, defaultModel: 'opus' }))
    expect(migrateClientSettings()).toBe(true)
    expect(clientSettings.get()).toMatchObject({ theme: 'light', uiFontSize: 16 })
    expect(clientSettings.get()).not.toHaveProperty('defaultModel')
    clientSettings.set({ theme: 'dark' })
    expect(migrateClientSettings()).toBe(false)
    expect(clientSettings.get().theme).toBe('dark')
    expect(settingsStore.get().defaultModel).toBe('opus')
  })
})

describe('plugin developer-mode settings', () => {
  it('defaults to disabled when no setting has been persisted', () => {
    expect(clientSettings.get().pluginDeveloperMode).toBe(false)
  })

  it('accepts only the literal persisted boolean true', () => {
    fs.writeFileSync(clientFile(), JSON.stringify({ pluginDeveloperMode: 'true' }))
    expect(clientSettings.get().pluginDeveloperMode).toBe(false)
    fs.writeFileSync(clientFile(), JSON.stringify({ pluginDeveloperMode: true }))
    expect(clientSettings.get().pluginDeveloperMode).toBe(true)
  })

  it('persists changes only through the dedicated boolean setter', () => {
    expect(clientSettings.setPluginDeveloperMode(true).pluginDeveloperMode).toBe(true)
    expect(clientSettings.get().pluginDeveloperMode).toBe(true)
    expect(clientSettings.setPluginDeveloperMode(false).pluginDeveloperMode).toBe(false)
  })
})

describe('mid-turn delivery and orchestration settings', () => {
  it('defaults to queue and persists steer', () => {
    expect(clientSettings.get().midTurnDelivery).toBe('queue')
    clientSettings.set({ midTurnDelivery: 'steer' })
    expect(clientSettings.get().midTurnDelivery).toBe('steer')
  })

  it('keeps the session orchestration preview off until explicitly enabled', () => {
    expect(settingsStore.get().sessionOrchestrationEnabled).toBe(false)
    fs.writeFileSync(runtimeFile(), JSON.stringify({ sessionOrchestrationEnabled: 'true' }))
    expect(settingsStore.get().sessionOrchestrationEnabled).toBe(false)
    expect(settingsStore.set({ sessionOrchestrationEnabled: true }).sessionOrchestrationEnabled).toBe(true)
    expect(settingsStore.get().sessionOrchestrationEnabled).toBe(true)
    expect(settingsStore.set({ sessionOrchestrationEnabled: false }).sessionOrchestrationEnabled).toBe(false)
  })

  it('falls back to queue for malformed persisted values', () => {
    fs.writeFileSync(clientFile(), JSON.stringify({ midTurnDelivery: 'later' }))
    expect(clientSettings.get().midTurnDelivery).toBe('queue')
  })
})

describe('theme settings persistence', () => {
  it('keeps untouched theme slots off disk so default changes still apply', () => {
    const custom = { ...DEFAULT_THEMES.dark, accent: '#ff79c6' }
    clientSettings.set({ notifications: 'toast', themes: { light: DEFAULT_THEMES.light, dark: custom } })
    const onDisk = JSON.parse(fs.readFileSync(clientFile(), 'utf8'))
    expect(onDisk.themes).toEqual({ dark: custom })
    expect(clientSettings.get().themes).toEqual({ light: DEFAULT_THEMES.light, dark: custom })
  })
})

describe('saved runtime connections', () => {
  it('starts empty and drops targets that could become ssh options', () => {
    expect(clientSettings.get().runtimeConnections).toEqual([])
    clientSettings.set({ runtimeConnections: [
      { id: 'rt-00000001', target: '-oProxyCommand=x', enabled: true },
      { id: 'rt-00000002', target: 'alice@lab', profile: 'work', remoteCommand: '/opt/agentkeeper/bin/agentkeeperd; rm', enabled: true },
      { id: 'local', target: 'bob@lab', enabled: true },
      { id: 'rt-00000002', target: 'carol@lab', enabled: true },
    ] })
    expect(clientSettings.get().runtimeConnections).toEqual([{ id: 'rt-00000002', target: 'alice@lab', profile: 'work', enabled: true }])
  })

  it('remembers why an environment is off, and only while it is', () => {
    const environment = { id: 'ak-0123456789ab', identity: 'agentkeeper' as const, managedBy: 'local' }
    const connections = [
      { id: 'rt-00000001', target: 'ssh://dev@127.0.0.1:2200', environment, enabled: false, paused: 'suspended' as const },
      { id: 'rt-00000002', target: 'ssh://dev@127.0.0.1:2201', environment, enabled: true, paused: 'stopping' as const },
      { id: 'rt-00000003', target: 'alice@lab', enabled: false, paused: 'suspended' as const },
    ]
    clientSettings.set({ runtimeConnections: connections })
    expect(clientSettings.get().runtimeConnections.map(({ paused }) => paused)).toEqual(['suspended', undefined, undefined])
  })

  it('turns the single connection of earlier versions into a saved one with a stable id', () => {
    fs.writeFileSync(clientFile(), JSON.stringify({ runtimeConnection: { kind: 'ssh', target: 'alice@lab', profile: 'work' }, notifications: 'toast' }))
    const [first] = clientSettings.get().runtimeConnections
    expect(first).toEqual({ id: expect.stringMatching(/^rt-[a-f0-9]{8}$/), target: 'alice@lab', profile: 'work', enabled: true })
    clientSettings.set({ notifications: 'all' })
    expect(clientSettings.get().runtimeConnections).toEqual([first])
    clientSettings.set({ runtimeConnections: [] })
    expect(clientSettings.get().runtimeConnections).toEqual([])
  })

  it('has nothing to migrate from a local connection', () => {
    fs.writeFileSync(clientFile(), JSON.stringify({ runtimeConnection: { kind: 'local' } }))
    expect(clientSettings.get().runtimeConnections).toEqual([])
  })
})

describe('model and voice settings persistence', () => {
  it('round trips the selected default model and per-harness model memory', () => {
    settingsStore.set({ harnessId: 'codex', defaultModel: 'gpt-5', lastUsedModels: { codex: 'gpt-5' } })
    expect(settingsStore.get()).toMatchObject({
      harnessId: 'codex', defaultModel: 'gpt-5', lastUsedModels: { codex: 'gpt-5' },
    })
  })

  it('ignores a saved dictation opt in while keeping other voice settings', () => {
    fs.writeFileSync(clientFile(), JSON.stringify({ voice: { dictationEnabled: false, sttEngineId: 'custom-stt' } }))
    expect(clientSettings.get().voice).toMatchObject({ sttEngineId: 'custom-stt' })
    expect(clientSettings.get().voice).not.toHaveProperty('dictationEnabled')
  })
})

it('drops obsolete dictation settings and secret fields', () => {
  const voice = normalizeVoice(JSON.parse('{"dictationEnabled":false,"autoSendTranscripts":"true","engines":{"example":{"apiKey":"secret","endpoint":"https://secret@host"}}}'))
  expect(voice).toMatchObject({ autoSendTranscripts: false, backgroundConversation: false, autoReadReplies: false })
  expect(voice).not.toHaveProperty('dictationEnabled')
  expect(JSON.stringify(voice)).not.toContain('secret')
})

it('migrates the client hold-to-talk choice once and stores only changed shortcuts', () => {
  fs.writeFileSync(runtimeFile(), JSON.stringify({ voice: { pushToTalkShortcut: 'Control+Space' } }))
  expect(migrateClientSettings()).toBe(true)
  expect(clientSettings.get().shortcuts).toEqual({ pushToTalk: 'Control+Space' })
  expect(clientSettings.get().voice).not.toHaveProperty('pushToTalkShortcut')
  clientSettings.set({ shortcuts: { search: 'Mod+K', details: null, find: 'Mod+Q' } })
  expect(JSON.parse(fs.readFileSync(clientFile(), 'utf8')).shortcuts).toEqual({ details: null })
  expect(clientSettings.shortcuts()).toEqual({ details: null })
  expect(settingsStore.state().settings).not.toHaveProperty('shortcuts')
})
