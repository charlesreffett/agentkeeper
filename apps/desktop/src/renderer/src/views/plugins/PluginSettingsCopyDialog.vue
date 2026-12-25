<script setup lang="ts">
import { ref } from 'vue'
import type { PluginSettingsOffer } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
import { useRuntimesStore } from '@/stores/runtimes'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const props = defineProps<{ runtimeId: RuntimeId; pluginId: string; pluginName: string; offer: PluginSettingsOffer }>()
const emit = defineEmits<{ close: []; copied: [] }>()

const machine = useRuntimesStore().labelOf(props.runtimeId)
const selected = ref(props.offer.copy.map(({ key }) => key))
const copying = ref(false)
const error = ref<string | null>(null)

async function copy() {
  copying.value = true
  error.value = null
  try {
    await window.agentkeeper.plugins.copySettings(props.runtimeId, props.pluginId, [...selected.value])
    emit('copied')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    copying.value = false
  }
}
</script>

<template>
  <Dialog :open="true" @update:open="(open: boolean) => { if (!open) emit('close') }">
    <DialogContent class="max-w-[560px]">
      <div class="grid gap-4" data-testid="plugin-settings-copy">
        <DialogHeader>
          <DialogTitle>{{ t('plugins.copySettings.title', { machine }) }}</DialogTitle>
          <DialogDescription>{{ t(offer.copy.length ? 'plugins.copySettings.description' : 'plugins.copySettings.nothing', { plugin: pluginName, machine }) }}</DialogDescription>
        </DialogHeader>

        <ul v-if="offer.copy.length" class="divide-y divide-border rounded-md border border-border">
          <li v-for="item in offer.copy" :key="item.key">
            <label class="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
              <input v-model="selected" type="checkbox" :value="item.key" class="mt-1 rounded border-input" />
              <span class="min-w-0 flex-1">
                <span class="block font-medium">{{ item.title }}</span>
                <span class="block break-all text-xs text-muted-foreground">{{ typeof item.value === 'boolean' ? t(item.value ? 'plugins.copySettings.on' : 'plugins.copySettings.off') : item.value }}</span>
              </span>
            </label>
          </li>
        </ul>

        <section v-if="offer.leftOut.length" class="space-y-2">
          <h3 class="text-sm font-medium">{{ t('plugins.copySettings.leftOut', { machine }) }}</h3>
          <ul class="space-y-2">
            <li v-for="item in offer.leftOut" :key="item.key" class="text-sm">
              <span class="block">{{ item.title }}</span>
              <span class="block text-xs text-muted-foreground">{{ t(`plugins.copySettings.reason.${item.reason}`) }}</span>
            </li>
          </ul>
        </section>
        <p class="text-xs text-muted-foreground">{{ t('plugins.copySettings.otherData') }}</p>
        <p v-if="error" class="text-xs text-destructive" role="alert">{{ error }}</p>

        <DialogFooter>
          <Button variant="outline" :disabled="copying" @click="emit('close')">{{ offer.copy.length ? t('plugins.copySettings.skip') : t('common.action.close') }}</Button>
          <Button v-if="offer.copy.length" :disabled="copying || !selected.length" @click="copy">{{ copying ? t('plugins.copySettings.copying') : t('plugins.copySettings.confirm') }}</Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>
</template>
