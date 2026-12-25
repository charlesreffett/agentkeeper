<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import { isEffortId, type AppSettings } from '@shared/ipc-contract'
import { Button } from '@/components/ui/button'
import ExecutionTargetPicker from '@/components/ExecutionTargetPicker.vue'
import EffortPicker from '@/components/EffortPicker.vue'
import { useRuntimeSettings } from '@/composables/useSettingsQuery'
import { useHarnessAuth, useHarnessList, useSetActiveHarness } from '@/composables/useHarness'
import { queryKeys } from '@/lib/queryKeys'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()

const queryClient = useQueryClient()
const { settings: storedSettings, saveSettings } = useRuntimeSettings(() => props.runtimeId)
const { data: harnesses } = useHarnessList(() => props.runtimeId)
const { data: harnessAuth } = useHarnessAuth(() => props.runtimeId)
const setActiveHarness = useSetActiveHarness()

const draft = ref<Pick<AppSettings, 'defaultModel' | 'defaultEffort' | 'harnessId' | 'harnessBins'> | null>(null)
const configHarnessId = ref<string | null>(null)
const configValues = ref<Record<string, string | boolean>>({})
const secretInputs = ref<Record<string, string>>({})
const storedSecretFields = ref<string[]>([])
const authenticatingId = ref<string | null>(null)

watch(storedSettings, (value) => {
  if (!value || draft.value) return
  const next = {
    defaultModel: value.defaultModel,
    defaultEffort: isEffortId(value.defaultEffort) ? value.defaultEffort : 'medium',
    harnessId: value.harnessId,
    harnessBins: { ...value.harnessBins },
  }
  draft.value = { ...next, harnessBins: { ...next.harnessBins } }
}, { immediate: true })

const activeHarness = computed(() => harnesses.value?.find(item => item.id === draft.value?.harnessId))

function binaryPathFor(harnessId: string): string {
  return draft.value?.harnessBins?.[harnessId] ?? ''
}

function setBinaryPath(harnessId: string, value: string): void {
  if (!draft.value) return
  const harnessBins = { ...draft.value.harnessBins }
  if (value) harnessBins[harnessId] = value
  else delete harnessBins[harnessId]
  draft.value.harnessBins = harnessBins
}

watch(() => draft.value?.harnessId, async (id) => {
  if (!id) return
  const config = await window.agentkeeper.harness.getConfiguration(props.runtimeId, id)
  if (draft.value?.harnessId !== id) return
  configHarnessId.value = id
  configValues.value = { ...config.values }
  secretInputs.value = {}
  storedSecretFields.value = config.secretFields
  if (storedSettings.value?.harnessId !== id) save()
}, { immediate: true })

function changeDefaultEffort(value: string) {
  if (draft.value && isEffortId(value)) {
    draft.value.defaultEffort = value
    save()
  }
}

function authFor(id: string) {
  return harnessAuth.value?.find(item => item.id === id)
}

async function authenticate(id: string) {
  authenticatingId.value = id
  try {
    await window.agentkeeper.harness.authenticate(props.runtimeId, id)
    await queryClient.invalidateQueries({ queryKey: queryKeys.harness.auth(props.runtimeId) })
    toast.success(t('settings.models.authCompleted'))
  } catch (error) {
    toast.error(t('settings.models.authFailed'), { description: error instanceof Error ? error.message : String(error) })
  } finally {
    authenticatingId.value = null
  }
}

async function removeSecret(fieldId: string) {
  if (!draft.value?.harnessId) return
  await window.agentkeeper.harness.deleteSecret(props.runtimeId, draft.value.harnessId, fieldId)
  storedSecretFields.value = storedSecretFields.value.filter(id => id !== fieldId)
}

