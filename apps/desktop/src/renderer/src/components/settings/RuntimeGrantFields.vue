<script setup lang="ts">
import type { PeerState } from '@shared/machine-links'
import { t } from '@/i18n'

export interface GrantFields {
  state?: PeerState
  access: 'read' | 'edit' | 'full'
  shared: boolean
  delegate: boolean
  allProjects: boolean
  projectIds: string[]
  validScope: boolean
}

const levels = ['read', 'edit', 'full'] as const
defineProps<{ label: string; name: string }>()
const grant = defineModel<GrantFields>({ required: true })
</script>

<template>
  <div class="space-y-4 text-sm">
    <template v-if="grant.state?.workerPolicy">
      <fieldset v-if="grant.state.workerAccess" class="space-y-1.5">
        <legend class="mb-1.5 font-medium">{{ t('settings.machineLinks.accessOn', { label }) }}</legend>
        <label v-for="level in levels" :key="level" class="flex items-baseline gap-2">
          <input v-model="grant.access" type="radio" :name="name + '-access'" :value="level" />
          <span>{{ t(`settings.machineLinks.accessShort.${level}`) }} <span class="text-muted-foreground">{{ t(`settings.machineLinks.accessHint.${level}`) }}</span></span>
        </label>
      </fieldset>
      <fieldset class="space-y-1.5">
        <legend class="mb-1.5 font-medium">{{ t('settings.machineLinks.passTitle') }}</legend>
        <label class="flex items-baseline gap-2" :class="grant.state.workerAccess && grant.access !== 'full' && 'text-muted-foreground'">
          <input type="checkbox" data-testid="runtime-pass-on" :disabled="grant.state.workerAccess && grant.access !== 'full'"
            :checked="grant.delegate && (!grant.state.workerAccess || grant.access === 'full')" @change="grant.delegate = ($event.target as HTMLInputElement).checked" />
          {{ t('settings.machineLinks.passOn', { label }) }}
        </label>
        <p v-if="grant.state.workerAccess && grant.access !== 'full'" class="pl-5 text-xs text-muted-foreground">{{ t('settings.machineLinks.passNeedsFull') }}</p>
      </fieldset>
    </template>
    <p v-if="!grant.state?.projects.length" role="status">{{ t('settings.machineLinks.noProjects') }}</p>
    <fieldset v-else class="space-y-1.5">
      <legend class="mb-1.5 font-medium">{{ t('settings.machineLinks.projects') }}</legend>
      <label class="flex items-baseline gap-2"><input v-model="grant.allProjects" type="radio" :name="name + '-scope'" :value="true" />{{ t('settings.machineLinks.allProjects') }} ({{ grant.state.projects.length }})</label>
      <label class="flex items-baseline gap-2"><input v-model="grant.allProjects" type="radio" :name="name + '-scope'" :value="false" />{{ t('settings.machineLinks.selectedProjects') }}</label>
      <div v-if="!grant.allProjects" class="max-h-40 space-y-1 overflow-auto pl-5">
        <label v-for="project in grant.state.projects" :key="project.id" class="flex items-baseline gap-2">
          <input v-model="grant.projectIds" type="checkbox" :value="project.id" /><span class="break-all">{{ project.name }}</span>
        </label>
      </div>
      <p v-if="!grant.validScope" role="status" class="text-xs">{{ t('settings.machineLinks.projectLimit') }}</p>
      <label v-if="grant.state.workerPolicy" class="flex items-baseline gap-2"><input v-model="grant.shared" type="checkbox" />{{ t('settings.machineLinks.shared') }}</label>
    </fieldset>
    <p v-if="grant.state && (!grant.state.workerAccess || grant.access === 'full')" class="break-words text-xs text-destructive">
      {{ t('settings.machineLinks.warning', { account: t('settings.machineLinks.identity', { owner: grant.state.identity.owner, host: grant.state.identity.host, profile: grant.state.identity.profile }) }) }}
    </p>
  </div>
</template>
