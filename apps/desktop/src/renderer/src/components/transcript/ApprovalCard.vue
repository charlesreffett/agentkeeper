<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import TextBlock from '@/components/transcript/TextBlock.vue'
import { t } from '@/i18n'
import { isGeneralProject, type Approval } from '@shared/ipc-contract'
import { suggestPrefix } from '@/lib/policyPattern'
import { useAddPolicyRule } from '@/composables/usePolicy'
import { displayPath } from '@shared/runtime-identity'
import { toast } from 'vue-sonner'
import type { MessageKey } from '@shared/i18n/messages'

const props = defineProps<{
  approval: Approval
  busy?: boolean
  /** Enables "always allow" for commands; rules are written to this project. */
  projectPath?: string | null
}>()

const emit = defineEmits<{
  decide: [optionId: string, message?: string]
}>()

const reason = ref('')
const request = computed(() => props.approval.request)
const kindLabel = computed(() => t(`sessions.approval.kind.${request.value.kind}` as MessageKey))
const diffLines = computed(() => request.value.diff?.split('\n') ?? [])

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'text-muted-foreground'
  if (line.startsWith('@@')) return 'text-muted-foreground/70'
  if (line.startsWith('+')) return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  if (line.startsWith('-')) return 'bg-red-500/10 text-red-700 dark:text-red-300'
  return ''
}

const addRule = useAddPolicyRule()
const allowOnce = computed(() =>
  request.value.options.find(o => o.decision === 'allow' && o.scope === 'once') ?? request.value.options.find(o => o.decision === 'allow'))
const alwaysPrefix = computed(() =>
  request.value.kind === 'command' && request.value.command && props.projectPath && !isGeneralProject(props.projectPath)
    ? suggestPrefix(request.value.command)
    : [])

async function alwaysAllow() {
  const prefix = alwaysPrefix.value.join(' ')
  if (!allowOnce.value || !props.projectPath) return
  if (!window.confirm(t('sessions.approval.alwaysAllowConfirm', { prefix }))) return
  try {
    await addRule.mutateAsync({ scope: 'project', target: props.projectPath, rule: { pattern: [...alwaysPrefix.value], decision: 'allow' } })
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return
  }
  emit('decide', allowOnce.value.id)
}

function choose(optionId: string, decision: 'allow' | 'deny') {
  emit('decide', optionId, decision === 'deny' ? reason.value.trim() || undefined : undefined)
}
</script>

<template>
  <article
    class="rounded-md border border-amber-500/40 bg-amber-500/5 p-4 text-sm"
    :aria-label="kindLabel"
  >
    <header class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span class="text-xs font-medium text-amber-700 dark:text-amber-300">{{ kindLabel }}</span>
      <span v-if="approval.agentLabel" class="text-xs text-muted-foreground">{{ t('sessions.approval.from', { agent: approval.agentLabel }) }}</span>
      <span v-if="request.subagent" class="text-xs text-muted-foreground">{{ t('sessions.approval.subagent', { label: request.subagent.label }) }}</span>
    </header>

    <p class="mt-1 font-medium break-words">{{ request.title }}</p>

    <pre
      v-if="request.command"
      class="mt-2 max-h-48 overflow-auto rounded bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all select-text"
    >{{ request.command }}</pre>
    <p v-if="request.command && request.cwd" class="mt-1 text-xs text-muted-foreground font-mono truncate">
      {{ t('sessions.approval.workingDir', { path: displayPath(request.cwd) }) }}
    </p>

    <div
      v-if="diffLines.length"
      class="mt-2 max-h-72 overflow-auto rounded bg-muted py-2 font-mono text-xs select-text"
    >
      <div v-for="(line, i) in diffLines" :key="i" class="px-3 whitespace-pre-wrap break-all" :class="lineClass(line)">{{ line || ' ' }}</div>
    </div>

    <div v-if="request.plan" class="mt-2 max-h-96 overflow-auto rounded border bg-background p-3">
      <TextBlock :block="{ type: 'text', text: request.plan }" />
    </div>

    <input
      v-model="reason"
      type="text"
      class="mt-3 w-full rounded border bg-background px-2 py-1 text-xs"
      :placeholder="t('sessions.approval.reasonPlaceholder')"
      :disabled="busy"
    />

    <div class="mt-3 flex flex-wrap gap-2">
      <Button
        v-for="option in request.options"
        :key="option.id"
        size="sm"
        :variant="option.decision === 'deny' ? 'outline' : option.scope === 'once' ? 'default' : 'secondary'"
        :disabled="busy"
        @click="choose(option.id, option.decision)"
      >
        {{ option.label }}
      </Button>
      <Button
        v-if="alwaysPrefix.length && allowOnce"
        size="sm"
        variant="ghost"
        :disabled="busy || addRule.isPending.value"
        @click="alwaysAllow"
      >
        {{ t('sessions.approval.alwaysAllow', { prefix: alwaysPrefix.join(' ') }) }}
      </Button>
    </div>
  </article>
</template>
