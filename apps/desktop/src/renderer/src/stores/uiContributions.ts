import { defineStore } from 'pinia'
import { computed, reactive } from 'vue'
import { pluginTabId } from '@/lib/sessionRail'
import type { SessionDetailTabContribution, UIContribution, UISlot } from '@agentkeeper/sdk'

const UI_SLOTS = new Set<UISlot>([
  'sidebar.primary',
  'session.detail.tabs',
  'worktree.toolbar',
  'commandPalette',
  'settingsPanels',
  'roleTemplates',
])

type OwnedContribution = UIContribution & { view?: string; pluginId: string; registrationId: string }

function isContribution(value: unknown): value is UIContribution & { view?: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const contribution = value as Record<string, unknown>
  return typeof contribution.id === 'string' && contribution.id.length > 0 && contribution.id.length <= 256
    && (contribution.label === undefined || (typeof contribution.label === 'string' && contribution.label.length <= 512))
    && (contribution.icon === undefined || (typeof contribution.icon === 'string' && contribution.icon.length <= 256))
    && (contribution.view === undefined || (typeof contribution.view === 'string' && contribution.view.length > 0 && contribution.view.length <= 256))
    && (contribution.order === undefined || (typeof contribution.order === 'number' && Number.isFinite(contribution.order)))
}

export const useUIContributionsStore = defineStore('uiContributions', () => {
  const slots = reactive(new Map<UISlot, OwnedContribution[]>())

  function contribute(pluginId: string, registrationId: string, slot: string, value: unknown): () => void {
    if (!pluginId || pluginId.length > 256 || !registrationId || registrationId.length > 256
      || !UI_SLOTS.has(slot as UISlot) || !isContribution(value)
      || (slot === 'session.detail.tabs' && !value.view)) {
      return () => {}
    }
    const typedSlot = slot as UISlot
    const contribution: OwnedContribution = { ...value, pluginId, registrationId }
    const existing = slots.get(typedSlot) ?? []
    // A reload may re-send contributions before the old renderer state has
    // settled. Upsert by owner and id so duplicates cannot accumulate.
    slots.set(typedSlot, [
      ...existing.filter(candidate => candidate.pluginId !== pluginId
        || (candidate.id !== contribution.id && candidate.registrationId !== registrationId)),
      contribution,
    ])
    return () => {
      remove(pluginId, registrationId)
    }
  }

  function remove(pluginId: string, registrationId: string): void {
    for (const [slot, contributions] of slots) {
      const retained = contributions.filter(contribution => contribution.pluginId !== pluginId
        || contribution.registrationId !== registrationId)
      if (retained.length > 0) slots.set(slot, retained)
      else slots.delete(slot)
    }
  }

  function revokePlugin(pluginId: string): void {
    for (const [slot, contributions] of slots) {
      const retained = contributions.filter(contribution => contribution.pluginId !== pluginId)
      if (retained.length > 0) slots.set(slot, retained)
      else slots.delete(slot)
    }
  }

  function ordered(slot: UISlot) {
    return [...(slots.get(slot) ?? [])].sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
  }

  function getSlot(slot: UISlot): UIContribution[] {
    return ordered(slot).map(({ pluginId: _, registrationId: __, ...contribution }) => contribution)
  }

  const sessionTabs = computed(() => ordered('session.detail.tabs')
    .filter((tab): tab is OwnedContribution & SessionDetailTabContribution => !!tab.view)
    .map(tab => ({ ...tab, tabId: pluginTabId(tab.pluginId, tab.id) })))

  return { contribute, remove, revokePlugin, getSlot, sessionTabs }
})
