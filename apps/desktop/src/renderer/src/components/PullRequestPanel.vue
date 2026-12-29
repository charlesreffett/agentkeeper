<script setup lang="ts">
import { computed, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { GitPullRequest, GitPullRequestCreate, RefreshCw, Unlink } from 'lucide-vue-next'
import { linkOf, links, usePullRequestCreationTargets, usePullRequestTargets } from '@/composables/usePullRequests'
import { feedbackQuery, listPRs } from '@/lib/prFeedback'
import { queryKeys } from '@/lib/queryKeys'
import { runtimeOf } from '@shared/runtime-identity'
import { t } from '@/i18n'
import type { LiveSession } from '@/stores/sessions'
import PullRequestCreate from './PullRequestCreate.vue'
import PullRequestReview from './PullRequestReview.vue'

const props = defineProps<{ session: LiveSession; workspace: string }>()
const targets = usePullRequestTargets()
const repos = computed(() => targets(props.session.projectPath))
const selected = ref(0)
const target = computed(() => repos.value[selected.value] ?? repos.value[0])
const link = computed(() => {
  const saved = linkOf(props.session.localId)
  return saved && repos.value.some(t => t.provider === saved.provider && t.repo === saved.repo) ? saved : undefined
})
const picking = ref(false)
const creationTargets = usePullRequestCreationTargets()
const creatable = computed(() => creationTargets(props.session.projectPath))
const creating = ref(false)
function toggle(section: 'link' | 'create') {
  picking.value = section === 'link' && !picking.value
  creating.value = section === 'create' && !creating.value
}
const list = useQuery(computed(() => {
  const repo = target.value
  return {
    queryKey: queryKeys.pullRequests.open(runtimeOf(props.session.localId), repo?.provider, repo?.repo),
    queryFn: () => listPRs(repo!),
    enabled: picking.value && !!repo && !link.value,
    retry: false,
  }
}))
function connect(number: number) {
  if (target.value) links.value[props.session.localId] = { provider: target.value.provider, repo: target.value.repo, number }
  picking.value = false
}
const detail = useQuery(computed(() => ({
  ...feedbackQuery(link.value ?? { runtimeId: runtimeOf(props.session.localId), provider: '', repo: '', number: 0 }),
  enabled: !!link.value,
})))
function unlink() {
  creating.value = false
  delete links.value[props.session.localId]
}
</script>

<template>
  <section v-if="repos.length || creatable.length" class="mb-3 space-y-2 border-b pb-3 text-xs">
    <header class="flex items-center gap-2">
      <GitPullRequest class="size-4" />
      <div v-if="!link" class="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        <button v-if="repos.length" class="font-semibold hover:underline" :aria-expanded="picking" @click="toggle('link')">{{ t('shell.pr.link') }}</button>
        <button v-if="creatable.length" class="flex items-center gap-1 font-semibold hover:underline" :aria-expanded="creating" @click="toggle('create')">
          <GitPullRequestCreate class="size-4" />{{ t('shell.pr.create.open') }}
        </button>
      </div>
      <template v-else>
        <span class="flex-1 truncate font-semibold">{{ link.repo }} #{{ link.number }}</span>
        <button :title="t('shell.pr.refresh')" :aria-label="t('shell.pr.refresh')" @click="detail.refetch()"><RefreshCw class="size-4" :class="detail.isFetching.value && 'animate-spin'" /></button>
        <button :title="t('shell.pr.unlink')" :aria-label="t('shell.pr.unlink')" @click="unlink"><Unlink class="size-4" /></button>
      </template>
    </header>
    <template v-if="!link && picking">
      <select v-model="selected" class="w-full rounded border bg-background p-1" :aria-label="t('shell.pr.link')">
        <option v-for="(repo, i) in repos" :key="repo.provider + repo.repo" :value="i">{{ repo.repo }}</option>
      </select>
      <p v-if="list.isFetching.value">{{ t('common.state.loading') }}</p>
      <button v-else-if="list.isError.value" @click="list.refetch()">{{ list.error.value?.message }} · {{ t('common.action.retry') }}</button>
      <p v-else-if="!list.data.value?.length">{{ t('shell.pr.empty') }}</p>
      <button v-for="pr in list.data.value" :key="pr.number" class="block w-full rounded p-1 text-left hover:bg-muted" @click="connect(pr.number)">
        #{{ pr.number }} {{ pr.title }}
        <span class="block truncate text-muted-foreground">{{ pr.headBranch }} → {{ pr.baseBranch }}</span>
      </button>
    </template>
    <PullRequestCreate v-if="!link && creating && creatable.length" :targets="creatable" :session-id="session.localId" :workspace="workspace" />
    <template v-if="link">
      <p v-if="detail.isError.value" role="alert" class="break-words text-destructive">{{ detail.error.value?.message }}</p>
      <PullRequestReview v-else-if="detail.data.value" :key="JSON.stringify(link)" :link="link" :pr="detail.data.value"
        :session-id="session.localId" :workspace="workspace" @refresh="detail.refetch()" />
      <p v-else>{{ t('common.state.loading') }}</p>
    </template>
  </section>
</template>
