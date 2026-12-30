<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { DatabaseStorage } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()
const info = ref<DatabaseStorage>()
const busy = ref(false)
const error = ref('')
const fields = ['database', 'images', 'usage', 'actions', 'free', 'wal', 'backups'] as const

async function run(action: Parameters<typeof window.agentkeeper.usage.storage>[1]) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    info.value = await window.agentkeeper.usage.storage(props.runtimeId, action)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    busy.value = false
  }
}

onMounted(() => run('inspect'))
</script>

<template>
  <section class="space-y-3" :aria-busy="busy">
    <div class="flex items-center justify-between">
      <h2 class="text-sm font-semibold" :data-setting-key="'settings.storage.title'">{{ t('settings.storage.title') }}</h2>
      <button class="text-xs underline disabled:opacity-50" :disabled="busy" @click="run('inspect')">{{ t('settings.storage.refresh') }}</button>
    </div>
    <p v-if="error" role="alert" class="text-xs text-destructive">{{ error }}</p>
    <template v-if="info">
      <dl class="divide-y rounded-lg border px-4 text-xs">
        <div v-for="field in fields" :key="field" class="flex justify-between py-2" :class="['images', 'usage', 'actions', 'free'].includes(field) ? 'pl-4 text-muted-foreground' : 'font-medium'">
          <dt>{{ t(`settings.storage.${field}`) }}</dt>
          <dd class="tabular-nums">{{ t('settings.storage.size', { size: (info[field] / 1048576).toFixed(2) }) }}</dd>
        </div>
      </dl>
      <div class="flex items-center justify-between gap-4">
        <p class="text-xs text-muted-foreground" role="status">{{ t(info.incremental ? 'settings.storage.hint' : info.scheduled ? 'settings.storage.pending' : 'settings.storage.upgrade') }}</p>
        <button class="shrink-0 rounded-md border px-3 py-2 text-xs disabled:opacity-50" :disabled="busy || info.scheduled || (info.incremental && !info.free)" @click="run('reclaim')">
          {{ t('settings.storage.reclaim') }}
        </button>
      </div>
      <label class="flex items-start gap-2 text-xs">
        <input type="checkbox" :checked="info.trim" :disabled="busy" @click.prevent="run(info.trim ? 'keep' : 'trim')">
        {{ t('settings.storage.trim') }}
      </label>
    </template>
  </section>
</template>
