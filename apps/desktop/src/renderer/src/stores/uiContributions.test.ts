import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useUIContributionsStore } from './uiContributions'

describe('plugin UI contributions', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('upserts contributions by plugin and id', () => {
    const store = useUIContributionsStore()
    store.contribute('one', 'registration-old', 'sidebar.primary', { id: 'home', label: 'Old' })
    store.contribute('one', 'registration-new', 'sidebar.primary', { id: 'home', label: 'New' })
    store.contribute('two', 'registration-two', 'sidebar.primary', { id: 'home', label: 'Other plugin' })

    expect(store.getSlot('sidebar.primary')).toEqual([
      { id: 'home', label: 'New' },
      { id: 'home', label: 'Other plugin' },
    ])
  })

  it('revokes every contribution owned by a stopped plugin', () => {
    const store = useUIContributionsStore()
    store.contribute('one', 'home', 'sidebar.primary', { id: 'home' })
    store.contribute('one', 'command', 'commandPalette', { id: 'command' })
    store.contribute('two', 'other', 'sidebar.primary', { id: 'other' })

    store.revokePlugin('one')

    expect(store.getSlot('sidebar.primary')).toEqual([{ id: 'other' }])
    expect(store.getSlot('commandPalette')).toEqual([])
  })

  it('drops malformed slots and payloads', () => {
    const store = useUIContributionsStore()
    store.contribute('one', '1', 'made.up', { id: 'bad-slot' })
    store.contribute('one', '2', 'sidebar.primary', { label: 'missing id' })
    store.contribute('one', '3', 'sidebar.primary', { id: 'bad-order', order: Number.NaN })
    expect(store.getSlot('sidebar.primary')).toEqual([])
  })

  it('exposes only named session views and preserves their owners when IDs repeat', () => {
    const store = useUIContributionsStore()
    store.contribute('one', 'a', 'session.detail.tabs', { id: 'checks', view: 'overview', order: 30 })
    store.contribute('two', 'b', 'session.detail.tabs', { id: 'checks', view: 'checks', order: 10 })
    store.contribute('two', 'c', 'session.detail.tabs', { id: 'legacy' })
    expect(store.sessionTabs.map(tab => [tab.tabId, tab.view])).toEqual([
      ['plugin:two:checks', 'checks'],
      ['plugin:one:checks', 'overview'],
    ])
    store.remove('two', 'b')
    expect(store.sessionTabs.map(tab => tab.pluginId)).toEqual(['one'])
  })

  it('honors a plugin disposer without affecting another registration', () => {
    const store = useUIContributionsStore()
    store.contribute('one', 'registration-one', 'sidebar.primary', { id: 'one' })
    store.contribute('one', 'registration-two', 'sidebar.primary', { id: 'two' })
    store.remove('one', 'registration-one')
    expect(store.getSlot('sidebar.primary')).toEqual([{ id: 'two' }])
  })
})
