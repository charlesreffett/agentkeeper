<script setup lang="ts">
import { computed, reactive, toRef, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { RuntimeId } from '@shared/runtime-identity'
import { Button } from '@/components/ui/button'
import { useMachineLinks } from '@/composables/useMachineLinks'
import { useRuntimesStore } from '@/stores/runtimes'
import { t } from '@/i18n'
import RuntimeGrantFields from './RuntimeGrantFields.vue'

const props = defineProps<{ from: RuntimeId; to: RuntimeId }>()
const emit = defineEmits<{ done: []; cancel: []; changed: [] }>()
const runtimes = useRuntimesStore()
const connected = computed(() => runtimes.connected.map(runtime => runtime.id))
const links = reactive(useMachineLinks(connected, toRef(props, 'from')))
watch(() => [props.from, props.to], () => { links.destinationId = props.to }, { immediate: true })
const names = computed(() => ({ from: runtimes.labelOf(props.from), to: runtimes.labelOf(props.to) }))
const gone = computed(() => !connected.value.includes(props.from) || !connected.value.includes(props.to))

async function link() {
  await links.link()
  if (links.error || !links.notice) return emit('changed')
  if (links.notice === 'reverseFailed') toast.warning(t('settings.machineLinks.reverseFailed', names.value))
  else toast.success(t(`settings.machineLinks.${links.notice}`, names.value))
  emit('done')
}

async function removeRemaining() {
  if (!window.confirm(t('settings.machineLinks.confirmRemove', { peer: `${names.value.from} → ${names.value.to}` }))) return
  await links.removeRemainingGrant()
  emit('changed')
}
</script>

<template>
  <form class="space-y-4 border-t px-5 py-4 text-sm" data-testid="runtime-link-form" @submit.prevent="link">
    <h3 class="font-semibold">{{ t('settings.machineLinks.direction', names) }}</h3>
    <p v-if="gone" role="alert" class="text-destructive">{{ t('settings.machineLinks.disconnected') }}</p>
    <p v-else-if="links.source.error || links.destination.error" role="alert" class="break-words text-destructive">{{ links.source.error || links.destination.error }}</p>
    <p v-else-if="!links.source.state || !links.destination.state" role="status">{{ t('common.state.loading') }}</p>
    <p v-else-if="links.samePeer" role="alert" class="text-destructive">{{ t('errors.machineLinks.self') }}</p>
    <p v-else-if="links.outbound" role="status">{{ t('errors.machineLinks.duplicate') }}</p>
    <div v-else-if="links.remainingGrant" class="space-y-2">
      <p role="status">{{ t('settings.machineLinks.remainingGrant', { destination: names.to }) }}</p>
      <Button type="button" size="sm" variant="outline" class="text-destructive" :disabled="links.busy" @click="removeRemaining">{{ t('settings.machineLinks.remove') }}</Button>
    </div>
    <p v-else-if="!links.enabled" role="status">{{ t('settings.machineLinks.disabled') }}</p>
    <fieldset v-else :disabled="links.busy" class="min-w-0 space-y-4">
      <RuntimeGrantFields v-model="links.destination" name="forward" :label="names.to" />
      <label class="flex items-baseline gap-2"><input v-model="links.reverse" type="checkbox" />{{ t('settings.machineLinks.reverse', { from: names.to, to: names.from }) }}</label>
      <RuntimeGrantFields v-if="links.reverse" v-model="links.source" name="reverse" class="border-l pl-4" :label="names.from" />
      <details class="text-xs text-muted-foreground">
        <summary class="cursor-pointer break-all">{{ t('settings.machineLinks.endpoint') }} · {{ links.destination.endpoint }}</summary>
        <label v-for="side in links.reverse ? [links.destination, links.source] : [links.destination]" :key="side.state?.identity.peerId" class="mt-2 block space-y-1">
          <span>{{ side.state?.identity.host }}</span>
          <input v-model="side.endpoint" :readonly="side.state?.listening" type="url" spellcheck="false" class="w-full rounded-md border border-input bg-background px-2 py-1.5 font-mono text-foreground" />
        </label>
      </details>
      <p class="text-xs text-muted-foreground">{{ t('settings.machineLinks.approve') }} {{ t('settings.machineLinks.idle') }}</p>
    </fieldset>
    <p v-if="links.error" role="alert" class="break-words text-destructive">{{ links.error }}</p>
    <div class="flex gap-2">
      <Button type="submit" size="sm" data-testid="runtime-link-save" :disabled="!links.canLink">{{ t('settings.machineLinks.grant') }}</Button>
      <Button type="button" size="sm" variant="ghost" @click="emit('cancel')">{{ t('common.action.cancel') }}</Button>
    </div>
  </form>
</template>
