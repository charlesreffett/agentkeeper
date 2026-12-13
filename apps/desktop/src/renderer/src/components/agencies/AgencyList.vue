<template>
  <div class="flex flex-col h-full">
    <div v-if="loading" class="p-4 text-xs text-muted-foreground">{{ t('common.state.loading') }}</div>

    <div
      v-else-if="agencies.length === 0"
      class="p-4 text-xs text-muted-foreground leading-relaxed"
    >
      {{ t('agencies.agencyList.empty') }}
    </div>

    <ul v-else class="flex-1 overflow-y-auto">
      <li
        v-for="a in agencies"
        :key="`${a.scope}:${a.id}`"
        class="border-b border-border/60 px-3 py-2.5 cursor-pointer transition-colors hover:bg-muted/50"
        :class="selectedId === a.id ? 'bg-muted' : ''"
        @click="emit('select', a.id)"
      >
        <div class="text-sm font-medium truncate text-foreground">{{ a.name }}</div>
        <div class="text-xs text-muted-foreground truncate mt-0.5">
          {{ a.description || t('agencies.agencyList.noDescription') }}
        </div>
        <div class="mt-1 flex items-center gap-2 text-[10px]">
          <span class="px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono">
            {{ t(`agencies.scope.${a.scope}`) }}
          </span>
          <span class="text-muted-foreground/60">
            {{ t('agencies.agencyList.roleCount', { count: formatters.number(a.roles.length) }, a.roles.length) }}
          </span>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { t, formatters } from '@/i18n'
import type { Agency } from '../../../../shared/ipc-contract'

defineProps<{
  agencies: Agency[]
  selectedId: string | null
  loading: boolean
}>()

const emit = defineEmits<{
  (e: 'select', id: string): void
}>()
</script>
