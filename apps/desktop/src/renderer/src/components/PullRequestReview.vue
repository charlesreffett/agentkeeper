<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { PullRequestFeedback } from '@agentkeeper/sdk'
import { t } from '@/i18n'
import { closed, feedbackComposers, invoke, pendingFeedback, readPR, threadExcerpt, type Link } from '@/lib/prFeedback'

const props = defineProps<{ link: Link; pr: PullRequestFeedback; sessionId: string; workspace: string }>()
const emit = defineEmits<{ refresh: [] }>()
const pending = computed(() => pendingFeedback(props.pr))
const busy = ref(false)
const error = ref('')
const replies = ref<Record<string, string>>({})
const reviewers = ref('')
const logs = ref<Record<string, string>>({})
const selectedChecks = ref<string[]>([])
const selected = ref<string[]>([])
const changed = ref(false)
let mounted = true
onBeforeUnmount(() => { mounted = false })
watch(() => props.pr.headSha, () => {
  changed.value = true
  logs.value = {}
  selected.value = []
  selectedChecks.value = []
})
watch(() => pending.value.failed, checks => {
  selectedChecks.value = selectedChecks.value.filter(id => checks.some(check => check.id === id))
})
watch(() => pending.value.open, threads => {
  selected.value = selected.value.filter(id => threads.some(thread => id === thread.id))
})
async function run(task: (head: { number: number; headSha: string }) => Promise<void>) {
  if (busy.value || changed.value) return
  busy.value = true
  error.value = ''
  try {
    await task({ number: props.pr.number, headSha: props.pr.headSha })
  } catch (e) {
    error.value = String(e)
  } finally {
    busy.value = false
  }
}
function loadLog(checkId: string) {
  void run(async head => {
    const text = await invoke(props.link, 'logs', { ...head, checkId })
    if (typeof text === 'string' && head.headSha === props.pr.headSha) logs.value[checkId] = text.slice(-12000)
  })
}
function post(method: 'resolve' | 'reply' | 'requestReview', threadId = '') {
  const body = replies.value[threadId]?.trim()
  const names = reviewers.value.split(',').map(s => s.trim()).filter(Boolean)
  if (method === 'reply' && !body || method === 'requestReview' && !names.length) return
  const action = t(`shell.pr.${method}`)
  if (!window.confirm(action + ' · ' + props.link.repo + ' #' + props.link.number + '?')) return
  void run(async head => {
    await invoke(props.link, method, method === 'requestReview' ? { ...head, reviewers: names } :
      method === 'reply' ? { ...head, threadId, body } : { ...head, threadId })
    if (method === 'reply') delete replies.value[threadId]
    if (method === 'requestReview') reviewers.value = ''
    emit('refresh')
  })
}
function draft(mode: 'investigate' | 'fix' | 'address') {
  const ids = selected.value.slice()
  const checks = selectedChecks.value.slice()
  const original = props.pr
  void run(async head => {
    const fresh = await readPR(props.link)
    const branch = await window.agentkeeper.git.getBranch(props.workspace)
    if (!mounted) return
    if (fresh.headSha !== head.headSha || JSON.stringify(original) !== JSON.stringify(fresh)) {
      emit('refresh')
      throw new Error(t('shell.pr.changed'))
    }
    if (branch !== fresh.headBranch) throw new Error(t('shell.pr.branch', { branch: fresh.headBranch }))
    const { failed, open } = pendingFeedback(fresh)
    const excerpts = mode === 'address'
      ? open.filter(th => !ids.length || ids.includes(th.id)).map(threadExcerpt)
      : failed.filter(c => !checks.length || checks.includes(c.id)).map(c => [c.name, c.url, logs.value[c.id]?.slice(-4000)].filter(Boolean).join('\n'))
    if (!excerpts.length) throw new Error(t('shell.pr.changed'))
    const quote = [fresh.repo + ' #' + fresh.number + ' @ ' + head.headSha, ...excerpts].join('\n\n')
    if (quote.length > 30000) throw new Error(t('shell.pr.large'))
    const instruction = t(`shell.pr.${mode}`) + '. ' + t('shell.pr.instructions')
    if (!feedbackComposers.get(props.sessionId)?.(quote, instruction)) throw new Error(t('shell.pr.unavailable'))
  })
}
</script>

