import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { RuntimeId } from '@shared/runtime-identity'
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

type OwnedContribution = UIContribution & { view?: string; runtimeId: RuntimeId | null; pluginId: string; registrationId: string }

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

  /** `runtimeId` is null for a plugin this desktop runs itself, which contributes on every machine. */
  function contribute(runtimeId: RuntimeId | null, pluginId: string, registrationId: string, slot: string, value: unknown): () => void {
    if (!pluginId || pluginId.length > 256 || !registrationId || registrationId.length > 256
      || !UI_SLOTS.has(slot as UISlot) || !isContribution(value)
      || (slot === 'session.detail.tabs' && !value.view)) {
      return () => {}
    }
    const typedSlot = slot as UISlot
    const contribution: OwnedContribution = { ...value, runtimeId, pluginId, registrationId }
    const existing = slots.get(typedSlot) ?? []
    // A reload may re-send contributions before the old renderer state has
    // settled. Upsert by owner and id so duplicates cannot accumulate.
    slots.set(typedSlot, [
      ...existing.filter(candidate => candidate.runtimeId !== runtimeId || candidate.pluginId !== pluginId
        || (candidate.id !== contribution.id && candidate.registrationId !== registrationId)),
      contribution,
    ])
    return () => {
      remove(runtimeId, pluginId, registrationId)
    }
  }

  function remove(runtimeId: RuntimeId | null, pluginId: string, registrationId: string): void {
    for (const [slot, contributions] of slots) {
      const retained = contributions.filter(contribution => contribution.runtimeId !== runtimeId || contribution.pluginId !== pluginId
        || contribution.registrationId !== registrationId)
      if (retained.length > 0) slots.set(slot, retained)
      else slots.delete(slot)
    }
  }

  function revokePlugin(runtimeId: RuntimeId | null, pluginId: string): void {
    for (const [slot, contributions] of slots) {
      const retained = contributions.filter(contribution => contribution.runtimeId !== runtimeId || contribution.pluginId !== pluginId)
      if (retained.length > 0) slots.set(slot, retained)
      else slots.delete(slot)
    }
  }

  /** A machine's own contributions, and the desktop's unless the machine has the same one. */
  function ordered(slot: UISlot, runtimeId: RuntimeId) {
    const here = (slots.get(slot) ?? []).filter(entry => entry.runtimeId === null || entry.runtimeId === runtimeId)
    return here.filter(entry => entry.runtimeId !== null || !here.some(other => other !== entry && other.pluginId === entry.pluginId && other.id === entry.id)).sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
  }

  function getSlot(slot: UISlot, runtimeId: RuntimeId): UIContribution[] {
    return ordered(slot, runtimeId).map(({ runtimeId: _, pluginId: __, registrationId: ___, ...contribution }) => contribution)
  }

  const sessionTabs = (runtimeId: RuntimeId) => ordered('session.detail.tabs', runtimeId)
    .filter((tab): tab is OwnedContribution & SessionDetailTabContribution => !!tab.view)
    .map(tab => ({ ...tab, tabId: pluginTabId(tab.pluginId, tab.id) }))

  return { contribute, remove, revokePlugin, getSlot, sessionTabs }
})
