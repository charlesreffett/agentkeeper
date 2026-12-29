<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId } from 'vue'
import { useRouter } from 'vue-router'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { Loader2, Sparkles } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { useHarnessAuthGuard } from '@/composables/useHarnessAuthGuard'
import { links } from '@/composables/usePullRequests'
import { applySuggestion, draftOf, submit, suggest, type CreationTarget } from '@/lib/prCreation'
import { ipcErrorMessage } from '@/lib/ipcError'
import { listPRs } from '@/lib/prFeedback'
import { queryKeys } from '@/lib/queryKeys'
import { useRuntimesStore } from '@/stores/runtimes'
import { runtimeOf } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ targets: CreationTarget[]; sessionId: string; workspace: string }>()
const id = useId()
const field = (name: string) => id + name
const router = useRouter()
const queryClient = useQueryClient()
const runtimes = useRuntimesStore()

const selected = ref(0)
const target = computed(() => props.targets[selected.value] ?? props.targets[0]!)
const blocked = computed(() => target.value.state === 'ready' ? ''
  : t(`shell.pr.create.${target.value.state}`, { plugin: target.value.plugin, machine: runtimes.labelOf(target.value.runtimeId) }))

const draft = computed(() => draftOf(props.sessionId))
const busy = computed(() => draft.value.phase !== 'idle')
const context = useQuery(computed(() => ({
  queryKey: queryKeys.pullRequests.context(props.workspace),
  queryFn: () => window.agentkeeper.git.pullRequestContext(props.workspace),
  enabled: !blocked.value,
  refetchOnWindowFocus: true,
  retry: false,
  staleTime: 0,
})))
const branch = computed(() => context.data.value?.branch ?? null)
const base = computed({
  get: () => draft.value.base ?? context.data.value?.baseBranch ?? '',
  set: (value: string) => { draft.value.base = value },
})
const refused = computed(() => {
  if (!context.data.value) return ''
  if (!branch.value) return t('shell.pr.create.detached')
  return branch.value === context.data.value.defaultBranch ? t('shell.pr.create.onDefault', { branch: branch.value }) : ''
})

// GitChanges beside this panel keeps the worktree watched.
const refresh = ({ projectPath }: { projectPath: string }) => { if (projectPath === props.workspace) void context.refetch() }
const stops = [window.agentkeeper.git.onBranchChanged(refresh), window.agentkeeper.git.onStatusChanged(refresh)]
onBeforeUnmount(() => stops.forEach((stop) => stop()))

const openKey = computed(() => queryKeys.pullRequests.open(runtimeOf(props.sessionId), target.value.provider, target.value.repo))
const open = useQuery(computed(() => ({
  queryKey: openKey.value,
  queryFn: () => listPRs(target.value),
  enabled: !blocked.value && !refused.value && !!branch.value,
  retry: false,
})))
// Only a hint: a fork can have a branch of the same name.
const existing = computed(() => open.data.value?.find((pull) => pull.headBranch === branch.value))

const { handleAuthError } = useHarnessAuthGuard()
async function draftText() {
  await suggest(draft.value, { workspace: props.workspace, sessionId: props.sessionId, base: base.value.trim() })
  if (draft.value.error) handleAuthError(new Error(draft.value.error))
}
function linkExisting(number: number) {
  links.value[props.sessionId] = { provider: target.value.provider, repo: target.value.repo, number }
}
async function create() {
  if (!branch.value) return
  const key = openKey.value
  const { sessionId } = props
  const pull = await submit(draft.value, {
    sessionId, workspace: props.workspace, branch: branch.value, base: base.value.trim(), target: { ...target.value },
  })
  // Not an event: the user may have left this session while the request ran.
  if (pull) links.value[sessionId] = pull
  // After a failure too: the pull request may exist although its answer was lost.
  void queryClient.invalidateQueries({ queryKey: key })
}
</script>

