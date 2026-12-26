<script setup lang="ts">
import { computed, ref } from 'vue'
import { useNow } from '@vueuse/core'
import { Check, ChevronRight, Inbox } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import ApprovalCard from '@/components/transcript/ApprovalCard.vue'
import MachineLabel from '@/components/MachineLabel.vue'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { SidebarMenuButton, useSidebar } from '@/components/ui/sidebar'
import { useAttentionInbox } from '@/composables/useAttentionInbox'
import { useWorkflowGates } from '@/composables/useWorkflows'
import { t } from '@/i18n'
import { ipcErrorMessage } from '@/lib/ipcError'
import { displayPath } from '@shared/runtime-identity'
import type { WorkflowGate } from '@shared/ipc-contract'
import type { AttentionItem } from '@/lib/attentionInbox'
import { formatRelativeTime } from '@/lib/format'

const { isMobile, setOpenMobile } = useSidebar()
const open = ref(false)
const { items, dismiss, openItem, decide } = useAttentionInbox()
const { gates, decide: decideGate } = useWorkflowGates()
const attentionCount = computed(() => items.value.filter(item => item.section === 'attention').length + gates.value.length)
const label = computed(() => t('shell.inbox.count', { count: attentionCount.value }))
const sections = ['attention', 'review', 'completed'] as const
const groups = computed(() => sections.map(section => ({
  section,
  entries: items.value.filter(item => item.section === section),
})).filter(group => group.entries.length))
const now = useNow({ interval: 30_000 })

function openSession(item: AttentionItem) {
  open.value = false
  if (isMobile.value) setOpenMobile(false)
  openItem(item)
}

function onDecision(id: string, optionId: string, message?: string) {
  decide.mutate({ id, optionId, ...(message ? { message } : {}) }, {
    onError: error => toast.error(t('sessions.approval.decideFailed'), { description: error.message }),
  })
}

const dismissing = ref<string | null>(null)

function canDismiss(item: AttentionItem) {
  return item.section !== 'attention' || item.reason === 'limit' || item.reason === 'error'
}

async function onDismiss(item: AttentionItem) {
  dismissing.value = item.id
  try {
    await dismiss(item)
  } catch (error) {
    toast.error(t('sessions.stopped.dismissFailed'), { description: ipcErrorMessage(error) })
  } finally {
    dismissing.value = null
  }
}

