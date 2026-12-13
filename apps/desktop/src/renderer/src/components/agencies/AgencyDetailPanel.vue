<template>
  <div class="p-4 flex flex-col gap-4">
    <!-- Header -->
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold text-foreground">{{ t('agencies.agencyDetailPanel.agency') }}</h2>
    </div>

    <!-- Read-only metadata -->
    <div class="space-y-3">
      <div>
        <div class="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{{ t('agencies.agencyDetailPanel.entryPoints') }}</div>
        <div class="flex flex-wrap gap-1 mt-1">
          <span
            v-for="ep in agency.entryPoints"
            :key="ep"
            class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-info/15 text-info border border-info/25"
          >
            {{ ep }}
          </span>
        </div>
      </div>
      <div>
        <div class="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{{ t('agencies.agencyDetailPanel.flows') }}</div>
        <div class="text-xs text-muted-foreground">
          {{ agency.flows.length === 0 ? t('agencies.agencyDetailPanel.anyToAny') : t('agencies.agencyDetailPanel.flowCount', { count: formatters.number(agency.flows.length) }, agency.flows.length) }}
        </div>
      </div>
    </div>

    <!-- Editable fields -->
    <div class="space-y-3 border-t border-border pt-3">
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1">
          <label class="text-xs font-medium text-muted-foreground">{{ t('agencies.agencyDetailPanel.id') }}</label>
          <input
            v-model="form.id"
            type="text"
            class="w-full rounded border border-border bg-muted px-2.5 py-1.5 text-sm text-foreground font-mono focus:outline-none focus:border-foreground/40"
          />
          <div v-if="idError" class="text-xs text-destructive">{{ idError }}</div>
        </div>
        <div class="space-y-1">
          <label class="text-xs font-medium text-muted-foreground">{{ t('agencies.agencyDetailPanel.scope') }}</label>
          <select
            v-model="form.scope"
            class="w-full rounded border border-border bg-muted px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:border-foreground/40"
          >
            <option value="project">{{ t('agencies.agencyDetailPanel.project') }}</option>
            <option value="global">{{ t('agencies.agencyDetailPanel.global') }}</option>
          </select>
        </div>
      </div>
      <div class="space-y-1">
        <label class="text-xs font-medium text-muted-foreground">{{ t('agencies.agencyDetailPanel.name') }}</label>
        <input
          v-model="form.name"
          type="text"
          class="w-full rounded border border-border bg-muted px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:border-foreground/40"
        />
        <div v-if="nameError" class="text-xs text-destructive">{{ nameError }}</div>
      </div>
      <div class="space-y-1">
        <label class="text-xs font-medium text-muted-foreground">{{ t('agencies.agencyDetailPanel.description') }}</label>
        <textarea
          v-model="form.description"
          rows="2"
          class="w-full rounded border border-border bg-muted px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:border-foreground/40 resize-none leading-relaxed"
        />
      </div>
      <div class="space-y-1">
        <label class="text-xs font-medium text-muted-foreground">{{ t('agencies.agencyDetailPanel.notes') }}</label>
        <textarea
          v-model="form.notes"
          rows="3"
          class="w-full rounded border border-border bg-muted px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-foreground/40 resize-none leading-relaxed"
        />
      </div>

      <div class="flex items-center gap-2 pt-1">
        <Button
          v-if="isDirty"
          variant="ghost"
          size="sm"
          @click="discard"
        >
          {{ t('common.action.discard') }}
        </Button>
        <Button
          class="flex-1"
          size="sm"
          :disabled="!isDirty"
          @click="save"
        >
          {{ t('agencies.agencyDetailPanel.saveChanges') }}
        </Button>
      </div>
    </div>

    <!-- Delete section -->
    <div class="mt-auto pt-4 border-t border-border">
      <template v-if="!confirmDelete">
        <button
          class="w-full text-xs text-destructive hover:text-destructive/80 hover:bg-destructive/10 rounded px-3 py-1.5 transition-colors text-left"
          @click="confirmDelete = true"
        >
          {{ t('agencies.agencyDetailPanel.deleteAgency') }}
        </button>
      </template>
      <template v-else>
        <div class="text-xs text-muted-foreground mb-2">{{ t('agencies.agencyDetailPanel.confirmDelete', { name: agency.name }) }}</div>
        <div class="flex items-center gap-2">
          <Button variant="secondary" size="sm" class="flex-1" @click="confirmDelete = false">
            {{ t('common.action.cancel') }}
          </Button>
          <Button variant="destructive" size="sm" class="flex-1" @click="doDelete">
            {{ t('common.action.delete') }}
          </Button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import type { Agency } from '../../../../shared/ipc-contract'

const props = defineProps<{
  agency: Agency
}>()

const emit = defineEmits<{
  (e: 'delete'): void
  (e: 'update', draft: Agency): void
}>()

const confirmDelete = ref(false)
const nameError = ref<string | null>(null)
const idError = ref<string | null>(null)

function validId(s: string) {
  return /^[a-z0-9][a-z0-9-]*$/.test(s)
}

const form = ref({
  id: props.agency.id,
  name: props.agency.name,
  description: props.agency.description,
  notes: (props.agency.notes ?? '').trimStart(),
  scope: props.agency.scope,
})

const isDirty = computed(() =>
  form.value.id.trim() !== props.agency.id ||
  form.value.scope !== props.agency.scope ||
  form.value.name.trim() !== props.agency.name ||
  form.value.description.trim() !== props.agency.description ||
  form.value.notes.trim() !== props.agency.notes
)

function resetForm() {
  form.value = {
    id: props.agency.id,
    name: props.agency.name,
    description: props.agency.description,
    notes: (props.agency.notes ?? '').trimStart(),
    scope: props.agency.scope,
  }
  nameError.value = null
  idError.value = null
}

watch(() => props.agency.id, () => {
  confirmDelete.value = false
  resetForm()
})

watch(
  () => props.agency,
  (newAgency, oldAgency) => {
    const formMatchesOld =
      form.value.id.trim() === oldAgency.id &&
      form.value.scope === oldAgency.scope &&
      form.value.name.trim() === oldAgency.name &&
      form.value.description.trim() === oldAgency.description &&
      form.value.notes.trim() === oldAgency.notes
    if (formMatchesOld) {
      form.value = {
        id: newAgency.id,
        scope: newAgency.scope,
        name: newAgency.name,
        description: newAgency.description,
        notes: (newAgency.notes ?? '').trimStart(),
      }
      nameError.value = null
      idError.value = null
    }
  },
)

function discard() {
  resetForm()
}

function save() {
  if (!form.value.name.trim()) {
    nameError.value = t('agencies.agencyDetailPanel.nameRequired')
    return
  }
  nameError.value = null
  if (!form.value.id.trim() || !validId(form.value.id.trim())) {
    idError.value = t('agencies.agencyDetailPanel.invalidId')
    return
  }
  idError.value = null
  const draft: Agency = {
    ...props.agency,
    id: form.value.id.trim(),
    scope: form.value.scope,
    name: form.value.name.trim(),
    description: form.value.description.trim(),
    notes: form.value.notes.trim(),
  }
  emit('update', draft)
}

function doDelete() {
  confirmDelete.value = false
  emit('delete')
}
</script>
