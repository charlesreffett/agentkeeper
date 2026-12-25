<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { Check, ChevronDown, Search, CornerDownLeft } from '@/components/icons/app-icons'
import HarnessIcon from '@/components/icons/HarnessIcon.vue'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { formatContextWindow, useModelsQuery, type ModelOption } from '@/composables/useModelsQuery'
import { useActiveHarness, useHarnessList } from '@/composables/useHarness'
import { featureFlags } from '@/lib/featureFlags'
import { t } from '@/i18n'

const props = withDefaults(defineProps<{
  /** The runtime whose harnesses and models are offered. */
  runtimeId: string
  modelValue: string
  harnessId?: string
  // Rail may switch the session's harness only before it starts.
  harnessSwitchable?: boolean
  disabled?: boolean
  align?: 'start' | 'center' | 'end'
}>(), {
  align: 'start',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:harnessId': [value: string]
}>()

const open = ref(false)
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)

// Rail selection browses a harness's catalog without committing the session to
// it; resets to the caller's harness whenever the popover reopens.
const selectedHarnessId = ref<string | undefined>(props.harnessId)

const { data: harnesses } = useHarnessList(() => props.runtimeId)
const { data: activeHarness } = useActiveHarness(() => props.runtimeId)
// Unreleased: rail only appears when the flag is on, more than one harness
// exists, and this session can still switch harness (drafts only).
const showRail = computed(
  () =>
    featureFlags.harnessRail &&
    props.harnessSwitchable === true &&
    (harnesses.value?.length ?? 0) > 1,
)

// Browse scope: the rail's currently-viewed harness drives the model list.
const { optionsFor, refreshIfStale, status, error: catalogError } = useModelsQuery(() => props.runtimeId, () => selectedHarnessId.value)
// Session scope: the session's own harness drives the trigger label and which
// row is checked — browsing another harness must change neither.
const { resolvedLabelFor, effectiveValueFor } = useModelsQuery(() => props.runtimeId, () => props.harnessId)

const options = computed(() => optionsFor(props.modelValue))

// An unset harness means the registry's active harness, which can differ from
// the first registered adapter after the user changes their default.
const defaultHarnessId = computed(() => activeHarness.value?.id ?? harnesses.value?.[0]?.id)
const viewingSessionHarness = computed(
  () => (selectedHarnessId.value ?? defaultHarnessId.value) === (props.harnessId ?? defaultHarnessId.value),
)

// Check a row only when viewing the session's own harness; browsing another
// harness lists its models without preselecting one.
const effectiveSelected = computed(() =>
  viewingSessionHarness.value ? effectiveValueFor(props.modelValue) : null,
)

// Always names the concrete model+version (resolves `default`/aliases) in the
// session's harness, so a live session never just reads "Default".
const currentLabel = computed(() => resolvedLabelFor(props.modelValue))

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return options.value
  return options.value.filter(
    (m) =>
      m.value.toLowerCase().includes(q) ||
      m.label.toLowerCase().includes(q) ||
      m.provider?.toLowerCase().includes(q) ||
      (m.description?.toLowerCase().includes(q) ?? false),
  )
})

// Rows grouped by provider (first-appearance order) so the catalog is scannable
// when a harness serves many providers.
const grouped = computed(() => {
  const byProvider = new Map<string, ModelOption[]>()
  for (const m of filtered.value) {
    const key = m.provider || t('shell.models.otherProvider')
    const list = byProvider.get(key)
    if (list) list.push(m)
    else byProvider.set(key, [m])
  }
  return Array.from(byProvider.entries()).map(([provider, items]) => ({ provider, items }))
})

// The search box doubles as free-text entry: any id the harness accepts (a
// snapshot or retired model not in the reported list) can be typed and used.
// Validation happens when the session starts.
const rawCandidate = computed(() => {
  const raw = query.value.trim()
  if (!raw) return null
  if (options.value.some((m) => m.value === raw)) return null
  return raw
})

watch(open, (isOpen) => {
  if (isOpen) {
    query.value = ''
    selectedHarnessId.value = props.harnessId ?? defaultHarnessId.value
    refreshIfStale()
    void nextTick(() => searchInput.value?.focus())
  }
})

