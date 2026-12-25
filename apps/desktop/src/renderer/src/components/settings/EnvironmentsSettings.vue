<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { EnvironmentInfo } from '@shared/environments'
import { isGeneralProject, type RuntimeInfo } from '@shared/ipc-contract'
import { rawOf, runtimeOf, type RuntimeId } from '@shared/runtime-identity'
import { Button } from '@/components/ui/button'
import EnvironmentDestroyDialog from '@/components/settings/EnvironmentDestroyDialog.vue'
import { useEnvironments } from '@/composables/useEnvironments'
import { requestTrust, requestTrustFor, useProjectActionsState } from '@/composables/useProjectActions'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { formatters, t } from '@/i18n'
import { useRuntimesStore } from '@/stores/runtimes'

const props = defineProps<{ runtimeId: RuntimeId }>()
const runtimes = useRuntimesStore()

const { projects } = useProjectsQuery()
const realProjects = computed(() => projects.value.filter((project) => !isGeneralProject(project.path) && runtimeOf(project.path) === props.runtimeId))
const projectPath = ref<string | null>(null)
watch(realProjects, (list) => {
  if (!projectPath.value || !list.some((project) => project.path === projectPath.value)) projectPath.value = list[0]?.path ?? null
}, { immediate: true })

const { data: config } = useProjectActionsState(projectPath)
const { environments, create, act, findOrphans } = useEnvironments(() => props.runtimeId)
const names = ref<Record<string, string>>({})
const destroying = ref<EnvironmentInfo | null>(null)

function report(error: unknown, path: string) {
  toast.error(error instanceof Error ? error.message : String(error))
  // Opens the review when the commands are what stopped it; otherwise does nothing.
  void requestTrustFor(path).catch(() => {})
}

async function createFrom(recipeId: string) {
  const path = projectPath.value
  if (!path) return
  try {
    const name = names.value[recipeId]?.trim()
    await create.mutateAsync({ projectPath: path, recipeId, ...(name ? { name } : {}) })
    names.value[recipeId] = ''
  } catch (error) {
    report(error, path)
  }
}

async function searchLeftovers(recipeId: string) {
  const path = projectPath.value
  if (!path) return
  try {
    const found = await findOrphans.mutateAsync({ projectPath: path, recipeId })
    toast(found.length ? t('environments.orphansFound', {}, found.length) : t('environments.noOrphans'))
  } catch (error) {
    report(error, path)
  }
}

type Action = Parameters<typeof act.mutateAsync>[0]['action']
async function run(environment: EnvironmentInfo, action: Action) {
  try {
    await act.mutateAsync({ id: environment.id, action })
  } catch (error) {
    report(error, environment.projectPath)
  }
}

/** The saved connection to an environment, unless it is turned off. */
function connectionTo(environment: EnvironmentInfo): RuntimeInfo | undefined {
  return runtimes.list.find(({ connection }) => connection?.enabled
    && connection.environment?.managedBy === props.runtimeId && connection.environment.id === rawOf(environment.id))
}

const dot = { creating: 'bg-amber-500', ready: 'bg-emerald-500', suspended: 'bg-muted-foreground', failed: 'bg-destructive', destroyed: 'bg-muted-foreground/40' } as const
</script>

