import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useUIContributionsStore } from './uiContributions'

describe('plugin UI contributions', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('upserts contributions by plugin and id', () => {
    const store = useUIContributionsStore()
    store.contribute(null, 'one', 'registration-old', 'sidebar.primary', { id: 'home', label: 'Old' })
    store.contribute(null, 'one', 'registration-new', 'sidebar.primary', { id: 'home', label: 'New' })
    store.contribute(null, 'two', 'registration-two', 'sidebar.primary', { id: 'home', label: 'Other plugin' })

    expect(store.getSlot('sidebar.primary', 'local')).toEqual([
      { id: 'home', label: 'New' },
      { id: 'home', label: 'Other plugin' },
    ])
  })

  it('revokes every contribution owned by a stopped plugin', () => {
    const store = useUIContributionsStore()
    store.contribute(null, 'one', 'home', 'sidebar.primary', { id: 'home' })
    store.contribute(null, 'one', 'command', 'commandPalette', { id: 'command' })
    store.contribute(null, 'two', 'other', 'sidebar.primary', { id: 'other' })

    store.revokePlugin(null, 'one')

    expect(store.getSlot('sidebar.primary', 'local')).toEqual([{ id: 'other' }])
    expect(store.getSlot('commandPalette', 'local')).toEqual([])
  })

  it('drops malformed slots and payloads', () => {
    const store = useUIContributionsStore()
    store.contribute(null, 'one', '1', 'made.up', { id: 'bad-slot' })
    store.contribute(null, 'one', '2', 'sidebar.primary', { label: 'missing id' })
    store.contribute(null, 'one', '3', 'sidebar.primary', { id: 'bad-order', order: Number.NaN })
    expect(store.getSlot('sidebar.primary', 'local')).toEqual([])
  })

  it('exposes only named session views and preserves their owners when IDs repeat', () => {
    const store = useUIContributionsStore()
    store.contribute(null, 'one', 'a', 'session.detail.tabs', { id: 'checks', view: 'overview', order: 30 })
    store.contribute(null, 'two', 'b', 'session.detail.tabs', { id: 'checks', view: 'checks', order: 10 })
    store.contribute(null, 'two', 'c', 'session.detail.tabs', { id: 'legacy' })
    expect(store.sessionTabs('local').map(tab => [tab.tabId, tab.view])).toEqual([
      ['plugin:two:checks', 'checks'],
      ['plugin:one:checks', 'overview'],
    ])
    store.remove(null, 'two', 'b')
    expect(store.sessionTabs('local').map(tab => tab.pluginId)).toEqual(['one'])
  })

  it('honors a plugin disposer without affecting another registration', () => {
    const store = useUIContributionsStore()
    store.contribute(null, 'one', 'registration-one', 'sidebar.primary', { id: 'one' })
    store.contribute(null, 'one', 'registration-two', 'sidebar.primary', { id: 'two' })
    store.remove(null, 'one', 'registration-one')
    expect(store.getSlot('sidebar.primary', 'local')).toEqual([{ id: 'two' }])
  })

  it('keeps machines apart, and shows a plugin that runs here and there once', () => {
    const store = useUIContributionsStore()
    const tab = { id: 'checks', view: 'checks' }
    store.contribute('local', 'github', 'r1', 'session.detail.tabs', tab)
    store.contribute('rt-aaaaaaaa', 'github', 'r1', 'session.detail.tabs', { ...tab, view: 'newer' })
    store.contribute(null, 'mail', 'r2', 'session.detail.tabs', { id: 'inbox', view: 'inbox' })
    store.contribute(null, 'github', 'r3', 'session.detail.tabs', tab)
    expect(store.sessionTabs('local').map(({ pluginId, view }) => [pluginId, view])).toEqual([['github', 'checks'], ['mail', 'inbox']])
    expect(store.sessionTabs('rt-aaaaaaaa').map(({ pluginId, view }) => [pluginId, view])).toEqual([['github', 'newer'], ['mail', 'inbox']])

    store.revokePlugin('rt-aaaaaaaa', 'github')
    store.revokePlugin(null, 'github')
    expect(store.sessionTabs('local').map((entry) => entry.pluginId)).toEqual(['github', 'mail'])
    expect(store.sessionTabs('rt-aaaaaaaa').map((entry) => entry.pluginId)).toEqual(['mail'])
  })
})
