<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import ScopeBar from '@/components/ScopeBar.vue'
import UsageRetentionSection from '@/components/settings/UsageRetentionSection.vue'
import { usePageScope } from '@/composables/usePageScope'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { formatters, t } from '@/i18n'

const { scope, options, setScope, pickAndAdd, label, color, isProject, currentProject } = usePageScope('settings-data', { includeGlobal: true })
const { invalidateAll } = useSettingsQuery()
const projectPath = computed(() => isProject.value ? currentProject.value?.path ?? '' : '')
const resetApp = ref(false)
const resetProject = ref(false)
const resetGlobal = ref(false)
const resetting = ref(false)
const message = ref<string | null>(null)
const canReset = computed(() => resetApp.value || resetGlobal.value || (resetProject.value && !!projectPath.value))

async function resetSelected() {
  if (!canReset.value) return
  const scopes = [resetApp.value && t('settings.data.scope.app'), resetProject.value && projectPath.value && t('settings.data.scope.project'), resetGlobal.value && t('settings.data.scope.global')].filter((s): s is string => !!s)
  if (!window.confirm(t('settings.data.confirmReset', { scopes: formatters.value.list(scopes) }))) return
  resetting.value = true
  try {
    const result = await window.agentkeeper.reset.execute({
      appSettings: resetApp.value,
      projectDefinitions: resetProject.value && projectPath.value ? { projectPath: projectPath.value } : null,
      globalDefinitions: resetGlobal.value,
    })
    const cleared = [result.appSettingsCleared && t('settings.data.scope.app'), result.projectDefinitionsCleared && t('settings.data.scope.project'), result.globalDefinitionsCleared && t('settings.data.scope.global')].filter((s): s is string => !!s)
    const clearedText = formatters.value.list(cleared)
    message.value = result.errors.length
      ? t('settings.data.clearedWithErrors', { cleared: clearedText || t('settings.data.nothing'), errors: result.errors.join('; ') })
      : t('settings.data.cleared', { cleared: clearedText })
    resetApp.value = resetProject.value = resetGlobal.value = false
    invalidateAll()
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  } finally {
    resetting.value = false
  }
}
</script>

<template>
  <SettingsPage :title="t('settings.sections.data')" :description="t('settings.data.description')">
    <template #actions><ScopeBar :scope="scope" :options="options" :label="label" :color="color" @select="setScope" @pick-and-add="pickAndAdd" /></template>
    <UsageRetentionSection />
    <section class="space-y-3" aria-labelledby="reset-heading">
      <div><h2 id="reset-heading" class="text-sm font-semibold text-destructive" :data-setting-key="'settings.data.dangerZone'">{{ t('settings.data.dangerZone') }}</h2><p class="mt-1 text-xs text-muted-foreground">{{ t('settings.data.dangerZoneHint') }}</p></div>
      <div class="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
        <label class="flex items-start gap-3"><input v-model="resetApp" type="checkbox" class="mt-0.5 size-4 rounded border-input"><span><span class="block text-sm font-medium" :data-setting-key="'settings.data.appSettings'">{{ t('settings.data.appSettings') }}</span><span class="block text-xs text-muted-foreground">{{ t('settings.data.appSettingsHint') }}</span></span></label>
        <!-- i18n-ignore: paths -->
        <label v-if="projectPath" class="flex items-start gap-3"><input v-model="resetProject" type="checkbox" class="mt-0.5 size-4 rounded border-input"><span class="min-w-0"><span class="block text-sm font-medium" :data-setting-key="'settings.data.projectDefinitions'">{{ t('settings.data.projectDefinitions') }}</span><span class="block truncate font-mono text-xs text-muted-foreground">{{ projectPath }}/.agentkeeper/</span></span></label>
        <!-- i18n-ignore: paths -->
        <label class="flex items-start gap-3"><input v-model="resetGlobal" type="checkbox" class="mt-0.5 size-4 rounded border-input"><span><span class="block text-sm font-medium" :data-setting-key="'settings.data.globalDefinitions'">{{ t('settings.data.globalDefinitions') }}</span><span class="block font-mono text-xs text-muted-foreground">~/.agentkeeper/</span></span></label>
        <p v-if="message" class="rounded-md border bg-background/70 px-3 py-2 text-xs" role="status">{{ message }}</p>
        <div class="flex justify-end"><Button variant="destructive" size="sm" :disabled="!canReset || resetting" @click="resetSelected">{{ resetting ? t('settings.data.resetting') : t('settings.data.resetSelected') }}</Button></div>
      </div>
    </section>
  </SettingsPage>
</template>
