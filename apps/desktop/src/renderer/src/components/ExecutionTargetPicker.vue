<script setup lang="ts">
import { computed, nextTick, ref, useSlots, watch } from 'vue'
import { PopoverPortal } from 'reka-ui'
import { Bot, Check, ChevronDown, Network, Search } from '@/components/icons/app-icons'
import HarnessIcon from '@/components/icons/HarnessIcon.vue'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { HintTooltip } from '@/components/ui/tooltip'
import { useActiveHarness, useHarnessList } from '@/composables/useHarness'
import { formatContextWindow, useModelsQuery, type ModelOption } from '@/composables/useModelsQuery'
import { resolvePermissionMode } from '@shared/permission-mode'
import { t } from '@/i18n'
import type { Agency, AvailableModel } from '@shared/ipc-contract'

const props = withDefaults(defineProps<{
  /** The runtime whose harnesses and models are offered. */
  runtimeId: string
  modelValue: string
  harnessId?: string
  permissionMode?: string | null
  held?: boolean
  agencyKey?: string
  agencies?: Agency[]
  disabled?: boolean
  allowAgencies?: boolean
  harnessSwitchable?: boolean
  disabledReason?: string
  display?: 'compact' | 'field'
  capabilities?: {
    canSwitchHarness: boolean
    canSelectAgency: boolean
    canSwitchModel: boolean
    disabledReason?: string
  }
}>(), {
  agencyKey: '',
  agencies: () => [],
  allowAgencies: true,
  harnessSwitchable: true,
  display: 'compact',
})
const emit = defineEmits<{
  'update:modelValue': [value: string, harnessId?: string]
  'update:harnessId': [value: string]
  'update:agencyKey': [value: string]
}>()
const slots = useSlots()
const canSwitchModel = computed(() => props.capabilities?.canSwitchModel ?? !props.disabled)
const canSwitchHarness = computed(() => props.capabilities?.canSwitchHarness ?? props.harnessSwitchable)
const canSelectAgency = computed(() => props.capabilities?.canSelectAgency ?? props.allowAgencies)
const explanatoryReason = computed(() => props.capabilities?.disabledReason ?? props.disabledReason)

const open = ref(false)
defineExpose({ show: () => { if (canSwitchHarness.value) open.value = true } })
const tab = ref<'models' | 'agencies'>(props.agencyKey ? 'agencies' : 'models')
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const browsingHarnessId = ref<string | undefined>(props.harnessId)
const { data: harnesses } = useHarnessList(() => props.runtimeId)
const { data: activeHarness } = useActiveHarness(() => props.runtimeId)
const { models, defaultValue, resolvedLabelFor: browsingLabelFor, isLoading, error, status, refreshIfStale } = useModelsQuery(() => props.runtimeId, () => browsingHarnessId.value)
const { resolvedLabelFor } = useModelsQuery(() => props.runtimeId, () => props.harnessId)
// Browsing previews the destination's default without changing the session.
const viewingSessionHarness = computed(() =>
  (browsingHarnessId.value ?? activeHarness.value?.id) === (props.harnessId ?? activeHarness.value?.id),
)
const asideModel = computed(() => viewingSessionHarness.value ? props.modelValue : defaultValue.value)
const asideModelLabel = computed(() => browsingLabelFor(asideModel.value))
const allHarnessModels = ref<Array<{ harnessId: string; harnessName: string; model: AvailableModel }>>([])
const isLoadingAllModels = ref(false)
let searchGeneration = 0

function permissionLabel(id?: string) {
  if (!id || id === props.harnessId || canSelectAgency.value) return ''
  const modes = harnesses.value?.find(h => h.id === id)?.permissionModes ?? []
  const mode = resolvePermissionMode(modes, props.permissionMode)
  return modes.find(m => m.value === mode)?.label ?? t('shell.models.harnessDefaults')
}

