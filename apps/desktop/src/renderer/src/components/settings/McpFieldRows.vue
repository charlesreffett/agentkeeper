<script setup lang="ts" generic="T extends string | PairRow">
import { nextTick, ref } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import type { PairRow } from '@/lib/mcpServerForm'
import { t } from '@/i18n'

const props = defineProps<{ label: string; addLabel: string; hint?: string; blank: () => T }>()
const rows = defineModel<T[]>({ required: true })
const list = ref<HTMLElement>()

const inputClass = 'min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-ring'

const update = (index: number, value: T) => { rows.value = rows.value.map((row, i) => i === index ? value : row) }
const typed = (event: Event) => (event.target as HTMLInputElement).value

async function add() {
  rows.value = [...rows.value, props.blank()]
  await nextTick()
  list.value?.querySelector<HTMLInputElement>('[data-row]:last-of-type input')?.focus()
}
</script>

<template>
  <fieldset class="space-y-1.5">
    <legend class="mb-1 text-xs text-muted-foreground">{{ label }}</legend>
    <p v-if="hint" class="text-xs text-muted-foreground">{{ hint }}</p>
    <div v-if="rows.length" ref="list" class="space-y-1.5">
      <div v-for="(row, index) in rows" :key="index" data-row class="flex items-center gap-2">
        <input
          v-if="typeof row === 'string'"
          :value="row"
          type="text"
          spellcheck="false"
          :aria-label="`${label} ${index + 1}`"
          :class="inputClass"
          @input="update(index, typed($event) as T)"
        />
        <template v-else>
          <input
            :value="row.key"
            type="text"
            spellcheck="false"
            :placeholder="t('settings.mcp.key')"
            :aria-label="`${label} ${index + 1}: ${t('settings.mcp.key')}`"
            :class="inputClass"
            @input="update(index, { key: typed($event), value: row.value } as T)"
          />
          <input
            :value="row.value"
            type="text"
            spellcheck="false"
            :placeholder="t('settings.mcp.value')"
            :aria-label="`${label} ${index + 1}: ${t('settings.mcp.value')}`"
            :class="inputClass"
            @input="update(index, { key: row.key, value: typed($event) } as T)"
          />
        </template>
        <button
          type="button"
          class="shrink-0 rounded p-1.5 text-muted-foreground transition-colors hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-label="`${t('settings.mcp.remove')}: ${label} ${index + 1}`"
          @click="rows = rows.filter((_, i) => i !== index)"
        ><Trash2 class="size-4" /></button>
      </div>
    </div>
    <button
      type="button"
      class="flex w-full items-center justify-center gap-1.5 rounded-md bg-muted/40 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      @click="add"
    ><Plus class="size-3.5" />{{ addLabel }}</button>
  </fieldset>
</template>
