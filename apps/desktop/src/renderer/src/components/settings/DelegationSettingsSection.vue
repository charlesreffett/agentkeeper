<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import type { RuntimeLinks } from '@/composables/useRuntimeLinks'
import { reachOf, type MapLink, type MapNode } from '@/lib/runtimeMap'
import { t } from '@/i18n'
import type { PeerLink } from '@shared/machine-links'
import type { RuntimeId } from '@shared/runtime-identity'

const props = defineProps<{ node: MapNode; links: RuntimeLinks }>()
const emit = defineEmits<{ edit: [link: MapLink] }>()
const names = computed(() => new Map(props.links.graph.nodes.map(node => [node.id, node.label])))
const reach = computed(() => reachOf(props.links.graph, props.node.id))
const leftovers = computed(() => props.links.graph.leftovers.filter(entry => entry.runtimeId === props.node.id))
const failure = computed(() => props.links.errors[props.node.id])

function forget(runtimeId: RuntimeId, link: PeerLink) {
  const peer = t('settings.machineLinks.identity', { owner: link.peer.owner, host: link.peer.host, profile: link.peer.profile })
  if (window.confirm(t('settings.machineLinks.confirmForget', { peer }))) void props.links.forget(runtimeId, link.id)
}
</script>

<template>
  <section class="space-y-3 text-sm" aria-labelledby="delegation-settings" data-testid="machine-links">
    <h2 id="delegation-settings" class="sr-only" :data-setting-key="'settings.machineLinks.title'">{{ t('settings.machineLinks.title') }}</h2>
    <p v-if="failure" role="alert" class="break-words text-destructive">{{ failure }}</p>
    <p v-else-if="!node.known" role="status" class="text-muted-foreground">{{ t('common.state.loading') }}</p>
    <p v-else-if="links.graph.nodes.length < 2" class="text-muted-foreground">{{ t('settings.machineLinks.needTwo') }}</p>
    <template v-else>
      <div class="flex flex-wrap items-center gap-2">
        <p class="mr-auto text-muted-foreground">{{ t(reach.hops.length ? 'settings.machineLinks.reach' : 'settings.machineLinks.reachNone', { label: node.label }) }}</p>
        <Button size="sm" variant="ghost" :disabled="links.busy" @click="links.refresh()">{{ t('settings.machineLinks.refresh') }}</Button>
      </div>
      <ul v-if="reach.hops.length" class="[container-type:inline-size] divide-y" data-testid="runtime-reach">
        <li v-for="{ link, via } in reach.hops" :key="link.id" class="grid gap-x-4 gap-y-0.5 py-2 [@container_(min-width:32rem)]:grid-cols-[11rem_1fr_auto]">
          <span class="truncate font-medium">{{ names.get(link.to) }}</span>
          <span class="text-muted-foreground">{{ via ? t('settings.machineLinks.through', { label: names.get(via) ?? '' }) : t('settings.machineLinks.directly') }}<span v-if="link.trouble" class="text-warning"> · {{ t(`settings.machineLinks.${link.trouble}`) }}</span></span>
          <span>{{ t(`settings.machineLinks.accessShort.${link.access}`) }}</span>
        </li>
      </ul>
      <div v-for="stop in reach.stops" :key="`${stop.link.id}-${stop.next}`" class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-muted px-3 py-2" data-testid="runtime-stop">
        <span class="mr-auto">{{ t(stop.reason === 'off' ? 'settings.machineLinks.stopOff' : 'settings.machineLinks.stopLimit', { at: names.get(stop.link.to) ?? '', next: names.get(stop.next) ?? '' }) }}</span>
        <Button v-if="stop.reason === 'off' && links.canUpdate(stop.link)" size="sm" variant="outline" @click="emit('edit', stop.link)">{{ t('settings.machineLinks.changeAccess') }}</Button>
      </div>
    </template>
    <p v-if="links.error" role="alert" class="break-words text-destructive">{{ links.error }}</p>
    <p v-if="links.unconfirmed" role="status">{{ t('settings.machineLinks.unconfirmed') }}</p>
    <div v-if="leftovers.length" class="space-y-1">
      <p class="text-muted-foreground">{{ t('settings.machineLinks.leftovers') }}</p>
      <ul class="divide-y rounded-md border">
        <li v-for="{ runtimeId, link } in leftovers" :key="link.id" class="flex items-center gap-3 px-3 py-2">
          <span class="mr-auto min-w-0 break-words">{{ t(`settings.machineLinks.${link.direction}`) }} · {{ link.peer.host }}</span>
          <Button size="sm" variant="outline" class="text-destructive" :disabled="links.busy" @click="forget(runtimeId, link)">{{ t('settings.machineLinks.remove') }}</Button>
        </li>
      </ul>
    </div>
  </section>
</template>
