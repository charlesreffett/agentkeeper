<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { PeerIdentity, PeerLink } from '@shared/machine-links'
import { Button } from '@/components/ui/button'
import { useMachineLinks } from '@/composables/useMachineLinks'
import { formatters, t } from '@/i18n'
import { useRuntimesStore } from '@/stores/runtimes'

const runtimes = useRuntimesStore()
const connected = computed(() => runtimes.connected.map(runtime => runtime.id))
const links = reactive(useMachineLinks(connected))
const supportsExecution = computed(() => links.source.state?.executionEnabled !== undefined &&
  links.destination.state?.executionEnabled !== undefined)
const grants = computed(() => links.reverse ? [links.destination, links.source] : [links.destination])

function identity(peer: PeerIdentity) {
  return t('settings.machineLinks.identity', { owner: peer.owner, host: peer.host, profile: peer.profile })
}

function remove(kind: 'forget' | 'revoke', link: PeerLink) {
  const key = kind === 'forget' ? 'settings.machineLinks.confirmForget' : 'settings.machineLinks.confirmRevoke'
  if (window.confirm(t(key, { peer: identity(link.peer) }))) void links.act(kind, link.id)
}
</script>

<template>
  <section class="space-y-3 text-xs" aria-labelledby="linked-machines" data-testid="machine-links">
    <h2 id="linked-machines" class="text-sm font-semibold" :data-setting-key="'settings.machineLinks.title'">{{ t('settings.machineLinks.title') }}</h2>
    <p class="text-muted-foreground">{{ t('settings.machineLinks.access') }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <label class="flex min-w-0 items-center gap-2">
        {{ t('settings.machineLinks.source') }}
        <select v-model="links.sourceId" :disabled="links.busy || !connected.length" class="min-w-0 rounded-md border border-input bg-background px-2 py-1.5">
          <option v-for="id in connected" :key="id" :value="id">{{ runtimes.labelOf(id) }}</option>
        </select>
      </label>
      <Button size="sm" variant="ghost" :disabled="links.busy || !links.sourceId" @click="links.refresh()">{{ t('settings.machineLinks.refresh') }}</Button>
      <Button v-if="!links.destinationId && links.destinations.length" size="sm" variant="outline" :disabled="links.busy || !links.source.state" @click="links.destinationId = links.destinations[0] ?? ''">{{ t('settings.machineLinks.link') }}</Button>
    </div>
    <p v-if="!links.destinations.length" class="text-muted-foreground">{{ t('settings.machineLinks.needTwo') }}</p>
    <p v-if="links.source.error" role="alert" class="text-destructive">{{ links.source.error }}</p>
    <p v-else-if="links.sourceId && !links.source.state" role="status">{{ t('common.state.loading') }}</p>
    <template v-if="links.source.state">
      <p class="break-words font-medium">{{ identity(links.source.state.identity) }}</p>
      <form v-if="links.destinationId" class="space-y-3 rounded-lg border p-4" @submit.prevent="links.link">
        <fieldset :disabled="links.busy" class="min-w-0 space-y-3">
          <label class="flex items-center gap-2">
            {{ t('settings.machineLinks.destination') }}
            <select v-model="links.destinationId" class="min-w-0 rounded-md border border-input bg-background px-2 py-1.5">
              <option v-for="id in links.destinations" :key="id" :value="id">{{ runtimes.labelOf(id) }}</option>
            </select>
          </label>
          <p v-if="links.destination.error" role="alert" class="text-destructive">{{ links.destination.error }}</p>
          <p v-else-if="!links.destination.state" role="status">{{ t('common.state.loading') }}</p>
          <p v-else-if="links.samePeer" role="alert" class="text-destructive">{{ t('errors.machineLinks.self') }}</p>
          <template v-else>
            <label class="flex items-center gap-2">
              <input v-model="links.reverse" type="checkbox" />
              {{ t('settings.machineLinks.reverse') }}
            </label>
            <div v-for="(grant, index) in grants" :key="grant.state?.identity.peerId" class="space-y-2 border-t pt-3">
              <template v-if="grant.state">
                <p class="break-words font-medium">{{ identity(index ? links.destination.state.identity : links.source.state.identity) }} → {{ identity(grant.state.identity) }}</p>
                <label class="block">
                  {{ t('settings.machineLinks.endpoint') }}
                  <input v-model="grant.endpoint" :readonly="grant.state.listening" type="url" required pattern="https://.+" spellcheck="false" class="mt-1 block w-full rounded-md border border-input bg-background px-2 py-1.5 font-mono" />
                </label>
                <fieldset class="max-h-40 space-y-1 overflow-auto">
                  <legend class="text-muted-foreground">{{ t('settings.machineLinks.projects') }}</legend>
                  <label v-for="project in grant.state.projects" :key="project.id" class="flex items-center gap-2">
                    <input v-model="grant.projectIds" type="checkbox" :value="project.id" />
                    <span class="break-all">{{ project.name }}</span>
                  </label>
                  <p v-if="!grant.projectIds.length">{{ t('settings.machineLinks.none') }}</p>
                </fieldset>
                <label class="flex items-start gap-2">
                  <input v-model="grant.execution" type="checkbox" :disabled="!supportsExecution || !grant.state.executionEnabled" />
                  {{ t('settings.machineLinks.execute', { account: identity(grant.state.identity) }) }}
                </label>
                <p v-if="!supportsExecution || !grant.state.executionEnabled" class="text-muted-foreground">{{ t('settings.machineLinks.disabled') }}</p>
                <p v-else-if="grant.execution" role="alert" class="text-destructive">
                  {{ t('settings.machineLinks.warning', { account: identity(grant.state.identity) }) }}
                </p>
              </template>
            </div>
            <label class="flex items-start gap-2">
              <input v-model="links.approved" type="checkbox" required />
              {{ t('settings.machineLinks.approve') }}
            </label>
          </template>
          <div class="flex gap-2">
            <Button type="submit" size="sm" :disabled="!links.canLink">{{ t('settings.machineLinks.link') }}</Button>
            <Button type="button" variant="ghost" size="sm" @click="links.destinationId = ''">{{ t('common.action.cancel') }}</Button>
          </div>
        </fieldset>
      </form>
      <p v-if="links.error" role="alert" class="break-words text-destructive">{{ links.error }}</p>
      <p v-if="links.busy" role="status">{{ t('common.state.loading') }}</p>
      <p v-if="links.notice" role="status">{{ t(`settings.machineLinks.${links.notice}`) }}</p>
      <p v-if="!links.source.state.links.length" class="text-muted-foreground">{{ t('settings.machineLinks.empty') }}</p>
      <ul v-else class="divide-y rounded-lg border">
        <li v-for="link in links.source.state.links" :key="link.id" class="space-y-2 break-words px-4 py-3">
          <p class="font-medium">{{ t(`settings.machineLinks.${link.direction}`) }} · {{ identity(link.peer) }}</p>
          <p>{{ link.execution ? t('settings.machineLinks.execution') : t('settings.machineLinks.discovery') }}</p>
          <p role="status">
            {{ t(`settings.machineLinks.${link.status}`) }} · {{ link.lastContactAt ? t('settings.machineLinks.last', { when: formatters.relative(link.lastContactAt) }) : t('settings.machineLinks.never') }}
          </p>
          <p class="text-muted-foreground">{{ t('settings.machineLinks.projects') }} · {{ link.projects.map(p => p.name).join(', ') || t('settings.machineLinks.none') }}</p>
          <div class="flex flex-wrap gap-2">
            <Button v-if="link.direction === 'outbound' && link.status !== 'revoked'" size="sm" variant="outline" :disabled="links.busy" @click="links.act('test', link.id)">{{ t('settings.machineLinks.test') }}</Button>
            <Button v-if="link.status !== 'revoked'" size="sm" variant="outline" class="text-destructive" :disabled="links.busy" @click="remove('revoke', link)">{{ t('settings.machineLinks.revoke') }}</Button>
            <Button v-if="link.direction === 'outbound' || link.status === 'revoked'" size="sm" variant="ghost" :disabled="links.busy" @click="remove('forget', link)">{{ t('settings.machineLinks.forget') }}</Button>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>
