<script setup lang="ts">
import { ref, watch } from 'vue'
import { LINK_CATEGORIES, LINK_TARGETS, type BrowserSettings } from '@shared/browser'
import { Switch } from '@/components/ui/switch'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { useSettingsAutosave } from '@/composables/useSettingsAutosave'
import { t } from '@/i18n'

const { settings: storedSettings, saveSettings } = useSettingsQuery()
const draft = ref<BrowserSettings | null>(null)
const modifier = /Mac/i.test(navigator.platform) ? t('sessions.composer.keyCommand') : t('sessions.composer.keyControl')

const copy = (value: BrowserSettings): BrowserSettings => ({ links: { ...value.links }, agentTools: value.agentTools })

watch(storedSettings, (value) => {
  if (!value || draft.value) return
  draft.value = copy(value.browser)
}, { immediate: true })

useSettingsAutosave(draft, (value) => saveSettings({ browser: value }))
</script>

<template>
  <SettingsPage :title="t('settings.sections.links')" :description="t('settings.links.description')">
    <template v-if="draft">
      <section class="space-y-3" aria-labelledby="links-heading">
        <div>
          <h2 id="links-heading" class="text-sm font-semibold" :data-setting-key="'settings.links.heading'">{{ t('settings.links.heading') }}</h2>
          <p class="mt-0.5 text-xs text-muted-foreground">{{ t('settings.links.modifierHint', { key: modifier }) }}</p>
        </div>
        <div class="divide-y rounded-lg border">
          <label v-for="category in LINK_CATEGORIES" :key="category" class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ t(`settings.links.category.${category}`) }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t(`settings.links.hint.${category}`) }}</span></span>
            <select v-model="draft.links[category]" class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-52">
              <option v-for="target in LINK_TARGETS" :key="target" :value="target">{{ t(`settings.links.target.${target}`) }}</option>
            </select>
          </label>
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="browser-agents-heading">
        <h2 id="browser-agents-heading" class="text-sm font-semibold" :data-setting-key="'settings.links.agentHeading'">{{ t('settings.links.agentHeading') }}</h2>
        <label class="flex items-center gap-4 rounded-lg border px-4 py-3">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.links.agentTools'">{{ t('settings.links.agentTools') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.links.agentToolsHint') }}</span></span>
          <Switch v-model="draft.agentTools" :aria-label="t('settings.links.agentTools')" />
        </label>
      </section>
    </template>
    <p v-else class="text-sm text-muted-foreground">{{ t('settings.common.loading') }}</p>

  </SettingsPage>
</template>