const selectedAgency = computed(() => props.agencies.find((a) => `${a.scope}:${a.id}` === props.agencyKey))
const triggerLabel = computed(() => selectedAgency.value?.name ?? resolvedLabelFor(props.modelValue))
const selectedHarnessName = computed(() =>
  harnesses.value?.find((harness) => harness.id === (props.harnessId ?? activeHarness.value?.id))?.name,
)
const displayedTriggerLabel = computed(() =>
  props.display === 'field' && !selectedAgency.value && selectedHarnessName.value
    ? `${selectedHarnessName.value} · ${triggerLabel.value}`
    : triggerLabel.value,
)
const filteredModels = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q
    ? models.value.filter((m) => `${m.label} ${m.value} ${m.provider ?? ''} ${m.description ?? ''}`.toLowerCase().includes(q))
    : models.value
})
const groupedModels = computed(() => {
  const groups = new Map<string, ModelOption[]>()
  for (const model of filteredModels.value) {
    const provider = model.provider || t('shell.models.models')
    groups.set(provider, [...(groups.get(provider) ?? []), model])
  }
  return [...groups.entries()].map(([provider, items]) => ({ provider, items }))
})
const globalSearchResults = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return []
  return allHarnessModels.value.filter(({ harnessName, model }) =>
    `${harnessName} ${model.label} ${model.value} ${model.provider ?? ''} ${model.description ?? ''}`.toLowerCase().includes(q),
  )
})
const filteredAgencies = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q
    ? props.agencies.filter((agency) => `${agency.name} ${agency.description} ${t('shell.models.roleCount', {}, agency.roles.length)}`.toLowerCase().includes(q))
    : props.agencies
})

async function loadAllHarnessModels() {
  if (!canSwitchHarness.value) return
  const available = (harnesses.value ?? []).filter((harness) => harness.available)
  const generation = ++searchGeneration
  isLoadingAllModels.value = true
  allHarnessModels.value = []
  // A slow or unavailable CLI should not delay choosing a cached model
  // from a different harness.
  await Promise.allSettled(available.map(async (harness) => {
    const publish = (models: AvailableModel[]) => {
      if (generation !== searchGeneration) return
      allHarnessModels.value = [
        ...allHarnessModels.value.filter(row => row.harnessId !== harness.id),
        ...models.map(model => ({ harnessId: harness.id, harnessName: harness.name, model })),
      ]
    }
    const snapshot = await window.agentkeeper.models.list(props.runtimeId, harness.id)
    publish(snapshot.models)
    if (snapshot.refreshedAt === null || Date.now() - snapshot.refreshedAt >= 5 * 60 * 1000) {
      publish((await window.agentkeeper.models.refresh(props.runtimeId, harness.id)).models)
    }
  }))
  if (generation === searchGeneration) isLoadingAllModels.value = false
}

watch(open, (value) => {
  if (!value) return
  tab.value = canSelectAgency.value && props.agencyKey ? 'agencies' : 'models'
  browsingHarnessId.value = props.harnessId ?? activeHarness.value?.id ?? harnesses.value?.[0]?.id
  query.value = ''
  if (canSwitchHarness.value) void loadAllHarnessModels()
  refreshIfStale()
  void nextTick(() => searchInput.value?.focus())
})
watch(harnesses, () => {
  if (open.value) void loadAllHarnessModels()
})
watch(tab, () => {
  query.value = ''
  void nextTick(() => searchInput.value?.focus())
})

