<template>
  <div class="flex flex-col h-full overflow-y-auto">
    <!-- Header -->
    <div class="shrink-0 border-b border-border">
      <div class="flex items-center gap-2 px-4 pt-4 pb-3">
        <button
          class="text-muted-foreground hover:text-foreground transition-colors p-0.5 rounded"
          @click="emit('close')"
        >
          <ChevronLeft class="w-4 h-4" />
        </button>
        <!-- Icon badge -->
        <div
          class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
          :style="{ backgroundColor: accentBgColor, color: accentFgColor }"
        >
          <component :is="iconComponent" class="w-5 h-5" />
        </div>
        <div class="min-w-0">
          <div class="text-[10px] font-medium text-muted-foreground uppercase tracking-wide leading-none mb-0.5">
            {{ t('agencies.roleInAgencyPanel.agentThisAgency') }}
          </div>
          <div class="text-base font-semibold text-foreground leading-tight truncate">
            {{ role?.name ?? roleSlot.roleId }}
          </div>
        </div>
      </div>
    </div>

    <div class="flex-1 px-4 py-4 space-y-6">
      <!-- PLACEMENT -->
      <section class="space-y-2">
        <div class="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
          <Users class="w-3 h-3" />
          {{ t('agencies.roleInAgencyPanel.placement') }}
        </div>
        <!-- Entry point -->
        <div class="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5">
          <div>
            <div class="text-sm font-medium text-foreground">{{ t('agencies.roleInAgencyPanel.entryPoint') }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">{{ t('agencies.roleInAgencyPanel.entryHint') }}</div>
          </div>
          <Switch :model-value="isEntry" @update:model-value="emit('toggle-entry')" />
        </div>
        <!-- Open messaging -->
        <div class="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5">
          <div>
            <div class="text-sm font-medium text-foreground">{{ t('agencies.roleInAgencyPanel.openMessaging') }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">{{ t('agencies.roleInAgencyPanel.messagingHint') }}</div>
          </div>
          <Switch
            :model-value="openMessaging"
            @update:model-value="(val: boolean) => saveSlotPatch({ openMessaging: val || undefined })"
          />
        </div>
      </section>

      <!-- INSTANCES -->
      <section class="space-y-2">
        <div class="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
          <Copy class="w-3 h-3" />
          {{ t('agencies.roleInAgencyPanel.instances') }}
          <span class="normal-case tracking-normal font-normal text-muted-foreground/60">{{ t('agencies.roleInAgencyPanel.parallelCopies') }}</span>
        </div>

        <div class="flex rounded-lg border border-border overflow-hidden text-sm">
          <button
            v-for="opt in SIZING_OPTS"
            :key="opt.value"
            class="flex-1 px-2 py-2 transition-colors font-medium"
            :class="sizingMode === opt.value
              ? 'bg-secondary text-foreground'
              : 'bg-card text-muted-foreground hover:bg-muted'"
            @click="setMode(opt.value)"
          >
            {{ t(opt.labelKey) }}
          </button>
        </div>

        <NumberField
          v-if="sizingMode === 'fixed'"
          :model-value="fixedCount"
          :min="1"
          :max="99"
          class="w-fit"
          @update:model-value="val => setCount(val ?? 1)"
        >
          <NumberFieldContent class="w-28">
            <NumberFieldDecrement />
            <NumberFieldInput class="text-center font-semibold" />
            <NumberFieldIncrement />
          </NumberFieldContent>
        </NumberField>

        <div v-else class="flex items-end gap-3">
          <div class="space-y-1.5">
            <div class="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">{{ t('agencies.roleInAgencyPanel.min') }}</div>
            <NumberField
              :model-value="minCount"
              :min="1"
              :max="99"
              class="w-fit"
              @update:model-value="val => setRange(val ?? 1, maxCount)"
            >
              <NumberFieldContent class="w-24">
                <NumberFieldDecrement />
                <NumberFieldInput class="text-center font-semibold" />
                <NumberFieldIncrement />
              </NumberFieldContent>
            </NumberField>
          </div>
          <div class="space-y-1.5">
            <div class="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">{{ t('agencies.roleInAgencyPanel.max') }}</div>
            <NumberField
              :model-value="maxCount"
              :min="minCount"
              :max="99"
              class="w-fit"
              @update:model-value="val => setRange(minCount, val ?? minCount)"
            >
              <NumberFieldContent class="w-24">
                <NumberFieldDecrement />
                <NumberFieldInput class="text-center font-semibold" />
                <NumberFieldIncrement />
              </NumberFieldContent>
            </NumberField>
          </div>
        </div>

        <p class="text-[11px] text-muted-foreground">{{ sizingDescription }}</p>
      </section>

      <!-- RUN POLICY -->
      <section class="space-y-3">
        <div class="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest">
          <Activity class="w-3 h-3" />
          {{ t('agencies.roleInAgencyPanel.runPolicy') }}
        </div>

        <div class="space-y-1.5">
          <div class="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">{{ t('agencies.roleInAgencyPanel.onFailure') }}</div>
          <div class="flex rounded-lg border border-border overflow-hidden text-sm">
            <button
              v-for="opt in FAILURE_OPTS"
              :key="opt.value"
              class="flex-1 px-2 py-2 transition-colors font-medium"
              :class="onFailure === opt.value
                ? 'bg-secondary text-foreground'
                : 'bg-card text-muted-foreground hover:bg-muted'"
              @click="saveSlotPatch({ onFailure: opt.value })"
            >
              {{ t(opt.labelKey) }}
            </button>
          </div>
          <p class="text-[11px] text-muted-foreground">{{ failureDescription }}</p>
        </div>

        <!-- Pause for review -->
        <div class="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5">
          <div>
            <div class="text-sm font-medium text-foreground">{{ t('agencies.roleInAgencyPanel.pauseForReview') }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">{{ t('agencies.roleInAgencyPanel.reviewHint') }}</div>
          </div>
          <Switch
            :model-value="pauseForReview"
            @update:model-value="(val: boolean) => saveSlotPatch({ pauseForReview: val || undefined })"
          />
        </div>
      </section>

      <div class="border-t border-border" />

      <!-- Open role editor -->
      <button
        class="w-full flex items-center justify-center gap-2 text-sm text-foreground rounded-lg border border-border bg-card hover:bg-muted transition-colors px-4 py-2.5"
        @click="emit('open-editor', roleSlot.roleId)"
      >
        <ExternalLink class="w-3.5 h-3.5" />
        {{ t('agencies.roleInAgencyPanel.openRoleEditor') }}
      </button>

      <!-- Remove -->
      <button
        class="text-sm text-destructive hover:text-destructive/80 transition-colors"
        @click="emit('remove-role', roleSlot.roleId)"
      >
        {{ t('agencies.roleInAgencyPanel.removeFromThisAgency') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t, formatters } from '@/i18n'
import type { MessageKey } from '@shared/i18n/messages'
import { computed, ref, watch, markRaw } from 'vue'
import {
  ChevronLeft, Users, Copy, Activity, ExternalLink,
  Layers, Code2, GitBranch, FlaskConical, Eye,
  FileText, Shield, Zap, Brain,
} from '@/components/icons/app-icons'
import { Switch } from '@/components/ui/switch'
import {
  NumberField,
  NumberFieldContent,
  NumberFieldDecrement,
  NumberFieldIncrement,
  NumberFieldInput,
} from '@/components/ui/number-field'
import type { Agency, OnFailurePolicy, Role, RoleSlot } from '../../../../shared/ipc-contract'
import { accentColor, accentBg } from '../graph/colors'

const props = defineProps<{
  roleSlot: RoleSlot
  agency: Agency
  role?: Role
}>()

const emit = defineEmits<{
  (e: 'update-count', mode: 'fixed' | 'dynamic', opts: { count?: number; min?: number; max?: number }): void
  (e: 'update-slot', patch: Partial<Omit<RoleSlot, 'roleId'>>): void
  (e: 'toggle-entry'): void
  (e: 'close'): void
  (e: 'select-edge', edgeId: string): void
  (e: 'open-editor', roleId: string): void
  (e: 'remove-role', roleId: string): void
}>()

// ─── Icon / accent ───────────────────────────────────────────────────────────

const ICON_MAP: Record<string, ReturnType<typeof markRaw>> = {
  Layers:       markRaw(Layers),
  Code2:        markRaw(Code2),
  GitBranch:    markRaw(GitBranch),
  FlaskConical: markRaw(FlaskConical),
  Eye:          markRaw(Eye),
  FileText:     markRaw(FileText),
  Activity:     markRaw(Activity),
  Shield:       markRaw(Shield),
  Zap:          markRaw(Zap),
  Brain:        markRaw(Brain),
}

const iconComponent = computed(() => ICON_MAP[props.role?.icon ?? ''] ?? Layers)
const accentBgColor = computed(() => accentBg(props.role?.accent))
const accentFgColor = computed(() => accentColor(props.role?.accent))

// ─── Placement ───────────────────────────────────────────────────────────────

const isEntry = computed(() => props.agency.entryPoints.includes(props.roleSlot.roleId))
const openMessaging = computed(() => props.roleSlot.openMessaging ?? false)

// ─── Instance count ──────────────────────────────────────────────────────────

type SizingMode = 'fixed' | 'dynamic'

const SIZING_OPTS: { value: SizingMode; labelKey: MessageKey }[] = [
  { value: 'fixed',   labelKey: 'agencies.roleInAgencyPanel.fixed' },
  { value: 'dynamic', labelKey: 'agencies.roleInAgencyPanel.elastic' },
]

const fixedCount = ref(1)
const minCount = ref(1)
const maxCount = ref(2)
const sizingMode = ref<SizingMode>('fixed')

function syncFromSlot() {
  const slot = props.roleSlot
  const elastic = slot.count === undefined && (slot.min !== undefined || slot.max !== undefined)
  sizingMode.value = elastic ? 'dynamic' : 'fixed'
  fixedCount.value = slot.count ?? 1
  minCount.value = slot.min ?? 1
  maxCount.value = Math.max(slot.max ?? (slot.min ?? 1) + 1, slot.min ?? 1)
}
watch(() => props.roleSlot.roleId, syncFromSlot, { immediate: true })
watch(() => [props.roleSlot.count, props.roleSlot.min, props.roleSlot.max], syncFromSlot)

function setCount(val: number) {
  fixedCount.value = Math.max(1, val)
  emit('update-count', 'fixed', { count: fixedCount.value })
}

function setRange(min: number, max: number) {
  minCount.value = Math.max(1, min)
  // A max below min would let the ceiling sit under the warm floor — clamp up.
  maxCount.value = Math.max(minCount.value, max)
  emit('update-count', 'dynamic', { min: minCount.value, max: maxCount.value })
}

function setMode(mode: SizingMode) {
  if (mode === sizingMode.value) return
  sizingMode.value = mode
  if (mode === 'fixed') setCount(fixedCount.value)
  else setRange(minCount.value, maxCount.value)
}

const sizingDescription = computed(() =>
  sizingMode.value === 'fixed'
    ? t('agencies.roleInAgencyPanel.fixedDescription')
    : t('agencies.roleInAgencyPanel.elasticDescription', { min: formatters.value.number(minCount.value), max: formatters.value.number(maxCount.value) }),
)

// ─── Run policy ──────────────────────────────────────────────────────────────

const FAILURE_OPTS: { value: OnFailurePolicy; labelKey: MessageKey }[] = [
  { value: 'block',    labelKey: 'agencies.roleInAgencyPanel.block' },
  { value: 'continue', labelKey: 'agencies.roleInAgencyPanel.continue' },
  { value: 'retry',    labelKey: 'agencies.roleInAgencyPanel.retry' },
]

const onFailure = computed<OnFailurePolicy>(() => props.roleSlot.onFailure ?? 'continue')
const pauseForReview = computed(() => props.roleSlot.pauseForReview ?? false)

const failureDescription = computed(() => {
  if (onFailure.value === 'block')    return t('agencies.roleInAgencyPanel.blockDescription')
  if (onFailure.value === 'continue') return t('agencies.roleInAgencyPanel.continueDescription')
  return t('agencies.roleInAgencyPanel.retryDescription')
})

// ─── Patch helper ────────────────────────────────────────────────────────────

function saveSlotPatch(patch: Partial<Omit<RoleSlot, 'roleId'>>) {
  emit('update-slot', patch)
}
</script>
