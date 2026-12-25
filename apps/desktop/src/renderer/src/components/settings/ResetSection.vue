<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { Button } from '@/components/ui/button'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useRuntimesStore } from '@/stores/runtimes'
import { queryKeys } from '@/lib/queryKeys'
import { isGeneralProject } from '@shared/ipc-contract'
import { displayPath, runtimeOf, type RuntimeId } from '@shared/runtime-identity'
import { formatters, t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()

const queryClient = useQueryClient()
const runtimes = useRuntimesStore()
const { projects } = useProjectsQuery()
const ownProjects = computed(() => projects.value.filter((project) => runtimeOf(project.path) === props.runtimeId && !isGeneralProject(project.path)))
const projectPath = ref('')
const resetApp = ref(false)
const resetProject = ref(false)
const resetGlobal = ref(false)
const resetting = ref(false)
const message = ref<string | null>(null)
const canReset = computed(() => resetApp.value || resetGlobal.value || (resetProject.value && !!projectPath.value))

async function resetSelected() {
  if (!canReset.value) return
  const scopes = [resetApp.value && t('settings.data.scope.app'), resetProject.value && projectPath.value && t('settings.data.scope.project'), resetGlobal.value && t('settings.data.scope.global')].filter((s): s is string => !!s)
  const question = t('settings.data.confirmReset', { scopes: formatters.value.list(scopes) })
  if (!window.confirm(runtimes.several ? `${runtimes.labelOf(props.runtimeId)}\n\n${question}` : question)) return
  resetting.value = true
  try {
    const result = await window.agentkeeper.reset.execute(props.runtimeId, {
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
    void queryClient.invalidateQueries({ queryKey: queryKeys.runtime.all(props.runtimeId) })
    void queryClient.invalidateQueries({ queryKey: queryKeys.settings.client() })
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  } finally {
    resetting.value = false
  }
}
</script>

<template>
  <section class="space-y-3" aria-labelledby="reset-heading">
    <div><h2 id="reset-heading" class="text-sm font-semibold text-destructive" :data-setting-key="'settings.data.dangerZone'">{{ t('settings.data.dangerZone') }}</h2><p class="mt-1 text-xs text-muted-foreground">{{ t('settings.data.dangerZoneHint') }}</p></div>
    <div class="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
      <label class="flex items-start gap-3"><input v-model="resetApp" type="checkbox" class="mt-0.5 size-4 rounded border-input"><span><span class="block text-sm font-medium" :data-setting-key="'settings.data.appSettings'">{{ t('settings.data.appSettings') }}</span><span class="block text-xs text-muted-foreground">{{ t('settings.data.appSettingsHint') }}</span></span></label>
      <div v-if="ownProjects.length" class="flex items-start gap-3">
          <input id="reset-project" v-model="resetProject" type="checkbox" :disabled="!projectPath" class="mt-0.5 size-4 rounded border-input">
          <div class="min-w-0 flex-1 space-y-1">
            <label for="reset-project" class="block text-sm font-medium" :data-setting-key="'settings.data.projectDefinitions'">{{ t('settings.data.projectDefinitions') }}</label>
            <select v-model="projectPath" :aria-label="t('projectActions.settings.project')" class="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-60" @change="resetProject = !!projectPath">
              <option value="">{{ t('plugins.workItem.selectProject') }}</option>
              <option v-for="project in ownProjects" :key="project.path" :value="project.path">{{ project.name }}</option>
            </select>
            <!-- i18n-ignore: paths -->
            <span v-if="projectPath" class="block truncate font-mono text-xs text-muted-foreground">{{ displayPath(projectPath) }}/.agentkeeper/</span>
          </div>
        </div>
      <!-- i18n-ignore: paths -->
      <label class="flex items-start gap-3"><input v-model="resetGlobal" type="checkbox" class="mt-0.5 size-4 rounded border-input"><span><span class="block text-sm font-medium" :data-setting-key="'settings.data.globalDefinitions'">{{ t('settings.data.globalDefinitions') }}</span><span class="block font-mono text-xs text-muted-foreground">~/.agentkeeper/</span></span></label>
      <p v-if="message" class="rounded-md border bg-background/70 px-3 py-2 text-xs" role="status">{{ message }}</p>
      <div class="flex justify-end"><Button variant="destructive" size="sm" :disabled="!canReset || resetting" @click="resetSelected">{{ resetting ? t('settings.data.resetting') : t('settings.data.resetSelected') }}</Button></div>
    </div>
  </section>
</template>