function select(value: string) {
  // Emit the harness for every model pick so callers persist an atomic
  // harness/model pair, including when the previous harness was implicit.
  const harnessId = selectedHarnessId.value ?? props.harnessId ?? defaultHarnessId.value
  if (harnessId) emit('update:harnessId', harnessId)
  emit('update:modelValue', value)
  open.value = false
}

function onEnter() {
  if (filtered.value.length === 1) select(filtered.value[0]!.value)
  else if (rawCandidate.value) select(rawCandidate.value)
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child :disabled="disabled">
      <slot name="trigger" :label="currentLabel" :open="open">
        <button
          type="button"
          :disabled="disabled"
          class="inline-flex w-full min-w-0 max-w-full items-center gap-1.5 rounded-md border border-input bg-background px-3 py-2 text-sm hover:bg-accent transition-colors focus:outline-none focus:border-ring disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span class="truncate">{{ currentLabel }}</span>
          <ChevronDown class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </slot>
    </PopoverTrigger>

    <PopoverContent :align="align" class="w-[380px] p-0">
      <div class="flex items-center gap-2 border-b px-3 py-2">
        <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          ref="searchInput"
          v-model="query"
          type="text"
          :placeholder="t('shell.models.searchOrType')"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          class="flex-1 min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          @keydown.enter.prevent="onEnter"
          @keydown.esc="open = false"
        />
      </div>

      <div class="flex h-[380px] max-h-[calc(100dvh-14rem)]">
        <div
          v-if="showRail"
          class="flex h-full flex-col gap-1 overflow-y-auto border-r p-1.5"
        >
          <button
            v-for="h in harnesses"
            :key="h.id"
            type="button"
            :disabled="!h.available"
            :title="h.available ? h.name : h.unavailableReason ?? t('shell.models.harnessUnavailable', { harness: h.name })"
            :aria-label="h.name"
            class="size-8 shrink-0 rounded-md border text-xs font-semibold uppercase transition-colors disabled:opacity-40"
            :class="selectedHarnessId === h.id
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-transparent text-muted-foreground hover:bg-accent'"
            @click="selectedHarnessId = h.id"
          >
            <HarnessIcon :harness-id="h.id" :harness-name="h.name" decorative class="size-4" />
          </button>
        </div>

        <div class="flex-1 min-w-0 h-full overflow-y-auto p-1">
          <div v-if="status === 'refreshing'" class="px-2 py-1 text-xs text-muted-foreground">{{ t('shell.models.refreshing') }}</div>
          <div v-if="catalogError && options.length" class="mx-2 mb-1 rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">{{ t('shell.models.refreshFailed', { error: catalogError }) }}</div>
          <template v-for="group in grouped" :key="group.provider">
            <div
              class="sticky top-0 z-10 bg-background/95 backdrop-blur px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              {{ group.provider }}
            </div>
            <button
              v-for="m in group.items"
              :key="m.value"
              type="button"
              :title="m.value"
              class="group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent"
              @click="select(m.value)"
            >
              <span class="mt-0.5 w-4 shrink-0">
                <Check v-if="m.value === effectiveSelected" class="h-4 w-4 text-primary" />
              </span>
              <span class="flex-1 min-w-0">
                <span class="flex items-center gap-1.5">
                  <span class="block text-sm font-medium truncate">{{ m.label }}</span>
                  <span
                    v-if="m.provider"
                    class="shrink-0 rounded border border-border px-1 py-px text-[10px] leading-none text-muted-foreground"
                  >
                    {{ m.provider }}
                  </span>
                </span>
                <span v-if="formatContextWindow(m.contextWindow) || m.description" class="block text-xs text-muted-foreground truncate">
                  {{ formatContextWindow(m.contextWindow) ?? m.description }}
                </span>
              </span>
            </button>
          </template>

          <button
            v-if="rawCandidate"
            type="button"
            class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            @click="select(rawCandidate)"
          >
            <CornerDownLeft class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <i18n-t keypath="shell.models.useCustom" tag="span" class="truncate" scope="global"><template #model><span class="font-mono">{{ rawCandidate }}</span></template></i18n-t>
          </button>

          <div
            v-if="!filtered.length && !rawCandidate"
            class="px-2 py-6 text-center text-xs text-muted-foreground"
          >
            {{ t('shell.models.empty') }}
          </div>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>
