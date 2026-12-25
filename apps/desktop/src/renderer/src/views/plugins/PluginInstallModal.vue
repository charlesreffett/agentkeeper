<script setup lang="ts">
import type { PluginManifest } from '@agentkeeper/sdk'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
import { usePluginPlacement } from '@/composables/usePluginPlacement'
import { permissionLabel } from './plugin-permissions'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet'

const props = defineProps<{
  runtimeId: RuntimeId
  open: boolean
  manifest: PluginManifest
}>()

const { describePlacement } = usePluginPlacement(() => props.runtimeId)

const emit = defineEmits<{
  'update:open': [value: boolean]
  confirm: []
}>()

</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <SheetContent side="right" class="w-96 flex flex-col">
      <SheetHeader>
        <SheetTitle>{{ t('plugins.install.title') }}</SheetTitle>
        <SheetDescription>
          <i18n-t keypath="plugins.install.reviewBefore" scope="global">
            <template #plugin><strong>{{ manifest.name }}</strong></template>
            <template #version>{{ t('plugins.version', { version: manifest.version }) }}</template>
          </i18n-t>
        </SheetDescription>
      </SheetHeader>

      <div class="flex-1 overflow-y-auto py-4 space-y-3">
        <div v-if="manifest.description" class="text-sm text-muted-foreground">
          {{ manifest.description }}
        </div>

        <p class="text-sm">{{ describePlacement(manifest) }}</p>

        <div v-if="manifest.permissions.length === 0" class="text-sm text-muted-foreground italic">
          {{ t('plugins.install.noPermissions') }}
        </div>
        <div v-else>
          <p class="text-xs font-medium mb-2 uppercase tracking-wide text-muted-foreground">
            {{ t('plugins.install.permissions') }}
          </p>
          <ul class="space-y-1.5">
            <li
              v-for="perm in manifest.permissions"
              :key="perm"
              class="flex items-start gap-2 text-sm"
            >
              <span class="mt-0.5 text-warning">⚠</span>
              <span>{{ permissionLabel(perm, 'declaredBelow') }}</span>
            </li>
          </ul>
        </div>

        <div v-if="manifest.network?.hosts?.length" class="space-y-1">
          <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">{{ t('plugins.install.networkAllowlist') }}</p>
          <ul class="space-y-0.5">
            <li
              v-for="host in manifest.network.hosts"
              :key="host"
              class="font-mono text-xs text-foreground bg-muted/40 rounded px-2 py-0.5 inline-block mr-1"
            >
              {{ host }}
            </li>
          </ul>
        </div>

        <div v-if="manifest.environment?.variables?.length" class="space-y-1">
          <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">{{ t('plugins.install.environmentVariables') }}</p>
          <code class="text-xs">{{ manifest.environment.variables.join(', ') }}</code>
        </div>
      </div>

      <SheetFooter class="flex gap-2 justify-end">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">{{ t('common.action.cancel') }}</Button>
        <Button size="sm" @click="emit('confirm')">{{ t('common.action.install') }}</Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
