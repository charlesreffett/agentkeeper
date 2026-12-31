<script setup lang="ts">
import { computed, reactive, toRef } from 'vue'
import type { PeerIdentity, PeerLink } from '@shared/machine-links'
import { Button } from '@/components/ui/button'
import { useMachineLinks } from '@/composables/useMachineLinks'
import { formatters, t } from '@/i18n'
import { useRuntimesStore } from '@/stores/runtimes'
import type { RuntimeId } from '@shared/runtime-identity'

const accessLevels = ['read', 'edit', 'full'] as const
const props = defineProps<{ runtimeId: RuntimeId }>()
const runtimes = useRuntimesStore()
const connected = computed(() => runtimes.connected.map(runtime => runtime.id))
const links = reactive(useMachineLinks(connected, toRef(props, 'runtimeId')))
const grants = computed(() => links.reverse ? [links.destination, links.source] : [links.destination])

function accessLabel(link: PeerLink) {
  if (!link.execution) return t('settings.machineLinks.discovery')
  return link.policy?.access ? t(`settings.remote.accessLevels.${link.policy.access}`) : t('settings.machineLinks.execution')
}

function identity(peer: PeerIdentity) {
  return t('settings.machineLinks.identity', { owner: peer.owner, host: peer.host, profile: peer.profile })
}

function removeRemainingGrant() {
  if (!links.source.state || !links.destination.state) return
  const peer = identity(links.source.state.identity) + ' → ' + identity(links.destination.state.identity)
  if (window.confirm(t('settings.machineLinks.confirmRemove', { peer }))) void links.removeRemainingGrant()
}

function remove(link: PeerLink) {
  const key = link.status === 'revoked' ? 'settings.machineLinks.confirmForget' : 'settings.machineLinks.confirmRemove'
  if (window.confirm(t(key, { peer: identity(link.peer) }))) void links.act('remove', link.id)
}
</script>

