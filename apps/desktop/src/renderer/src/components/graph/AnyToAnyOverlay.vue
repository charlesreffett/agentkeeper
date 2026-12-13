<template>
  <Panel position="top-center" class="pointer-events-none">
    <div class="mt-2 px-3 py-1.5 rounded-full bg-popover/90 border border-border text-xs text-muted-foreground flex items-center gap-2">
      <span class="w-2 h-2 rounded-full bg-success inline-block"></span>
      {{ t('agencies.anyToAnyOverlay.hint') }}
    </div>
  </Panel>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { Panel } from '@vue-flow/core'
</script>