let pending = Promise.resolve()
function save() {
  if (!draft.value) return
  const snapshot = JSON.parse(JSON.stringify(draft.value)) as NonNullable<typeof draft.value>
  const values = configHarnessId.value === snapshot.harnessId ? { ...configValues.value } : null
  const secrets = values ? { ...secretInputs.value } : {}
  pending = pending.then(async () => {
    const harnessBins = Object.fromEntries(Object.entries(snapshot.harnessBins ?? {})
      .map(([id, value]) => [id, value.trim()]).filter(([, value]) => value))
    const harnessId = snapshot.harnessId
    if (harnessId) {
      if (values) await window.agentkeeper.harness.setConfiguration(props.runtimeId, harnessId, values)
      for (const [fieldId, value] of Object.entries(secrets)) {
        if (!value.trim()) continue
        await window.agentkeeper.harness.setSecret(props.runtimeId, harnessId, fieldId, value.trim())
        if (draft.value?.harnessId === harnessId) {
          if (!storedSecretFields.value.includes(fieldId)) storedSecretFields.value.push(fieldId)
          if (secretInputs.value[fieldId] === value) secretInputs.value[fieldId] = ''
        }
      }
      await setActiveHarness.mutateAsync({ runtimeId: props.runtimeId, id: harnessId })
    }
    const lastUsedModels = { ...storedSettings.value?.lastUsedModels }
    if (harnessId) lastUsedModels[harnessId] = snapshot.defaultModel
    await saveSettings({ ...snapshot, harnessBins, lastUsedModels })
  }).catch((error: unknown) => {
    toast.error(t('settings.models.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
  })
}

</script>

<template>
  <div class="space-y-6" @change="save">
    <template v-if="draft">
      <section class="space-y-3" aria-labelledby="defaults-heading">
        <h2 id="defaults-heading" class="text-sm font-semibold" :data-setting-key="'settings.models.defaults'">{{ t('settings.models.defaults') }}</h2>
        <div class="divide-y rounded-lg border">
          <div class="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(12rem,1fr)_minmax(16rem,22rem)] sm:items-center">
            <div><p class="text-sm font-medium" :data-setting-key="'settings.models.harnessAndModel'">{{ t('settings.models.harnessAndModel') }}</p><p class="mt-0.5 text-xs text-muted-foreground">{{ t('settings.models.harnessAndModelHint') }}</p></div>
            <ExecutionTargetPicker :runtime-id="runtimeId" :model-value="draft.defaultModel" :harness-id="draft.harnessId" :allow-agencies="false" :harness-switchable="true" display="field" @update:model-value="draft.defaultModel = $event; save()" @update:harness-id="draft.harnessId = $event" />
          </div>
          <label class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span class="min-w-0 flex-1"><span class="block text-sm font-medium" :data-setting-key="'settings.models.defaultEffort'">{{ t('settings.models.defaultEffort') }}</span><span class="mt-0.5 block text-xs text-muted-foreground">{{ t('settings.models.defaultEffortHint') }}</span></span>
            <div class="w-full sm:w-52">
              <EffortPicker
                :runtime-id="runtimeId"
                :model-value="draft.defaultEffort"
                :model="draft.defaultModel"
                :harness-id="draft.harnessId"
                display="field"
                @update:model-value="changeDefaultEffort"
              />
            </div>
          </label>
        </div>
      </section>

      <section v-if="harnesses?.length" class="space-y-3" aria-labelledby="harnesses-heading">
        <h2 id="harnesses-heading" class="text-sm font-semibold" :data-setting-key="'settings.models.available'">{{ t('settings.models.available') }}</h2>
        <div class="divide-y rounded-lg border">
          <div v-for="harness in harnesses" :key="harness.id" class="space-y-3 px-4 py-3">
            <div class="flex items-center gap-3">
              <span class="size-2 shrink-0 rounded-full" :class="!harness.available || ['unauthenticated', 'expired'].includes(authFor(harness.id)?.status ?? '') ? 'bg-destructive' : authFor(harness.id)?.status === 'unknown' ? 'bg-warning' : 'bg-success'" aria-hidden="true" />
              <div class="min-w-0 flex-1"><p class="text-sm font-medium">{{ harness.name }}</p><p class="mt-0.5 text-xs text-muted-foreground">{{ harness.available ? (authFor(harness.id)?.detail ?? t('settings.models.statusAvailable')) : (harness.unavailableReason ?? t('settings.models.statusUnavailable')) }}</p></div>
              <Button v-if="harness.available && harness.authentication?.login" size="sm" variant="outline" :disabled="authenticatingId !== null || authFor(harness.id)?.status === 'authenticated'" @click="authenticate(harness.id)">{{ authenticatingId === harness.id ? t('settings.models.authenticating') : authFor(harness.id)?.status === 'authenticated' ? t('settings.models.authenticated') : (harness.authentication.login.label ?? t('settings.models.authenticate')) }}</Button>
            </div>
            <div class="grid gap-1.5 pl-5 sm:grid-cols-[minmax(10rem,1fr)_minmax(16rem,22rem)] sm:items-center">
              <label :for="`harness-binary-${harness.id}`" class="text-xs text-muted-foreground">{{ t('settings.models.binary') }} <span class="sr-only">{{ t('settings.models.binaryFor', { harness: harness.name }) }}</span></label>
              <input :id="`harness-binary-${harness.id}`" :value="binaryPathFor(harness.id)" type="text" autocomplete="off" :placeholder="t('settings.models.autoDetect', { harness: harness.name })" class="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" @change="setBinaryPath(harness.id, ($event.target as HTMLInputElement).value)">
            </div>
          </div>
        </div>
      </section>

      <section v-if="activeHarness?.configuration?.fields.length" class="space-y-3" aria-labelledby="configuration-heading">
        <div><h2 id="configuration-heading" class="text-sm font-semibold">{{ t('settings.models.configuration', { harness: activeHarness.name }) }}</h2><p class="mt-1 text-xs text-muted-foreground">{{ t('settings.models.configurationHint') }}</p></div>
        <div class="space-y-4 rounded-lg border p-4">
          <div v-for="field in activeHarness.configuration?.fields ?? []" :key="field.id" class="space-y-1.5">
            <label :for="`harness-${field.id}`" class="text-xs font-medium">{{ field.label }}</label>
            <p v-if="field.description" class="text-xs text-muted-foreground">{{ field.description }}</p>
            <select v-if="field.type === 'select'" :id="`harness-${field.id}`" v-model="configValues[field.id]" class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><option v-for="choice in field.choices" :key="choice.value" :value="choice.value">{{ choice.label }}</option></select>
            <label v-else-if="field.type === 'boolean'" class="flex items-center gap-2 text-sm"><input v-model="configValues[field.id]" type="checkbox"> {{ t('settings.models.enabled') }}</label>
            <input v-else-if="field.type === 'secret'" :id="`harness-${field.id}`" v-model="secretInputs[field.id]" type="password" autocomplete="off" :placeholder="storedSecretFields.includes(field.id) ? t('settings.models.storedReplace') : field.placeholder" class="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <input v-else :id="`harness-${field.id}`" v-model="configValues[field.id]" :type="field.type === 'url' ? 'url' : 'text'" :placeholder="field.placeholder" class="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <div v-if="field.type === 'secret' && storedSecretFields.includes(field.id)" class="flex items-center justify-between"><span class="text-xs text-muted-foreground">{{ t('settings.models.storedInKeychain') }}</span><button type="button" class="text-xs text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" @click="removeSecret(field.id)">{{ t('settings.models.remove') }}</button></div>
          </div>
        </div>
      </section>
    </template>
    <p v-else class="text-sm text-muted-foreground">{{ t('settings.models.loading') }}</p>
  </div>
</template>
