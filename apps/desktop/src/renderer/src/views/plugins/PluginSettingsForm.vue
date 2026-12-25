<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { pluginSettingKind, type PluginManifest } from '@agentkeeper/sdk'
import type { PluginSetupStatus } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
import { Button } from '@/components/ui/button'

const props = defineProps<{ runtimeId: RuntimeId; pluginId: string; manifest: PluginManifest; machine: string; setup?: PluginSetupStatus }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const schema = computed(() => props.manifest.settings_schema)
const values = ref<Record<string, unknown>>({})
const edited = ref<Record<string, unknown>>({})
/** Typed values only: what is stored never comes back. Null marks one for removal. */
const secretInputs = ref<Record<string, string | null>>({})
const saving = ref(false)
const error = ref<string | null>(null)

onMounted(async () => {
  try {
    const config = await window.agentkeeper.plugins.getConfig(props.runtimeId, props.pluginId)
    if (config && typeof config === 'object') {
      values.value = config as Record<string, unknown>
    }
  } catch {
    // no stored config yet
  }
})

async function save() {
  if (!schema.value) return
  saving.value = true
  error.value = null
  try {
    if (Object.keys(edited.value).length) {
      await window.agentkeeper.plugins.setConfig(props.runtimeId, props.pluginId, { ...edited.value })
      edited.value = {}
    }
    for (const [key, value] of Object.entries(secretInputs.value)) {
      if (value !== '') await window.agentkeeper.plugins.setSecret(props.runtimeId, props.pluginId, key, value)
      delete secretInputs.value[key]
    }
    emit('saved')
    emit('close')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

function secretState(key: string): string {
  if (secretInputs.value[key] === null) return t('plugins.settings.secretRemoving')
  const set = props.setup?.secrets[key]
  return set === undefined ? '' : t(set ? 'plugins.settings.secretSet' : 'plugins.settings.secretNotSet')
}

function fieldValue(key: string): unknown {
  return values.value[key] ?? schema.value?.properties[key]?.default ?? ''
}

function setField(key: string, val: unknown) {
  values.value = { ...values.value, [key]: val }
  edited.value = { ...edited.value, [key]: val }
}
</script>

<template>
  <div class="flex flex-col h-full">
    <div class="px-4 py-3 border-b border-border">
      <h2 class="text-sm font-semibold">{{ t('plugins.settings.title', { plugin: manifest.name }) }}</h2>
      <p class="text-xs text-muted-foreground">{{ machine }}</p>
    </div>

    <div v-if="!schema" class="flex-1 flex items-center justify-center text-sm text-muted-foreground p-6">
      {{ t('plugins.settings.none') }}
    </div>

    <div v-else class="flex-1 overflow-y-auto p-4 space-y-4">
      <div
        v-for="[key, prop] in Object.entries(schema.properties)"
        :key="key"
        class="space-y-1"
      >
        <label :for="`plugin-setting-${key}`" class="text-xs font-medium text-foreground">
          {{ prop.title ?? key }}
          <span v-if="schema.required?.includes(key)" class="text-destructive ml-0.5">*</span>
        </label>
        <p v-if="prop.description" class="text-xs text-muted-foreground">{{ prop.description }}</p>

        <p v-if="prop.kind === 'machine'" class="text-xs text-muted-foreground">{{ t('plugins.settings.machineOnly', { machine }) }}</p>

        <!-- secret: write-only -->
        <template v-if="pluginSettingKind(prop) === 'secret'">
          <div class="flex items-center gap-2">
            <input
              :id="`plugin-setting-${key}`"
              type="password"
              autocomplete="off"
              :value="secretInputs[key] ?? ''"
              :placeholder="setup?.secrets[key] ? t('plugins.settings.secretReplace') : prop.placeholder"
              class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
              @input="secretInputs[key] = ($event.target as HTMLInputElement).value"
            />
            <Button v-if="setup?.secrets[key] && secretInputs[key] !== null" variant="outline" size="sm" @click="secretInputs[key] = null">{{ t('plugins.settings.secretRemove') }}</Button>
          </div>
          <p class="text-xs text-muted-foreground">
            <span :data-testid="`plugin-secret-${key}`" class="font-medium text-foreground">{{ secretState(key) }}</span>
            {{ t('plugins.settings.secretStored', { machine }) }}
          </p>
        </template>

        <!-- boolean: toggle -->
        <template v-else-if="prop.type === 'boolean'">
          <label class="flex items-center gap-2 cursor-pointer">
            <input
              :id="`plugin-setting-${key}`"
              type="checkbox"
              :checked="Boolean(fieldValue(key))"
              class="rounded border-input"
              @change="setField(key, ($event.target as HTMLInputElement).checked)"
            />
            <span class="text-sm text-muted-foreground">{{ t('plugins.settings.enabled') }}</span>
          </label>
        </template>

        <!-- string with enum: select -->
        <template v-else-if="prop.type === 'string' && prop.enum">
          <select
            :id="`plugin-setting-${key}`"
            :value="String(fieldValue(key))"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
            @change="setField(key, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="opt in prop.enum" :key="String(opt)" :value="String(opt)">
              {{ String(opt) }}
            </option>
          </select>
        </template>

        <!-- number -->
        <template v-else-if="prop.type === 'number'">
          <input
            :id="`plugin-setting-${key}`"
            type="number"
            :value="fieldValue(key)"
            :min="prop.minimum"
            :max="prop.maximum"
            :placeholder="prop.placeholder"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
            @input="setField(key, Number(($event.target as HTMLInputElement).value))"
          />
        </template>

        <!-- string (plain text) -->
        <template v-else>
          <input
            :id="`plugin-setting-${key}`"
            type="text"
            :value="String(fieldValue(key))"
            :placeholder="prop.placeholder"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
            @input="setField(key, ($event.target as HTMLInputElement).value)"
          />
        </template>
      </div>

      <div v-if="error" class="text-xs text-destructive bg-destructive/10 rounded px-3 py-2">
        {{ error }}
      </div>
    </div>

    <div v-if="schema" class="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-border">
      <Button variant="ghost" size="sm" @click="emit('close')">{{ t('common.action.cancel') }}</Button>
      <Button size="sm" :disabled="saving" @click="save">
        {{ saving ? t('common.action.saving') : t('common.action.save') }}
      </Button>
    </div>
    <div v-else class="shrink-0 flex justify-end px-4 py-3 border-t border-border">
      <Button variant="ghost" size="sm" @click="emit('close')">{{ t('common.action.close') }}</Button>
    </div>
  </div>
</template>
