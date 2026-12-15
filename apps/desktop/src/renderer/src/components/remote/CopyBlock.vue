<script setup lang="ts">
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'

const props = defineProps<{ label: string; value: string }>()
const copied = ref(false)

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1500)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <div class="space-y-1">
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-medium">{{ label }}</span>
      <Button size="sm" variant="ghost" class="h-7 px-2 text-xs" @click="copy">{{ copied ? t('settings.remote.copied') : t('settings.remote.copy') }}</Button>
    </div>
    <pre class="overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/50 px-3 py-2 font-mono text-xs select-text">{{ value }}</pre>
  </div>
</template>
