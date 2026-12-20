<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PolicyDecision, PolicyRule } from '@shared/ipc-contract'
import { patternToText, textToPattern } from '@/lib/policyPattern'
import { t } from '@/i18n'

const props = defineProps<{
  rules: PolicyRule[]
  saving?: boolean
  /** Problems the loader found in the saved file. */
  loadErrors?: Array<{ index: number | null; message: string }>
  /** Inside another form: no save button; every edit emits `change`. */
  embedded?: boolean
  autosave?: boolean
}>()
const emit = defineEmits<{ save: [rules: PolicyRule[]]; change: [rules: PolicyRule[]] }>()

interface DraftRule {
  key: number
  patternText: string
  decision: PolicyDecision
  justification: string
  // Kept from the file; not editable here.
  match?: string[]
  notMatch?: string[]
}

const DECISIONS: PolicyDecision[] = ['forbidden', 'prompt', 'allow']
let nextKey = 0

function toDraft(rule: PolicyRule): DraftRule {
  return {
    key: nextKey++,
    patternText: patternToText(rule.pattern),
    decision: rule.decision,
    justification: rule.justification ?? '',
    ...(rule.match ? { match: rule.match } : {}),
    ...(rule.notMatch ? { notMatch: rule.notMatch } : {}),
  }
}

function toRule(draft: DraftRule): PolicyRule {
  return {
    pattern: textToPattern(draft.patternText),
    decision: draft.decision,
    ...(draft.justification.trim() ? { justification: draft.justification.trim() } : {}),
    ...(draft.match ? { match: draft.match } : {}),
    ...(draft.notMatch ? { notMatch: draft.notMatch } : {}),
  }
}

const drafts = ref<DraftRule[]>([])
// Rows still being typed have no pattern yet and aren't rules.
const filledRules = (list = drafts.value) => list.filter(d => d.patternText.trim()).map(toRule)
const baseline = ref('')
const submitted = new Set<string>()

function reset() {
  drafts.value = props.rules.map(toDraft)
  baseline.value = JSON.stringify(props.rules.map(r => toRule(toDraft(r))))
}

watch(() => props.rules, (rules) => {
  if (props.autosave && submitted.delete(JSON.stringify(rules))) return
  // An embedded editor's own `change` comes back as the new rules prop.
  if ((props.embedded || props.autosave) && JSON.stringify(rules) === JSON.stringify(filledRules())) return
  reset()
}, { immediate: true })
watch(drafts, (list) => {
  if (props.embedded) emit('change', filledRules(list))
}, { deep: true })

const dirty = computed(() => JSON.stringify(drafts.value.map(toRule)) !== baseline.value)
const emptyPattern = computed(() => drafts.value.some(d => !d.patternText.trim()))

function addRule() {
  drafts.value.push({ key: nextKey++, patternText: '', decision: 'forbidden', justification: '' })
}

function removeRule(key: number) {
  drafts.value = drafts.value.filter(d => d.key !== key)
  if (props.autosave) save()
}

function save() {
  if (emptyPattern.value) return
  const rules = drafts.value.map(toRule)
  if (props.autosave) submitted.add(JSON.stringify(rules))
  emit('save', rules)
}

defineExpose({ dirty })
</script>

<template>
  <div class="space-y-3" @change="props.autosave && save()">
    <div
      v-if="loadErrors?.length"
      role="alert"
      class="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 space-y-1"
    >
      <p class="font-medium">{{ t('settings.policy.loadErrors') }}</p>
      <p v-for="(error, i) in loadErrors" :key="i">
        {{ error.index != null ? t('errors.policy.ruleInvalid', { index: error.index + 1, message: error.message }) : error.message }}
      </p>
    </div>

    <p v-if="!drafts.length" class="text-xs text-muted-foreground">{{ t('settings.policy.noRules') }}</p>

    <div
      v-for="draft in drafts"
      :key="draft.key"
      class="rounded-md border border-border bg-muted/20 p-3 space-y-2"
    >
      <div class="flex items-start gap-2">
        <label class="flex-1 min-w-0 space-y-1">
          <span class="sr-only">{{ t('settings.policy.pattern') }}</span>
          <input
            v-model="draft.patternText"
            type="text"
            spellcheck="false"
            :placeholder="t('settings.policy.patternPlaceholder')"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-ring"
          />
        </label>
        <label>
          <span class="sr-only">{{ t('settings.policy.decision') }}</span>
          <select
            v-model="draft.decision"
            class="rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:border-ring"
          >
            <option v-for="decision in DECISIONS" :key="decision" :value="decision">{{ t(`settings.policy.decisions.${decision}`) }}</option>
          </select>
        </label>
        <button
          type="button"
          class="text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1.5 rounded"
          @click="removeRule(draft.key)"
        >{{ t('settings.policy.remove') }}</button>
      </div>
      <input
        v-model="draft.justification"
        type="text"
        :placeholder="t('settings.policy.justificationPlaceholder')"
        :aria-label="t('settings.policy.justification')"
        class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs focus:outline-none focus:border-ring"
      />
      <p v-if="draft.match?.length || draft.notMatch?.length" class="text-xs text-muted-foreground">
        {{ t('settings.policy.examplesKept') }}
      </p>
    </div>

    <div class="flex items-center gap-2">
      <button
        type="button"
        class="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted transition-colors"
        @click="addRule"
      >{{ t('settings.policy.addRule') }}</button>
      <span class="flex-1" />
      <template v-if="!embedded && !autosave">
      <button
        v-if="dirty"
        type="button"
        class="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
        @click="reset"
      >{{ t('settings.policy.discard') }}</button>
      <button
        type="button"
        class="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50"
        :disabled="!dirty || saving || emptyPattern"
        @click="save"
      >{{ saving ? t('settings.policy.saving') : t('settings.policy.save') }}</button>
      </template>
    </div>
  </div>
</template>