<template>
  <section class="space-y-3 text-xs" aria-labelledby="delegation-settings" data-testid="machine-links">
    <h2 id="delegation-settings" class="sr-only" :data-setting-key="'settings.machineLinks.title'">{{ t('settings.machineLinks.title') }}</h2>
    <p class="text-muted-foreground">{{ t('settings.machineLinks.access') }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" :disabled="links.busy || !links.sourceId" @click="links.refresh()">{{ t('settings.machineLinks.refresh') }}</Button>
      <Button v-if="!links.destinationId && links.destinations.length" size="sm" variant="outline" :disabled="links.busy || !links.source.state" @click="links.destinationId = links.destinations[0] ?? ''">{{ t('settings.machineLinks.configure') }}</Button>
    </div>
    <p v-if="!links.destinations.length" class="text-muted-foreground">{{ t('settings.machineLinks.needTwo') }}</p>
    <p v-if="links.source.error" role="alert" class="text-destructive">{{ links.source.error }}</p>
    <p v-else-if="links.sourceId && !links.source.state" role="status">{{ t('common.state.loading') }}</p>
    <template v-if="links.source.state">
      <p class="break-words font-medium">{{ t('settings.machineLinks.source') }} · {{ identity(links.source.state.identity) }}</p>
      <div v-if="links.destinationId" class="space-y-3 rounded-lg border p-4">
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
          <p v-else-if="links.outbound" role="status">{{ t('errors.machineLinks.duplicate') }}</p>
          <div v-else-if="links.remainingGrant" class="space-y-2">
            <p role="status">{{ t('settings.machineLinks.remainingGrant', { destination: runtimes.labelOf(links.destinationId) }) }}</p>
            <p>{{ identity(links.source.state.identity) }} → {{ identity(links.destination.state.identity) }}</p>
            <p>{{ accessLabel(links.remainingGrant) }}</p>
            <Button type="button" size="sm" variant="outline" class="text-destructive" @click="removeRemainingGrant">{{ t('settings.machineLinks.remove') }}</Button>
          </div>
          <p v-else-if="!links.enabled" role="status">{{ t('settings.machineLinks.disabled') }}</p>
          <template v-else>
            <label class="flex items-center gap-2">
              <input v-model="links.reverse" type="checkbox" />
              {{ t('settings.machineLinks.reverse', { from: runtimes.labelOf(links.destinationId), to: runtimes.labelOf(links.sourceId) }) }}
            </label>
            <div v-for="(grant, index) in grants" :key="grant.state?.identity.peerId" class="space-y-3 border-t pt-3">
              <template v-if="grant.state">
                <p class="break-words text-sm font-medium">{{ t('settings.machineLinks.direction', {
                  from: runtimes.labelOf(index ? links.destinationId : links.sourceId),
                  to: runtimes.labelOf(index ? links.sourceId : links.destinationId),
                }) }}</p>
                <p v-if="!grant.state.projects.length" role="status">{{ t('settings.machineLinks.noProjects') }}</p>
                <fieldset v-else class="space-y-2">
                  <legend class="text-muted-foreground">{{ t('settings.machineLinks.projects') }}</legend>
                  <div class="flex flex-wrap gap-4">
                    <label class="flex items-center gap-2">
                      <input v-model="grant.allProjects" type="radio" :name="'scope-' + index" :value="true" />
                      {{ t('settings.machineLinks.allProjects') }} ({{ grant.state.projects.length }})
                    </label>
                    <label class="flex items-center gap-2">
                      <input v-model="grant.allProjects" type="radio" :name="'scope-' + index" :value="false" />
                      {{ t('settings.machineLinks.selectedProjects') }}
                    </label>
                  </div>
                  <div v-if="!grant.allProjects" class="max-h-40 space-y-1 overflow-auto">
                    <label v-for="project in grant.state.projects" :key="project.id" class="flex items-center gap-2">
                      <input v-model="grant.projectIds" type="checkbox" :value="project.id" />
                      <span class="break-all">{{ project.name }}</span>
                    </label>
                  </div>
                  <p v-if="!grant.validScope" role="status">{{ t('settings.machineLinks.projectLimit') }}</p>
                </fieldset>
                <template v-if="grant.state.workerPolicy">
                  <label v-if="grant.state.workerAccess" class="flex items-center gap-2">
                    {{ t('settings.remote.maxAccess') }}
                    <select v-model="grant.access" class="rounded-md border border-input bg-background p-2">
                      <option v-for="level in accessLevels" :key="level" :value="level">{{ t(`settings.remote.accessLevels.${level}`) }}</option>
                    </select>
                  </label>
                  <label class="flex items-center gap-2"><input v-model="grant.shared" type="checkbox" />{{ t('settings.machineLinks.shared') }}</label>
                  <label v-if="!grant.state.workerAccess || grant.access === 'full'" class="flex items-center gap-2"><input v-model="grant.delegate" type="checkbox" />{{ t('settings.machineLinks.delegate') }}</label>
                  <p class="text-muted-foreground">{{ t('settings.machineLinks.idle') }}</p>
                </template>
                <details class="text-muted-foreground">
                  <summary class="cursor-pointer break-all">{{ t('settings.machineLinks.endpoint') }} · {{ grant.endpoint }}</summary>
                  <input v-model="grant.endpoint" :aria-label="t('settings.machineLinks.endpoint')" :readonly="grant.state.listening" type="url" spellcheck="false" class="mt-2 w-full rounded-md border border-input bg-background px-2 py-1.5 font-mono text-foreground" />
                </details>
                <p v-if="!grant.state.workerAccess || grant.access === 'full'" class="break-words text-destructive">{{ t('settings.machineLinks.warning', { account: identity(grant.state.identity) }) }}</p>
              </template>
            </div>
            <p class="text-muted-foreground">{{ t('settings.machineLinks.approve') }}</p>
          </template>
          <div class="flex gap-2">
            <Button v-if="!links.remainingGrant && !links.outbound" type="button" size="sm" :disabled="!links.canLink" @click="links.link()">{{ t('settings.machineLinks.grant') }}</Button>
            <Button type="button" variant="ghost" size="sm" @click="links.destinationId = ''">{{ t('common.action.cancel') }}</Button>
          </div>
        </fieldset>
      </div>
      <p v-if="links.error" role="alert" class="break-words text-destructive">{{ links.error }}</p>
      <p v-if="links.busy" role="status">{{ t('common.state.loading') }}</p>
      <p v-if="links.notice" role="status">{{ t(`settings.machineLinks.${links.notice}`) }}</p>
      <p v-if="!links.source.state.links.length && !links.destinationId" class="text-muted-foreground">{{ t('settings.machineLinks.empty') }}</p>
      <ul v-else class="divide-y rounded-lg border">
        <li v-for="link in links.source.state.links" :key="link.id" class="space-y-2 break-words px-4 py-3">
          <p class="font-medium">{{ t(`settings.machineLinks.${link.direction}`) }} · {{ identity(link.peer) }}</p>
          <p v-if="link.policy" class="text-muted-foreground">
            {{ link.policy.shared ? t('settings.machineLinks.shared') : t('settings.machineLinks.isolated') }}
            <template v-if="link.policy.delegate"> · {{ t('settings.machineLinks.delegate') }}</template>
          </p>
          <p>{{ accessLabel(link) }}</p>
          <p role="status">
            {{ t(`settings.machineLinks.${link.status}`) }} · {{ link.lastContactAt ? t('settings.machineLinks.last', { when: formatters.relative(link.lastContactAt) }) : t('settings.machineLinks.never') }}
          </p>
          <p class="text-muted-foreground">{{ t('settings.machineLinks.projects') }} · {{ link.projects.map(p => p.name).join(', ') || t('settings.machineLinks.none') }}</p>
          <div class="flex flex-wrap gap-2">
            <Button v-if="link.direction === 'outbound' && link.status !== 'revoked'" size="sm" variant="outline" :disabled="links.busy" @click="links.act('test', link.id)">{{ t('settings.machineLinks.test') }}</Button>
            <Button type="button" size="sm" variant="outline" class="text-destructive" :disabled="links.busy" @click="remove(link)">{{ t('settings.machineLinks.remove') }}</Button>
          </div>
        </li>
      </ul>
    </template>
  </section>
</template>