function chooseModel(value: string) {
  if (!canSwitchModel.value) return
  const harnessId = browsingHarnessId.value ?? props.harnessId ?? activeHarness.value?.id
  if (harnessId) emit('update:harnessId', harnessId)
  emit('update:agencyKey', '')
  emit('update:modelValue', value, harnessId)
  // Stay open so effort can follow the model, unless a live session is moving
  // to another harness, which asks for confirmation in its own dialog.
  if (slots.aside && (canSelectAgency.value || harnessId === props.harnessId)) query.value = ''
  else open.value = false
}
function chooseModelFromHarness(harnessId: string, value: string) {
  if (!canSwitchModel.value) return
  browsingHarnessId.value = harnessId
  chooseModel(value)
}
function chooseAgency(agency: Agency) {
  emit('update:agencyKey', `${agency.scope}:${agency.id}`)
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <HintTooltip :label="$slots.footer ? t('shell.models.sessionOptions') : allowAgencies ? t('shell.models.modelOrAgency') : t('shell.models.model')" :disabled="open || display === 'field'">
        <button
          type="button"
          class="flex items-center gap-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          :class="display === 'field'
            ? 'h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm'
            : 'h-7 min-w-0 max-w-80 rounded-lg px-2 text-xs'"
        >
          <Network v-if="selectedAgency" class="size-3.5 shrink-0" />
          <HarnessIcon v-else-if="harnessId" :harness-id="harnessId" :harness-name="selectedHarnessName ?? harnessId" decorative class="size-3.5 shrink-0" />
          <Bot v-else class="size-3.5 shrink-0" />
          <span class="truncate">{{ displayedTriggerLabel }}</span>
          <span v-if="selectedAgency" class="shrink-0 text-[10px]">{{ t('shell.models.roleCount', {}, selectedAgency.roles.length) }}</span>
          <slot name="trigger-status" />
          <ChevronDown class="size-3 shrink-0" />
        </button>
      </HintTooltip>
    </PopoverTrigger>
    <!-- The composer's wider menu reaches past the chat column, under the sidebars. -->
    <PopoverPortal :disabled="!$slots.footer">
      <PopoverContent :align="$slots.footer ? 'end' : 'start'" :collision-padding="8" :class="$slots.aside ? 'w-[min(640px,calc(100vw-1rem))]' : 'w-[min(460px,calc(100vw-1rem))]'" class="flex max-h-[var(--reka-popover-content-available-height)] flex-col overflow-hidden border-muted-foreground/40 p-0">
        <Tabs v-if="canSelectAgency" v-model="tab" class="shrink-0 border-b border-border p-1.5 dark:border-white/30">
          <TabsList class="grid w-full grid-cols-2">
            <TabsTrigger value="models">{{ t('shell.models.models') }}</TabsTrigger>
            <TabsTrigger value="agencies">{{ t('shell.models.agencies') }}</TabsTrigger>
          </TabsList>
        </Tabs>

        <div v-if="tab === 'models'" class="flex h-[380px] min-h-0 flex-col">
          <div class="flex items-center gap-2 border-b border-border dark:border-white/30 px-3 py-2">
            <Search class="size-4 shrink-0 text-muted-foreground" />
            <input ref="searchInput" v-model="query" class="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none" :placeholder="t('shell.models.searchModels')" />
          </div>
          <p v-if="canSwitchHarness && !canSelectAgency" class="border-b border-border px-3 py-2 text-xs text-muted-foreground">
            {{ t('shell.models.switchNotice') }}
            <strong v-if="held">{{ t('shell.models.switchResumes') }}</strong>
            <span v-if="!query.trim() && permissionLabel(browsingHarnessId)" class="block font-medium text-foreground">
              {{ t('shell.models.permissions', { mode: permissionLabel(browsingHarnessId) }) }}
            </span>
          </p>
          <div class="flex min-h-0 flex-1">
            <div v-if="canSwitchHarness" class="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border dark:border-white/30 p-1.5">
            <button v-for="harness in harnesses" :key="harness.id" type="button" :disabled="!harness.available" :title="harness.available ? harness.name : harness.unavailableReason" :aria-label="harness.name" class="grid size-8 shrink-0 place-items-center rounded-md border text-xs font-semibold uppercase transition-colors disabled:opacity-40" :class="browsingHarnessId === harness.id ? 'border-primary bg-primary/10 text-primary' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'" @click="browsingHarnessId = harness.id; query = ''">
              <HarnessIcon :harness-id="harness.id" :harness-name="harness.name" decorative class="size-4" />
            </button>
            </div>

            <div class="min-w-0 flex-1 overflow-y-auto p-1.5">
              <div v-if="status === 'refreshing'" class="px-2 py-1 text-xs text-muted-foreground">{{ t('shell.models.refreshing') }}</div>
              <div v-if="error && models.length" class="mx-2 mb-1 rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">{{ t('shell.models.refreshFailed', { error }) }}</div>
              <template v-if="query.trim() && canSwitchHarness">
                <div v-if="isLoadingAllModels && !globalSearchResults.length" class="py-12 text-center text-xs text-muted-foreground">{{ t('shell.models.searchingCatalogs') }}</div>
                <button v-for="result in globalSearchResults" v-else :key="`${result.harnessId}:${result.model.value}`" type="button" :disabled="!canSwitchModel" :aria-pressed="result.harnessId === harnessId && result.model.value === modelValue" class="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors disabled:opacity-50" :class="result.harnessId === harnessId && result.model.value === modelValue ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'" @click="chooseModelFromHarness(result.harnessId, result.model.value)">
                  <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded border border-muted-foreground/40"><HarnessIcon :harness-id="result.harnessId" :harness-name="result.harnessName" decorative class="size-3" /></span>
                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-1.5"><span class="truncate text-sm font-medium">{{ result.model.label }}</span><span v-if="result.model.isDefault" class="rounded border border-muted-foreground/40 px-1 text-[9px] uppercase text-muted-foreground">{{ t('shell.models.defaultBadge') }}</span></span>
                    <span class="block truncate text-xs text-muted-foreground">{{ result.harnessName }}<template v-if="permissionLabel(result.harnessId)"> · {{ permissionLabel(result.harnessId) }}</template><template v-if="result.model.provider"> · {{ result.model.provider }}</template><template v-if="formatContextWindow(result.model.contextWindow)"> · {{ formatContextWindow(result.model.contextWindow) }}</template></span>
                  </span>
                </button>
                <div v-if="!isLoadingAllModels && !globalSearchResults.length" class="py-12 text-center text-xs text-muted-foreground">{{ t('shell.models.noMatchesAnyHarness') }}</div>
              </template>
              <div v-else-if="isLoading" class="py-12 text-center text-xs text-muted-foreground">{{ t('shell.models.loading') }}</div>
              <div v-else-if="error && !models.length" class="px-3 py-8 text-center text-xs text-destructive">{{ error }}</div>
              <template v-for="group in groupedModels" v-else :key="group.provider">
                <button v-for="model in group.items" :key="model.value" type="button" :disabled="!canSwitchModel" :aria-pressed="browsingHarnessId === harnessId && model.value === modelValue" class="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors disabled:opacity-50" :class="browsingHarnessId === harnessId && model.value === modelValue ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'" @click="chooseModel(model.value)">
                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-1.5"><span class="truncate text-sm font-medium">{{ model.label }}</span><span v-if="model.isDefault" class="rounded border border-muted-foreground/40 px-1 text-[9px] uppercase text-muted-foreground">{{ t('shell.models.defaultBadge') }}</span></span>
                    <span v-if="formatContextWindow(model.contextWindow) || model.description" class="block truncate text-xs text-muted-foreground">{{ formatContextWindow(model.contextWindow) ?? model.description }}</span>
                  </span>
                </button>
              </template>
              <div v-if="!query.trim() && !isLoading && !error && !groupedModels.length" class="py-12 text-center text-xs text-muted-foreground">{{ t('shell.models.empty') }}</div>
            </div>
            <div v-if="$slots.aside" class="w-44 shrink-0 overflow-y-auto border-l border-border p-1.5 dark:border-white/30">
              <slot name="aside" :model-label="asideModelLabel" :model="asideModel" :harness-id="browsingHarnessId" :viewing-session-harness="viewingSessionHarness" />
            </div>
          </div>
        </div>
        <div v-if="tab !== 'models'" class="flex h-[380px] min-h-0 flex-col">
          <div class="flex items-center gap-2 border-b border-border dark:border-white/30 px-3 py-2">
            <Search class="size-4 shrink-0 text-muted-foreground" />
            <input ref="searchInput" v-model="query" class="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none" :placeholder="t('shell.models.searchAgencies')" />
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto p-2">
            <div class="px-2 pb-2 pt-1 text-xs text-muted-foreground">{{ t('shell.models.agencyNotice') }}</div>
            <button v-for="agency in filteredAgencies" :key="`${agency.scope}:${agency.id}`" type="button" class="flex w-full items-start gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-muted" @click="chooseAgency(agency)">
              <Network class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1"><span class="block text-sm font-medium">{{ agency.name }}</span><span class="block truncate text-xs text-muted-foreground">{{ t('shell.models.roleCount', {}, agency.roles.length) }}<span v-if="agency.description"> · {{ agency.description }}</span></span></span>
              <Check v-if="`${agency.scope}:${agency.id}` === agencyKey" class="size-4 text-primary" />
            </button>
            <div v-if="!filteredAgencies.length" class="py-12 text-center text-xs text-muted-foreground">{{ t('shell.models.noMatchingAgencies') }}</div>
          </div>
        </div>
        <div v-if="explanatoryReason" class="shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground">{{ explanatoryReason }}</div>
        <div v-if="$slots.footer" class="flex shrink-0 flex-wrap items-center gap-1 border-t border-border p-1.5 dark:border-white/30">
          <slot name="footer" />
        </div>
      </PopoverContent>
    </PopoverPortal>
  </Popover>
</template>
