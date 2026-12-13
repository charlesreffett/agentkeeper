import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_THEMES, contrastRatio, deriveTheme } from '@shared/theme'

const source = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('Settings navigation structure', () => {
  it('removes the Settings trigger from the header', () => {
    const header = source('components/AppHeader.vue')
    expect(header).not.toContain("router.push('/settings')")
    expect(header).not.toContain('Settings action menu')
  })

  it('anchors an icon-and-label Settings item in the main sidebar footer', () => {
    const sidebar = source('components/Sidebar.vue')
    expect(sidebar).toContain('<Sidebar collapsible="icon" class="!h-full">')
    expect(sidebar).toContain('<SidebarFooter')
    expect(sidebar).toContain('<Settings2 class="size-5"')
    expect(sidebar).toContain("<span>{{ t('shell.nav.settings') }}</span>")
    expect(sidebar).toContain(`:aria-label="t('shell.nav.settings')"`)
  })

  it('swaps app navigation for Settings navigation and preserves hidden panel state', () => {
    const layout = source('components/AppLayout.vue')
    expect(layout).toContain('<SettingsSidebar v-if="isSettings"')
    expect(layout).toContain('<Sidebar v-else')
    expect(layout).toContain('layoutStore.rightPanelOpen && !isSettings')
    expect(layout).toContain('terminalStore.isOpen && !isSettings')
  })

  it('provides keyboard-native labelled Back and section controls', () => {
    const sidebar = source('components/SettingsSidebar.vue')
    expect(sidebar).toContain(`:aria-label="t('settings.nav.backFromSettings')"`)
    expect(sidebar).toContain(':aria-current=')
    expect(sidebar).toContain('closeMobile()')
  })

  it('retains the responsive off-canvas sidebar implementation', () => {
    const sidebarPrimitive = source('components/ui/sidebar/Sidebar.vue')
    expect(sidebarPrimitive).toContain('v-else-if="isMobile"')
    expect(sidebarPrimitive).toContain('<SheetContent')
  })

  it('reuses the session effort picker in Models & Harnesses settings', () => {
    const session = source('views/LiveSessionView.vue')
    const settings = source('views/settings/ModelsSettingsView.vue')
    expect(session).toContain("import EffortPicker from '@/components/EffortPicker.vue'")
    expect(settings).toContain("import EffortPicker from '@/components/EffortPicker.vue'")
    expect(session).toContain('<EffortPicker')
    expect(settings).toContain('<EffortPicker')
  })

  it('exposes a per-harness binary path override', () => {
    const settings = source('views/settings/ModelsSettingsView.vue')
    expect(settings).toContain('binaryPathFor(harness.id)')
    expect(settings).toContain('setBinaryPath(harness.id')
    expect(settings).toContain("t('settings.models.binary')")
    expect(settings).toContain('harnessBins')
  })

  it('keeps the light sidebar active surface distinct from its background', () => {
    const { colors } = deriveTheme(DEFAULT_THEMES.light, 'light')
    expect(contrastRatio(colors['sidebar-accent'], colors['sidebar-background'])).toBeGreaterThan(1.1)
  })
})
