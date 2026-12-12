<script setup lang="ts">
defineProps<{ active: boolean; label: string; enabled: boolean }>()
defineEmits<{ toggle: [] }>()
const auto = defineModel<boolean>('auto')
const read = defineModel<boolean>('read')
</script>
<template>
  <div class="flex items-center gap-4 px-4 py-1.5 text-xs text-muted-foreground">
    <button
      v-if="enabled"
      :class="active ? 'font-medium text-destructive' : 'hover:text-foreground'"
      @click="$emit('toggle')"
    >
      {{ active ? '● End voice' : 'Start voice' }}
    </button>
    <span v-if="active" aria-live="polite" class="capitalize">{{ label }}</span>
    <label v-if="active"><input type="checkbox" v-model="auto" /> Auto-send</label>
    <label v-else><input type="checkbox" v-model="read" /> Read replies</label>
  </div>
</template>
