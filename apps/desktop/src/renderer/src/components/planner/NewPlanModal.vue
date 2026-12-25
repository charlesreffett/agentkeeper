<script setup lang="ts">
import { t } from '@/i18n'
import { buildNewPlanPrompt } from '@shared/prompts/planner'
import { nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { usePageScope } from '@/composables/usePageScope'
import { rawOf } from '@shared/runtime-identity'
import { useSessionStore } from '@/stores/sessions'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
// Plans are project-bound — the modal creates in the planner's scoped project.
const { scope, isProject } = usePageScope('planner')
const sessionStore = useSessionStore()

const dialog = ref<HTMLDialogElement | null>(null)
const title = ref('')
const externalRef = ref('')
const description = ref('')
const submitting = ref(false)
const submitError = ref<string | null>(null)

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      title.value = ''
      externalRef.value = ''
      description.value = ''
      submitting.value = false
      submitError.value = null
      await nextTick()
      dialog.value?.showModal()
    } else {
      dialog.value?.close()
    }
  },
)

async function submit() {
  if (!title.value.trim() || !isProject.value) return
  submitting.value = true
  submitError.value = null
  try {
    const ref = externalRef.value.trim() || `TASK-${Date.now().toString(36).toUpperCase().slice(-5)}`
    const planTitle = `${ref}: ${title.value.trim()}`

    const plan = await window.agentkeeper.plans.create(scope.value, {
      title: planTitle,
      planRef: ref,
      status: 'drafting',
      estimatedMinutes: 0,
      steps: [],
      prompt: description.value.trim() || undefined,
    })

    const prompt = buildNewPlanPrompt(rawOf(plan.id), ref, title.value.trim(), planTitle, description.value.trim())

    await sessionStore.start({
      projectPath: scope.value,
      initialPrompt: prompt,
    })

    emit('close')
    void router.push(`/planner/${plan.id}`)
  } catch (err) {
    submitError.value = err instanceof Error ? err.message : String(err)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="rounded-lg p-0 bg-popover text-foreground border border-popover-border backdrop:bg-black/25 backdrop:backdrop-blur-md max-w-lg w-full shadow-dialog"
    @close="emit('close')"
    @cancel="emit('close')"
  >
    <div class="flex flex-col">
      <header class="flex items-start justify-between px-4 py-3 border-b border-border gap-3">
        <div>
          <span class="font-semibold text-sm">{{ t('planner.newPlan.planWithClaude') }}</span>
          <p class="text-xs text-muted-foreground mt-0.5">
            {{ t('planner.newPlan.description') }}
          </p>
        </div>
        <button
          class="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none shrink-0 mt-0.5"
          @click="emit('close')"
        >
          ×
        </button>
      </header>

      <form class="p-4 space-y-4" @submit.prevent="void submit()">
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground" for="plan-title">
            {{ t('planner.newPlan.titleLabel') }} <span class="text-destructive">*</span>
          </label>
          <input
            id="plan-title"
            v-model="title"
            type="text"
            :placeholder="t('planner.newPlan.titlePlaceholder')"
            required
            autofocus
            class="w-full bg-background border border-border rounded px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground" for="plan-ref">
            {{ t('planner.newPlan.reference') }}
            <span class="text-xs text-muted-foreground font-normal ml-1">{{ t('planner.newPlan.referenceHint') }}</span>
          </label>
          <input
            id="plan-ref"
            v-model="externalRef"
            type="text"
            :placeholder="t('planner.newPlan.referencePlaceholder')"
            class="w-full bg-background border border-border rounded px-3 py-1.5 text-sm font-mono outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground" for="plan-desc">
            {{ t('planner.newPlan.descriptionContext') }}
            <span class="text-xs text-muted-foreground font-normal ml-1">{{ t('planner.newPlan.optional') }}</span>
          </label>
          <textarea
            id="plan-desc"
            v-model="description"
            rows="4"
            :placeholder="t('planner.newPlan.contextPlaceholder')"
            class="w-full bg-background border border-border rounded px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring resize-none"
          />
        </div>

        <div v-if="submitError" class="text-xs text-destructive">{{ submitError }}</div>

        <div class="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" @click="emit('close')">{{ t('planner.newPlan.cancel') }}</Button>
          <Button type="submit" size="sm" :disabled="submitting || !title.trim()">
            {{ submitting ? t('planner.newPlan.creating') : t('planner.newPlan.planWithClaude') }}
          </Button>
        </div>
      </form>
    </div>
  </dialog>
</template>
