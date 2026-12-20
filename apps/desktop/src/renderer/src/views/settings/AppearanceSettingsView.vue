<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Monitor, Moon, Sun } from 'lucide-vue-next'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import ColorField from '@/components/settings/ColorField.vue'
import ThemePreview from '@/components/settings/ThemePreview.vue'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useLayoutStore } from '@/stores/layout'
import { t } from '@/i18n'
import {
  CODE_FONT_SIZE,
  DEFAULT_THEMES,
  UI_FONT_CHOICES,
  UI_FONT_SIZE,
  contrastRatio,
  decodeTheme,
  deriveTheme,
  encodeTheme,
  type SemanticColorKey,
  type ThemeConfig,
  type ThemeVariant,
} from '@shared/theme'
import { applyPreset, matchPreset, presetsFor } from '@shared/themePresets'

const layoutStore = useLayoutStore()
const schemes = [
  { value: 'system' as const, icon: Monitor },
  { value: 'light' as const, icon: Sun },
  { value: 'dark' as const, icon: Moon },
]

// Start on whichever slot is on screen so edits are visible immediately.
const editing = ref<ThemeVariant>(layoutStore.resolvedTheme)
watch(() => layoutStore.resolvedTheme, v => { editing.value = v })

const config = computed(() => layoutStore.themes[editing.value])
const presets = computed(() => presetsFor(editing.value))
const presetId = computed(() => matchPreset(config.value, editing.value) ?? 'custom')

function update(patch: Partial<ThemeConfig>) {
  layoutStore.setThemeConfig(editing.value, { ...config.value, ...patch })
}

function selectPreset(id: string) {
  layoutStore.setThemeConfig(editing.value, applyPreset(config.value, id, editing.value))
}

function updateFont(kind: 'ui' | 'code', value: string) {
  update({ fonts: { ...config.value.fonts, [kind]: value.trim() || null } })
}

const customUiFont = ref(false)
const uiFontChoice = computed(() => {
  if (customUiFont.value) return 'custom'
  return UI_FONT_CHOICES.find(c => c.value === config.value.fonts.ui)?.id ?? 'custom'
})
function selectUiFont(id: string) {
  customUiFont.value = id === 'custom'
  const choice = UI_FONT_CHOICES.find(c => c.id === id)
  if (choice) update({ fonts: { ...config.value.fonts, ui: choice.value } })
}
watch(editing, () => { customUiFont.value = false })

const STATUS_COLORS: { key: SemanticColorKey; token: 'success' | 'warning' | 'info' | 'destructive' | 'highlight' | 'diff-added' | 'diff-removed' }[] = [
  { key: 'success', token: 'success' },
  { key: 'warning', token: 'warning' },
  { key: 'info', token: 'info' },
  { key: 'destructive', token: 'destructive' },
  { key: 'highlight', token: 'highlight' },
  { key: 'diffAdded', token: 'diff-added' },
  { key: 'diffRemoved', token: 'diff-removed' },
]
const derived = computed(() => deriveTheme(config.value, editing.value).colors)
const overrideCount = computed(() => Object.keys(config.value.semantic).length)

function setSemantic(key: SemanticColorKey, value: string | null) {
  const semantic = { ...config.value.semantic }
  if (value) semantic[key] = value
  else delete semantic[key]
  update({ semantic })
}

function lowContrast(key: SemanticColorKey): boolean {
  const value = config.value.semantic[key]
  return !!value && contrastRatio(value, config.value.background) < 4.5
}

function reset() {
  layoutStore.setThemeConfig(editing.value, structuredClone(DEFAULT_THEMES[editing.value]))
}

async function copyTheme() {
  try {
    await navigator.clipboard.writeText(encodeTheme(config.value, editing.value))
    toast.success(editing.value === 'light' ? t('settings.appearance.lightCopied') : t('settings.appearance.darkCopied'))
  } catch {
    toast.error(t('settings.appearance.copyFailed'))
  }
}

