<script setup lang="ts">
import PageHeader from '@/components/PageHeader.vue'
import { Gauge } from '@/components/icons/app-icons'
</script>

<template>
  <div class="h-full flex flex-col overflow-hidden">
    <PageHeader title="Usage" description="Tokens, cost, and plan limits across every harness and model." />
    <div class="flex-1 overflow-auto p-6">
      <div class="mx-auto flex max-w-6xl flex-col items-center gap-2 py-24 text-center">
        <Gauge class="size-8 text-muted-foreground" />
        <p class="text-sm text-muted-foreground">Usage history and limits will appear here.</p>
      </div>
    </div>
  </div>
</template>