<template>
  <div class="space-y-2 [overflow-wrap:anywhere]">
    <p class="font-medium">{{ pr.title }}</p>
    <p class="text-muted-foreground">{{ pr.headBranch }} → {{ pr.baseBranch }} · {{ pr.headSha.slice(0, 8) }}</p>
    <button v-if="changed" class="text-warning underline" @click="changed = false; error = ''">{{ t('shell.pr.changed') }}</button>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <p v-if="closed(pr)">{{ t('shell.pr.closed') }}</p>
    <fieldset :disabled="busy || changed || closed(pr)" class="min-w-0 space-y-2 disabled:opacity-60">
      <details open>
        <summary class="cursor-pointer font-semibold">{{ t('shell.pr.checks') }} ({{ pr.checks.length }})</summary>
        <div v-for="check in pr.checks" :key="check.id" class="mt-1">
          <input v-if="check.state === 'fail'" v-model="selectedChecks" type="checkbox" :value="check.id" :aria-label="t('shell.pr.select') + ' ' + check.name">
          <span :class="check.state === 'fail' && 'text-destructive'">{{ t(`shell.pr.${check.state}`) }} · {{ check.name }}</span>
          <button v-if="check.state === 'fail'" class="ml-2 underline" @click="loadLog(check.id)">{{ t('shell.pr.logs') }}</button>
          <pre v-if="logs[check.id]" class="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted p-2">{{ logs[check.id] }}</pre>
        </div>
        <div v-if="pending.failed.length" class="mt-2 flex flex-wrap gap-2">
          <span>{{ selectedChecks.length || pending.failed.length }}/{{ pending.failed.length }}</span>
          <button class="underline" @click="draft('investigate')">{{ t('shell.pr.investigate') }}</button>
          <button class="underline" @click="draft('fix')">{{ t('shell.pr.fix') }}</button>
        </div>
      </details>
      <details open>
        <summary class="cursor-pointer font-semibold">{{ t('shell.pr.threads') }} ({{ pending.open.length }}/{{ pr.threads.length }})</summary>
        <details v-for="th in pr.threads" :key="th.id" class="mt-2 rounded border p-2">
          <summary class="cursor-pointer">{{ th.path }} {{ th.line }} · {{ th.resolved ? t('shell.pr.resolved') : th.outdated ? t('shell.pr.outdated') : t('shell.pr.open') }}</summary>
          <p v-for="(comment, i) in th.comments" :key="i" class="my-2 whitespace-pre-wrap"><strong>{{ comment.author }}</strong> {{ comment.body }}</p>
          <template v-if="!th.resolved && !th.outdated">
            <label><input v-model="selected" type="checkbox" :value="th.id"> {{ t('shell.pr.select') }}</label>
            <textarea v-model="replies[th.id]" class="my-1 w-full rounded border bg-background p-1" :placeholder="t('shell.pr.reply')" />
            <button class="mr-3 underline disabled:opacity-50" :disabled="!replies[th.id]?.trim()" @click="post('reply', th.id)">{{ t('shell.pr.reply') }}</button>
            <button class="underline" @click="post('resolve', th.id)">{{ t('shell.pr.resolve') }}</button>
          </template>
        </details>
        <button v-if="pending.open.length" class="mt-2 underline" @click="draft('address')">{{ t('shell.pr.address') }} ({{ selected.length || pending.open.length }})</button>
      </details>
      <p v-if="pending.count" class="text-muted-foreground">{{ t('shell.pr.draft') }}</p>
      <input v-model="reviewers" class="w-full rounded border bg-background p-1" :placeholder="t('shell.pr.reviewers')">
      <button class="underline disabled:opacity-50" :disabled="!reviewers.trim()" @click="post('requestReview')">{{ t('shell.pr.requestReview') }}</button>
    </fieldset>
  </div>
</template>