async function onGate({ runId, stepId, attempt }: WorkflowGate, approved: boolean) {
  try {
    if (!await decideGate.mutateAsync({ runId, stepId, attempt, approved })) toast.error(t('projectActions.workflows.gateGone'))
  } catch (error) {
    toast.error(t('projectActions.workflows.gateFailed'), { description: ipcErrorMessage(error) })
  }
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetTrigger as-child>
      <SidebarMenuButton size="sm" :is-active="open" :aria-label="label" :title="label">
        <span class="relative flex w-8 shrink-0 justify-center">
          <Inbox class="size-5" />
          <span
            v-if="attentionCount"
            class="absolute -right-1 -top-1 hidden rounded-full bg-primary px-1 text-[10px] leading-3 text-primary-foreground group-data-[collapsible=icon]:block"
          >{{ attentionCount }}</span>
        </span>
        <span class="font-medium">{{ t('shell.inbox.title') }}</span>
        <span
          v-if="attentionCount"
          class="ml-auto rounded-full bg-primary px-1.5 text-xs font-medium tabular-nums text-primary-foreground group-data-[collapsible=icon]:hidden"
        >{{ attentionCount }}</span>
      </SidebarMenuButton>
    </SheetTrigger>
    <SheetContent class="flex w-full flex-col gap-0 p-0 sm:max-w-xl">
      <header class="border-b px-5 py-4 pr-12">
        <SheetTitle>{{ t('shell.inbox.title') }}</SheetTitle>
        <SheetDescription>{{ t('shell.inbox.description') }}</SheetDescription>
      </header>
      <div v-if="!items.length && !gates.length" role="status" class="m-auto space-y-3 text-center text-sm text-muted-foreground">
        <Inbox class="mx-auto size-8" />
        <p>{{ t('shell.inbox.empty') }}</p>
      </div>
      <div v-else class="min-h-0 space-y-6 overflow-y-auto p-4 sm:p-5">
        <section v-if="gates.length">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold">
            {{ t('projectActions.workflows.title') }}
            <span class="text-xs font-normal tabular-nums text-muted-foreground">{{ gates.length }}</span>
          </h3>
          <ul class="divide-y rounded-lg border bg-background">
            <li v-for="gate in gates" :key="`${gate.runId}:${gate.stepId}:${gate.attempt}`" class="space-y-1 p-3" data-testid="inbox-gate">
              <span class="flex items-baseline gap-2 text-xs text-muted-foreground">
                <span class="truncate" :title="displayPath(gate.projectPath)">{{ displayPath(gate.projectPath).split(/[\\/]/).at(-1) }}</span>
                <MachineLabel :of="gate.runId" />
                <span class="ml-auto shrink-0">{{ formatRelativeTime(gate.since, now.getTime()) }}</span>
              </span>
              <span class="block break-words text-sm font-medium">{{ gate.name }}</span>
              <span class="block text-xs font-medium text-warning">{{ t('projectActions.workflows.gateWaiting') }}</span>
              <p class="whitespace-pre-wrap break-words text-sm">{{ gate.prompt }}</p>
              <div class="flex gap-2 pt-1">
                <Button size="sm" :disabled="decideGate.isPending.value" @click="onGate(gate, true)">{{ t('projectActions.workflows.approve') }}</Button>
                <Button size="sm" variant="outline" :disabled="decideGate.isPending.value" @click="onGate(gate, false)">{{ t('projectActions.workflows.reject') }}</Button>
              </div>
            </li>
          </ul>
        </section>
        <section v-for="{ section, entries } in groups" :key="section">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-semibold">
            {{ t(`shell.inbox.section.${section}`) }}
            <span class="text-xs font-normal tabular-nums text-muted-foreground">{{ entries.length }}</span>
          </h3>
          <ul class="divide-y rounded-lg border bg-background">
            <li v-for="item in entries" :key="item.id" class="p-1">
              <div class="flex items-center">
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  @click="openSession(item)"
                >
                  <span class="min-w-0 flex-1 space-y-1">
                    <span class="flex items-baseline gap-2 text-xs text-muted-foreground">
                      <span class="truncate" :title="item.project">{{ item.project }}</span>
                      <MachineLabel :of="item.sessionId" />
                      <span class="ml-auto shrink-0">{{ formatRelativeTime(item.updatedAt, now.getTime()) }}</span>
                    </span>
                    <span class="block break-words text-sm font-medium">{{ item.title }}</span>
                    <span v-if="section === 'attention'" class="block text-xs font-medium" :class="item.reason === 'error' ? 'text-destructive' : 'text-warning'">
                      {{ t(`shell.inbox.reason.${item.reason}`) }}
                    </span>
                    <span v-if="item.detail" class="line-clamp-3 break-words text-xs text-muted-foreground">{{ item.detail }}</span>
                  </span>
                  <ChevronRight class="size-4 shrink-0 text-muted-foreground" />
                </button>
                <Button
                  v-if="canDismiss(item)"
                  variant="ghost"
                  size="icon-sm"
                  class="shrink-0"
                  :aria-label="t('shell.inbox.dismiss', { title: item.title })"
                  :title="t('shell.inbox.dismiss', { title: item.title })"
                  :disabled="dismissing === item.id || (section === 'attention' && item.offline)"
                  @click="onDismiss(item)"
                >
                  <Check />
                </Button>
              </div>
              <ApprovalCard
                v-for="approval in item.approvals"
                :key="approval.id"
                class="m-2 [overflow-wrap:anywhere]"
                :approval="approval"
                :busy="decide.isPending.value || item.offline"
                @decide="(optionId, message) => onDecision(approval.id, optionId, message)"
              />
            </li>
          </ul>
        </section>
      </div>
    </SheetContent>
  </Sheet>
</template>