<template>
  <div class="space-y-3 [overflow-wrap:anywhere]">
    <div v-if="targets.length > 1" class="space-y-1">
      <label :for="field('repo')" class="block font-medium">{{ t('shell.pr.create.repository') }}</label>
      <select :id="field('repo')" v-model="selected" :disabled="busy" class="w-full rounded border bg-background p-1.5">
        <option v-for="(item, i) in targets" :key="item.provider + item.repo" :value="i">{{ item.repo }}</option>
      </select>
    </div>
    <div v-if="blocked" class="space-y-2">
      <p>{{ blocked }}</p>
      <Button v-if="target.state !== 'server'" type="button" variant="outline" size="sm" class="h-8 text-xs" @click="router.push('/settings/plugins')">{{ t('shell.pr.create.openPlugins') }}</Button>
    </div>
    <p v-else-if="context.isError.value" role="alert" class="text-destructive">{{ ipcErrorMessage(context.error.value) }}</p>
    <p v-else-if="!context.data.value">{{ t('common.state.loading') }}</p>
    <p v-else-if="refused" role="alert">{{ refused }}</p>
    <form v-else class="space-y-3" :aria-label="t('shell.pr.create.open')" @submit.prevent="create">
      <p v-if="existing" class="rounded bg-muted p-2">
        {{ t('shell.pr.create.exists', { number: existing.number, branch: existing.headBranch }) }}
        <button type="button" class="underline" :disabled="busy" @click="linkExisting(existing.number)">{{ t('shell.pr.create.linkExisting') }}</button>
      </p>
      <p v-if="context.data.value.uncommitted" class="text-warning">{{ t('shell.pr.create.uncommitted', { count: context.data.value.uncommitted }, context.data.value.uncommitted) }}</p>
      <fieldset :disabled="busy" class="min-w-0 space-y-3 disabled:opacity-60">
        <div class="space-y-1">
          <label :for="field('base')" class="block font-medium">{{ t('shell.pr.create.base') }}</label>
          <!-- Enter must not submit: a pull request takes a deliberate click. -->
          <input :id="field('base')" v-model="base" name="base" required maxlength="255" :list="field('branches')" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" class="w-full rounded border bg-background p-1.5" @keydown.enter.prevent>
          <datalist :id="field('branches')"><option v-for="name in context.data.value.branches" :key="name" :value="name" /></datalist>
        </div>
        <Button type="button" variant="outline" size="sm" class="h-8 text-xs" :disabled="draft.suggesting || !base.trim()" @click="draftText">
          <Loader2 v-if="draft.suggesting" class="animate-spin" /><Sparkles v-else />
          {{ draft.suggesting ? t('shell.pr.create.suggesting') : t('shell.pr.create.suggest') }}
        </Button>
        <p v-if="draft.offered" role="status">
          {{ t('shell.pr.create.kept') }}
          <button type="button" class="underline" @click="applySuggestion(draft, draft.offered, true)">{{ t('shell.pr.create.replace') }}</button>
        </p>
        <div class="space-y-1">
          <label :for="field('title')" class="block font-medium">{{ t('shell.pr.create.title') }}</label>
          <input :id="field('title')" v-model="draft.title" name="title" required pattern=".*\S.*" maxlength="256" autocomplete="off" class="w-full rounded border bg-background p-1.5" @keydown.enter.prevent>
        </div>
        <div class="space-y-1">
          <label :for="field('body')" class="block font-medium">{{ t('shell.pr.create.body') }}</label>
          <textarea :id="field('body')" v-model="draft.body" name="body" maxlength="65536" class="max-h-96 min-h-28 w-full rounded border bg-background p-1.5 [field-sizing:content]" />
        </div>
        <div class="flex items-center gap-2">
          <input :id="field('draft')" v-model="draft.draft" name="draft" type="checkbox">
          <label :for="field('draft')">{{ t('shell.pr.create.draft') }}</label>
        </div>
      </fieldset>
      <p class="text-muted-foreground">{{ t('shell.pr.create.pushNote', { branch: branch! }) }}</p>
      <p v-if="draft.error" role="alert" class="whitespace-pre-wrap text-destructive">{{ draft.error }}</p>
      <Button type="submit" size="sm" class="h-8 text-xs" :disabled="busy">
        <Loader2 v-if="busy" class="animate-spin" />
        {{ draft.phase === 'pushing' ? t('shell.pr.create.pushing') : draft.phase === 'creating' ? t('shell.pr.create.creating') : draft.draft ? t('shell.pr.create.submitDraft') : t('shell.pr.create.submit') }}
      </Button>
    </form>
  </div>
</template>