const importing = ref(false)
const importText = ref('')
function applyImport() {
  const decoded = decodeTheme(importText.value)
  if (!decoded) {
    toast.error(t('settings.appearance.notATheme'), { description: t('settings.appearance.notAThemeHint') })
    return
  }
  layoutStore.setThemeConfig(editing.value, decoded.theme)
  if (decoded.variant !== editing.value) {
    toast.message(decoded.variant === 'light' ? t('settings.appearance.importedInto.lightIntoDark') : t('settings.appearance.importedInto.darkIntoLight'))
  }
  importing.value = false
  importText.value = ''
}

const range = (r: { min: number; max: number }) => Array.from({ length: r.max - r.min + 1 }, (_, i) => r.min + i)
const selectClass = 'h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const textClass = 'h-8 w-full rounded-md border border-input bg-background px-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-64'
</script>

<template>
  <SettingsPage :title="t('settings.sections.appearance')" :description="t('settings.appearance.description')" content-class="mx-auto w-full max-w-4xl space-y-8 p-4 sm:p-6">
    <section aria-labelledby="color-scheme-heading" class="space-y-3">
      <h2 id="color-scheme-heading" class="text-sm font-semibold" :data-setting-key="'settings.appearance.colorScheme'">{{ t('settings.appearance.colorScheme') }}</h2>
      <div class="inline-flex rounded-lg border bg-muted/50 p-1" role="radiogroup" :aria-label="t('settings.appearance.colorScheme')">
        <button
          v-for="option in schemes"
          :key="option.value"
          type="button"
          role="radio"
          :aria-checked="layoutStore.theme === option.value"
          class="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
          :class="layoutStore.theme === option.value ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground'"
          @click="void layoutStore.setTheme(option.value)"
        >
          <component :is="option.icon" class="size-4" aria-hidden="true" />
          {{ t(`settings.appearance.scheme.${option.value}`) }}
        </button>
      </div>
    </section>

    <section aria-labelledby="theme-heading" class="space-y-3">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="theme-heading" class="text-sm font-semibold" :data-setting-key="'settings.appearance.theme'">{{ t('settings.appearance.theme') }}</h2>
          <p class="mt-1 text-xs text-muted-foreground">{{ t('settings.appearance.themeHint') }}</p>
        </div>
        <Tabs v-model="editing">
          <TabsList>
            <TabsTrigger value="light">{{ t('settings.appearance.lightTheme') }}</TabsTrigger>
            <TabsTrigger value="dark">{{ t('settings.appearance.darkTheme') }}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div class="divide-y rounded-lg border">
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1 text-sm font-medium" :data-setting-key="'settings.appearance.preset'">{{ t('settings.appearance.preset') }}</span>
            <select :value="presetId" :class="selectClass" class="w-40" @change="selectPreset(($event.target as HTMLSelectElement).value)">
              <option v-for="preset in presets" :key="preset.id" :value="preset.id">{{ t(`settings.appearance.presetName.${preset.id}`) }}</option>
              <option value="custom" disabled>{{ t('settings.appearance.custom') }}</option>
            </select>
          </label>
          <div class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.appearance.accent'">{{ t('settings.appearance.accent') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.appearance.accentHint') }}</span></span>
            <ColorField :model-value="config.accent" :label="t('settings.appearance.accent')" @update:model-value="update({ accent: $event })" />
          </div>
          <div class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.appearance.background'">{{ t('settings.appearance.background') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.appearance.backgroundHint') }}</span></span>
            <ColorField :model-value="config.background" :label="t('settings.appearance.background')" @update:model-value="update({ background: $event })" />
          </div>
          <div class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1 text-sm font-medium" :data-setting-key="'settings.appearance.foreground'">{{ t('settings.appearance.foreground') }}</span>
            <ColorField :model-value="config.foreground" :label="t('settings.appearance.foreground')" @update:model-value="update({ foreground: $event })" />
          </div>
          <label class="flex items-center gap-4 px-4 py-3">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.appearance.contrast'">{{ t('settings.appearance.contrast') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ layoutStore.osHighContrast && config.contrast < 85 ? t('settings.appearance.contrastRaised') : t('settings.appearance.contrastHint') }}</span></span>
            <input
              type="range" min="0" max="100" step="1"
              class="w-36 accent-[var(--brand)]"
              :value="config.contrast"
              @input="update({ contrast: Number(($event.target as HTMLInputElement).value) })"
            />
            <span class="w-8 text-right text-xs tabular-nums text-muted-foreground">{{ config.contrast }}</span>
          </label>
          <div class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
            <label for="ui-font-choice" class="min-w-0 flex-1 pt-1.5 text-sm font-medium" :data-setting-key="'settings.appearance.uiFont'">{{ t('settings.appearance.uiFont') }}</label>
            <div class="flex w-full flex-col gap-2 sm:w-64">
              <select id="ui-font-choice" :value="uiFontChoice" :class="selectClass" @change="selectUiFont(($event.target as HTMLSelectElement).value)">
                <option v-for="choice in UI_FONT_CHOICES" :key="choice.id" :value="choice.id">{{ t(`settings.appearance.fontChoice.${choice.id}`) }}</option>
                <option value="custom">{{ t('settings.appearance.customEllipsis') }}</option>
              </select>
              <input
                v-if="uiFontChoice === 'custom'"
                :value="config.fonts.ui ?? ''"
                :aria-label="t('settings.appearance.customUiFont')"
                :placeholder="t('settings.appearance.customUiFontPlaceholder')"
                spellcheck="false"
                :class="textClass"
                @change="updateFont('ui', ($event.target as HTMLInputElement).value)"
              />
            </div>
          </div>
          <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span class="min-w-0 flex-1 text-sm font-medium" :data-setting-key="'settings.appearance.codeFont'">{{ t('settings.appearance.codeFont') }}</span>
            <input :value="config.fonts.code ?? ''" :placeholder="t('settings.appearance.codeFontPlaceholder')" spellcheck="false" :class="textClass" class="font-mono" @change="updateFont('code', ($event.target as HTMLInputElement).value)" />
          </label>
        </div>

        <details class="group rounded-lg border lg:col-start-1" :open="overrideCount > 0">
          <summary class="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium">
            {{ t('settings.appearance.statusColors') }}
            <span class="text-xs font-normal text-muted-foreground">{{ overrideCount ? t('settings.appearance.customized', {}, overrideCount) : t('settings.appearance.automatic') }}</span>
            <span class="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">{{ t('settings.appearance.show') }}</span>
            <span class="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">{{ t('settings.appearance.hide') }}</span>
          </summary>
          <p class="border-t px-4 py-2.5 text-xs text-muted-foreground">{{ t('settings.appearance.statusColorsHint') }}</p>
          <div class="divide-y border-t">
            <div v-for="item in STATUS_COLORS" :key="item.key" class="flex items-center gap-4 px-4 py-2.5">
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-medium">{{ t(`settings.appearance.status.${item.key}.label`) }}</span>
                <span class="mt-0.5 block text-xs" :class="lowContrast(item.key) ? 'text-warning' : 'text-muted-foreground'">
                  {{ lowContrast(item.key) ? t('settings.appearance.lowContrast') : t(`settings.appearance.status.${item.key}.hint`) }}
                </span>
              </span>
              <button
                v-if="config.semantic[item.key]"
                type="button"
                class="text-xs text-muted-foreground hover:text-foreground"
                @click="setSemantic(item.key, null)"
              >{{ t('settings.appearance.useAutomatic') }}</button>
              <ColorField :model-value="config.semantic[item.key] ?? derived[item.token]" :label="t(`settings.appearance.status.${item.key}.label`)" @update:model-value="setSemantic(item.key, $event)" />
            </div>
          </div>
        </details>

        <div class="space-y-3 lg:col-start-2 lg:row-start-1">
          <ThemePreview :config="config" :variant="editing" :code-font-size="layoutStore.codeFontSize" />
          <div class="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" @click="importing = !importing">{{ t('settings.appearance.import') }}</Button>
            <Button size="sm" variant="outline" @click="copyTheme">{{ t('settings.appearance.copyTheme') }}</Button>
            <Button size="sm" variant="ghost" class="ml-auto" :disabled="presetId === 'graphite' && !config.fonts.ui && !config.fonts.code && overrideCount === 0" @click="reset">{{ t('settings.appearance.reset') }}</Button>
          </div>
          <form v-if="importing" class="flex gap-2" @submit.prevent="applyImport">
            <input
              v-model="importText"
              :aria-label="t('settings.appearance.themeString')"
              placeholder="agentkeeper-theme-v1:…"
              spellcheck="false"
              class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button size="sm" type="submit" :disabled="!importText.trim()">{{ t('settings.appearance.apply') }}</Button>
          </form>
        </div>
      </div>
    </section>

    <section aria-labelledby="text-size-heading" class="space-y-3">
      <h2 id="text-size-heading" class="text-sm font-semibold" :data-setting-key="'settings.appearance.textSize'">{{ t('settings.appearance.textSize') }}</h2>
      <div class="divide-y rounded-lg border">
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.appearance.uiFontSize'">{{ t('settings.appearance.uiFontSize') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.appearance.uiFontSizeHint', { size: UI_FONT_SIZE.default }) }}</span></span>
          <select :value="layoutStore.uiFontSize" :class="selectClass" class="w-24" @change="void layoutStore.setFontSizes({ uiFontSize: Number(($event.target as HTMLSelectElement).value) })">
            <option v-for="size in range(UI_FONT_SIZE)" :key="size" :value="size">{{ t('settings.appearance.px', { size }) }}</option>
          </select>
        </label>
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.appearance.codeFontSize'">{{ t('settings.appearance.codeFontSize') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.appearance.codeFontSizeHint', { size: CODE_FONT_SIZE.default }) }}</span></span>
          <select :value="layoutStore.codeFontSize" :class="selectClass" class="w-24" @change="void layoutStore.setFontSizes({ codeFontSize: Number(($event.target as HTMLSelectElement).value) })">
            <option v-for="size in range(CODE_FONT_SIZE)" :key="size" :value="size">{{ t('settings.appearance.px', { size }) }}</option>
          </select>
        </label>
      </div>
    </section>

    <section aria-labelledby="window-heading" class="space-y-3">
      <h2 id="window-heading" class="text-sm font-semibold" :data-setting-key="'settings.appearance.window'">{{ t('settings.appearance.window') }}</h2>
      <div class="divide-y rounded-lg border">
        <div v-if="layoutStore.isMacOS" class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span id="translucent-sidebar-label" class="block text-sm font-medium" :data-setting-key="'settings.appearance.translucentSidebar'">{{ t('settings.appearance.translucentSidebar') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.appearance.translucentSidebarHint') }}</span></span>
          <Switch :model-value="layoutStore.translucentSidebar" aria-labelledby="translucent-sidebar-label" @update:model-value="void layoutStore.setWindowOptions({ translucentSidebar: $event })" />
        </div>
        <div class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1"><span id="pointer-cursors-label" class="block text-sm font-medium" :data-setting-key="'settings.appearance.pointerCursors'">{{ t('settings.appearance.pointerCursors') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.appearance.pointerCursorsHint') }}</span></span>
          <Switch :model-value="layoutStore.pointerCursors" aria-labelledby="pointer-cursors-label" @update:model-value="void layoutStore.setWindowOptions({ pointerCursors: $event })" />
        </div>
      </div>
    </section>
  </SettingsPage>
</template>
