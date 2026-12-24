import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ userDataPath: '', languages: ['en-US'] as string[], switches: [] as string[][] }))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => state.userDataPath,
    getPreferredSystemLanguages: () => state.languages,
    commandLine: { appendSwitch: (...args: string[]) => state.switches.push(args) },
  },
  BrowserWindow: { getAllWindows: () => [] },
}))
vi.mock('./runtime/environment', () => ({ runtimePaths: () => ({ userData: state.userDataPath, temp: os.tmpdir() }), runtimeInfo: () => ({ version: '1.0.0', packaged: false }) }))

async function freshModules() {
  vi.resetModules()
  const i18n = await import('./i18n')
  const { clientSettings: settingsStore } = await import('./client-settings')
  return { ...i18n, settingsStore }
}

describe('main-process locale', () => {
  beforeEach(() => {
    state.userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-i18n-'))
    state.languages = ['en-US']
    state.switches = []
  })

  afterEach(() => {
    fs.rmSync(state.userDataPath, { recursive: true, force: true })
  })

  it('seeds the locale from the system on first startup and passes --lang', async () => {
    state.languages = ['de-DE', 'en-GB']
    const { initLocale, settingsStore, t } = await freshModules()
    expect(initLocale()).toBe('en-GB')
    expect(settingsStore.get().localeChosen).toBe(false)
    expect(state.switches).toEqual([['lang', 'en-GB']])
    expect(t('native.menu.window.minimize')).toBe('Minimise')
  })

  it('selects Ukrainian when the system prefers it', async () => {
    state.languages = ['uk-UA', 'en-US']
    const { initLocale, t } = await freshModules()
    expect(initLocale()).toBe('uk')
    expect(t('common.action.save')).toBe('Зберегти')
    expect(state.switches).toEqual([['lang', 'uk']])
  })

  it('stops re-detecting once the user picks a language', async () => {
    const first = await freshModules()
    first.initLocale()
    first.setLocale('en-XA')
    expect(first.settingsStore.get()).toMatchObject({ locale: 'en-XA', localeChosen: true })

    const second = await freshModules()
    expect(second.initLocale()).toBe('en-XA')
    expect(second.t('common.action.save')).toBe('⟦Šåṽé··⟧')
  })

  it('translates main-process strings and reports restart-only changes', async () => {
    const { initLocale, setLocale, t, getI18nState } = await freshModules()
    initLocale()
    expect(t('native.dialog.openExternal.message', { host: 'example.com' })).toBe('Open example.com in your browser?')
    expect(getI18nState().restartPending).toBe(false)
    setLocale('en-XA')
    expect(t('native.menu.edit.copy')).toBe('⟦Çöþý··⟧')
  })

  it('rejects unknown locales and regional formats', async () => {
    const { initLocale, setLocale, setRegionalFormat, getI18nState } = await freshModules()
    initLocale()
    expect(() => setLocale('xx')).toThrow(/Unsupported locale/)
    expect(() => setRegionalFormat('not a tag')).toThrow(/Unsupported regional format/)
    expect(setRegionalFormat('fr-CH').formatLocale).toBe('fr-CH')
    expect(getI18nState().regionalFormat).toBe('fr-CH')
  })
})