<template>
  <div class="space-y-6">
    <section class="space-y-3" aria-labelledby="environment-recipes">
      <div class="flex items-center gap-3">
        <h2 id="environment-recipes" class="flex-1 text-sm font-semibold" :data-setting-key="'environments.recipes'">{{ t('environments.recipes') }}</h2>
        <label v-if="realProjects.length" class="text-xs">
          <span class="sr-only">{{ t('environments.project') }}</span>
          <select v-model="projectPath" data-testid="environment-project" class="rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:border-ring focus:outline-none">
            <option v-for="project in realProjects" :key="project.path" :value="project.path">{{ project.name }}</option>
          </select>
        </label>
      </div>
      <p v-if="!realProjects.length" class="text-xs text-muted-foreground">{{ t('environments.noProjects') }}</p>
      <template v-else-if="config">
        <p v-if="!config.environments.length" class="text-xs text-muted-foreground">{{ t('environments.noRecipes') }}</p>
        <div v-else-if="config.trust === 'untrusted'" class="flex items-center gap-3 rounded-lg border px-4 py-3">
          <p class="flex-1 text-sm">{{ t('environments.needsReview') }}</p>
          <Button size="sm" data-testid="environment-review" @click="requestTrust(config)">{{ t('environments.review') }}</Button>
        </div>
        <ul v-if="config.environments.length" class="divide-y rounded-lg border">
          <li v-for="recipe in config.environments" :key="recipe.id" class="flex flex-wrap items-center gap-2 px-4 py-3">
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium">{{ recipe.label ?? recipe.id }}</span>
              <span v-if="recipe.idleSuspendMinutes" class="block text-xs text-muted-foreground">{{ t('environments.idleSuspend', { minutes: recipe.idleSuspendMinutes }) }}</span>
            </span>
            <input v-model="names[recipe.id]" type="text" maxlength="80" :aria-label="t('environments.name')" :placeholder="t('environments.name')" class="w-44 rounded-md border border-input bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <Button v-if="recipe.commands.list" size="sm" variant="outline" :disabled="config.trust !== 'trusted' || findOrphans.isPending.value" @click="searchLeftovers(recipe.id)">{{ t('environments.findOrphans') }}</Button>
            <Button size="sm" :disabled="config.trust !== 'trusted' || create.isPending.value" :data-testid="`environment-create-${recipe.id}`" @click="createFrom(recipe.id)">{{ t('environments.create') }}</Button>
          </li>
        </ul>
      </template>
    </section>

    <section class="space-y-3" aria-labelledby="environment-list">
      <h2 id="environment-list" class="text-sm font-semibold" :data-setting-key="'environments.existing'">{{ t('environments.existing') }}</h2>
      <p v-if="!environments.length" class="text-xs text-muted-foreground">{{ t('environments.none') }}</p>
      <template v-else>
        <p class="text-xs text-muted-foreground">{{ t('environments.connectNote') }}</p>
        <ul class="divide-y rounded-lg border">
          <li v-for="environment in environments" :key="environment.id" class="space-y-2 px-4 py-3" :data-testid="`environment-${rawOf(environment.id)}`" :data-state="environment.state">
            <div class="flex items-start gap-3">
              <span class="mt-1.5 size-2 shrink-0 rounded-full" :class="dot[environment.state]" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium">
                  {{ environment.name }}
                  <span v-if="environment.orphan" class="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-normal text-amber-700 dark:text-amber-300">{{ t('environments.orphan') }}</span>
                </p>
                <p class="text-xs text-muted-foreground">
                  <span role="status">{{ environment.operation ? t(`environments.operation.${environment.operation}`) : t(`environments.state.${environment.state}`) }}</span>
                  <span v-if="environment.destination" class="ml-2 font-mono">{{ environment.destination.user }}@{{ environment.destination.host }}:{{ environment.destination.port }}</span>
                </p>
                <p v-if="environment.lastCheck" class="text-xs text-muted-foreground">
                  {{ t('environments.lastCheck', { state: t(`environments.providerState.${environment.lastCheck.state}`), when: formatters.relative(environment.lastCheck.at) }) }}
                </p>
                <p v-if="environment.error" class="break-words text-xs text-destructive">{{ environment.error }}</p>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 pl-5">
              <Button v-if="environment.operation && environment.operation !== 'destroy'" size="sm" variant="outline" @click="run(environment, 'cancel')">{{ t('environments.cancel') }}</Button>
              <template v-else-if="!environment.operation">
                <template v-if="environment.state === 'ready'">
                  <Button v-if="connectionTo(environment)?.state === 'connected'" size="sm" disabled data-testid="environment-connected">{{ t('environments.connected') }}</Button>
                  <Button v-else size="sm" data-testid="environment-connect" @click="run(environment, 'connect')">{{ t('environments.connect') }}</Button>
                </template>
                <Button v-if="environment.state === 'ready' && environment.canSuspend" size="sm" variant="outline" data-testid="environment-suspend" @click="run(environment, 'suspend')">{{ t('environments.suspend') }}</Button>
                <Button v-if="environment.state === 'suspended'" size="sm" data-testid="environment-open" @click="run(environment, 'connect')">{{ t('environments.connect') }}</Button>
                <Button v-if="environment.state === 'suspended'" size="sm" variant="outline" data-testid="environment-resume" @click="run(environment, 'resume')">{{ t('environments.resume') }}</Button>
                <Button v-if="environment.state !== 'destroyed'" size="sm" variant="outline" data-testid="environment-check" @click="run(environment, 'check')">{{ t('environments.check') }}</Button>
                <Button v-if="environment.state !== 'destroyed'" size="sm" variant="outline" class="text-destructive" data-testid="environment-destroy" @click="destroying = environment">{{ t('environments.destroy') }}</Button>
                <Button v-else size="sm" variant="outline" data-testid="environment-forget" @click="run(environment, 'forget')">{{ t('environments.forget') }}</Button>
              </template>
            </div>
            <details v-if="environment.outputTail" class="pl-5 text-xs">
              <summary class="cursor-pointer text-muted-foreground">{{ t('environments.output') }}</summary>
              <pre class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-code px-2 py-1.5 font-mono text-code-foreground">{{ environment.outputTail }}</pre>
            </details>
          </li>
        </ul>
      </template>
    </section>
    <EnvironmentDestroyDialog :environment="destroying" :runtime-id="runtimeId" @close="destroying = null" />
  </div>
</template>
