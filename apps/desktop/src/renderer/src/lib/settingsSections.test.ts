import { describe, expect, it } from 'vitest'
import { settingsSections } from './settingsSections'

describe('Settings information architecture', () => {
  it('exposes unique, directly addressable sections', () => {
    expect(new Set(settingsSections.map(item => item.path)).size).toBe(settingsSections.length)
    expect(settingsSections.map(item => [item.path, item.labelKey])).toEqual(expect.arrayContaining([
      ['/settings/models', 'settings.sections.models'],
      ['/settings/appearance', 'settings.sections.appearance'],
      ['/settings/plugins', 'settings.sections.plugins'],
      ['/settings/voice', 'settings.sections.voice'],
      ['/settings/machines', 'settings.sections.connections'],
    ]))
  })
})
