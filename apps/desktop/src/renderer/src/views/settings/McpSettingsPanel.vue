<script setup lang="ts">
import { computed, ref } from 'vue'
import McpFieldRows from '@/components/settings/McpFieldRows.vue'
import { Switch } from '@/components/ui/switch'
import { useSettingsLeavePrompt } from '@/composables/useSettingsLeavePrompt'
import { useRuntimeSettings } from '@/composables/useSettingsQuery'
import { t } from '@/i18n'
import { ipcErrorMessage } from '@/lib/ipcError'
import { fromMcpForm, mcpFormError, toMcpForm } from '@/lib/mcpServerForm'
import type { McpServerEntry, McpServerType } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'

const props = defineProps<{ runtimeId: RuntimeId }>()
const { settings, saveSettings } = useRuntimeSettings(() => props.runtimeId)

const mcpServers = computed<McpServerEntry[]>(() => settings.value?.mcpServers ?? [])

const showForm = ref(false)
const editingId = ref<string | null>(null)
const form = ref(toMcpForm())
const error = ref<string | null>(null)
const saving = ref(false)

function openForm(entry?: McpServerEntry) {
  editingId.value = entry?.id ?? null
  form.value = toMcpForm(entry)
  error.value = null
  showForm.value = true
}

function closeForm() {
  showForm.value = false
  error.value = null
}

async function store(servers: McpServerEntry[]): Promise<boolean> {
  error.value = null
  saving.value = true
  try {
    await saveSettings({ mcpServers: servers })
    return true
  } catch (cause) {
    error.value = t('settings.mcp.saveFailed', { detail: ipcErrorMessage(cause) })
    return false
  } finally {
    saving.value = false
  }
}

async function saveForm() {
  if (saving.value) return
  const problem = mcpFormError(form.value)
  if (problem) { error.value = t(`settings.mcp.${problem}`); return }
  const id = editingId.value
  const entry = fromMcpForm(id ?? crypto.randomUUID(), form.value)
  if (await store(id ? mcpServers.value.map((e) => e.id === id ? entry : e) : [...mcpServers.value, entry])) closeForm()
}

useSettingsLeavePrompt(computed(() => showForm.value), async () => {
  await saveForm()
  if (error.value) throw new Error(error.value)
})

const setEnabled = (id: string, enabledByDefault: boolean) =>
  store(mcpServers.value.map((e) => e.id === id ? { ...e, enabledByDefault } : e))
const removeServer = (id: string) => store(mcpServers.value.filter((e) => e.id !== id))

const TYPE_OPTIONS: McpServerType[] = ['stdio', 'http', 'sse']
</script>

<template>
  <div class="space-y-4">
    <div>
      <h2 class="text-sm font-semibold mb-1">{{ t('settings.sections.mcp') }}</h2>
      <p class="text-xs text-muted-foreground">
        {{ t('settings.mcp.description') }}
      </p>
    </div>

    <!-- Server list -->
    <div v-if="mcpServers.length > 0" class="space-y-2">
      <div
        v-for="server in mcpServers"
        :key="server.id"
        data-testid="mcp-server"
        class="flex items-center gap-3 rounded-md border border-border bg-muted/20 px-3 py-2.5"
      >
        <div class="flex-1 min-w-0 space-y-0.5">
          <div class="flex items-center gap-2">
            <span class="text-sm font-medium">{{ server.name }}</span>
            <span class="text-xs text-muted-foreground uppercase tracking-wide">{{ server.type }}</span>
          </div>
          <p class="text-xs text-muted-foreground font-mono truncate">
            <template v-if="server.type === 'stdio'">
              {{ server.command }}{{ server.args?.length ? ' ' + server.args.join(' ') : '' }}
            </template>
            <template v-else>{{ server.url }}</template>
          </p>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button
            class="text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded"
            :disabled="saving"
            @click="openForm(server)"
          >{{ t('settings.mcp.edit') }}</button>
          <button
            class="text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1 rounded"
            :disabled="saving"
            @click="removeServer(server.id)"
          >{{ t('settings.mcp.remove') }}</button>
          <Switch
            :model-value="server.enabledByDefault"
            :disabled="saving"
            :aria-label="`${t('settings.mcp.enabled')}: ${server.name}`"
            @update:model-value="setEnabled(server.id, $event)"
          />
        </div>
      </div>
    </div>

    <p v-else-if="!showForm" class="text-xs text-muted-foreground italic">
      {{ t('settings.mcp.empty') }}
    </p>

    <!-- Add / edit form -->
    <form v-if="showForm" data-testid="mcp-form" class="rounded-md border border-border bg-muted/10 p-4 space-y-4" @submit.prevent="saveForm">
      <h3 class="text-sm font-semibold">{{ editingId ? t('settings.mcp.editServer') : t('settings.mcp.addServer') }}</h3>

      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1">
          <label for="mcp-name" class="text-xs text-muted-foreground">{{ t('settings.mcp.name') }}</label>
          <input
            id="mcp-name"
            v-model="form.name"
            type="text"
            :placeholder="t('settings.mcp.example', { example: 'caveman-shrink' })"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
          />
        </div>
        <div class="space-y-1">
          <label for="mcp-type" class="text-xs text-muted-foreground">{{ t('settings.mcp.typeLabel') }}</label>
          <select
            id="mcp-type"
            v-model="form.type"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
          >
            <option v-for="type in TYPE_OPTIONS" :key="type" :value="type">{{ t(`settings.mcp.type.${type}`) }}</option>
          </select>
        </div>
      </div>

      <!-- stdio fields -->
      <template v-if="form.type === 'stdio'">
        <div class="space-y-1">
          <label for="mcp-command" class="text-xs text-muted-foreground">{{ t('settings.mcp.command') }}</label>
          <input
            id="mcp-command"
            v-model="form.command"
            type="text"
            :placeholder="t('settings.mcp.example', { example: 'npx' })"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-ring"
          />
        </div>
        <McpFieldRows v-model="form.args" :label="t('settings.mcp.arguments')" :add-label="t('settings.mcp.addArgument')" :blank="() => ''" />
        <McpFieldRows v-model="form.env" :label="t('settings.mcp.environment')" :add-label="t('settings.mcp.addEnvironment')" :blank="() => ({ key: '', value: '' })" />
        <McpFieldRows v-model="form.envPassthrough" :label="t('settings.mcp.passthrough')" :hint="t('settings.mcp.passthroughHint')" :add-label="t('settings.mcp.addVariable')" :blank="() => ''" />
        <div class="space-y-1">
          <label for="mcp-cwd" class="text-xs text-muted-foreground">{{ t('settings.mcp.workingDirectory') }}</label>
          <input
            id="mcp-cwd"
            v-model="form.cwd"
            type="text"
            spellcheck="false"
            :placeholder="t('settings.mcp.example', { example: '~/code' })"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-ring"
          />
        </div>
      </template>

      <!-- http / sse fields -->
      <template v-else>
        <div class="space-y-1">
          <label for="mcp-url" class="text-xs text-muted-foreground">{{ t('settings.mcp.url') }}</label>
          <input
            id="mcp-url"
            v-model="form.url"
            type="text"
            :placeholder="t('settings.mcp.example', { example: 'http://localhost:3100/mcp' })"
            class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-ring"
          />
          <p v-if="form.type === 'sse'" class="text-xs text-muted-foreground">{{ t('settings.mcp.sseHint') }}</p>
        </div>
        <McpFieldRows v-model="form.headers" :label="t('settings.mcp.headers')" :add-label="t('settings.mcp.addHeader')" :blank="() => ({ key: '', value: '' })" />
      </template>

      <label class="flex items-center gap-2 cursor-pointer select-none">
        <input
          v-model="form.enabledByDefault"
          type="checkbox"
          class="size-4 rounded border-input"
        />
        <span class="text-sm">{{ t('settings.mcp.enableByDefault') }}</span>
      </label>

      <p v-if="error" role="alert" class="text-xs text-destructive">{{ error }}</p>

      <div class="flex gap-2">
        <button
          type="submit"
          :disabled="saving"
          class="px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm hover:bg-primary/90 transition-colors disabled:opacity-50"
        >
          {{ editingId ? t('settings.mcp.saveChanges') : t('settings.mcp.addServer') }}
        </button>
        <button
          type="button"
          class="px-3 py-1.5 rounded-md border border-border text-sm hover:bg-muted transition-colors"
          @click="closeForm"
        >
          {{ t('settings.mcp.cancel') }}
        </button>
      </div>
    </form>

    <p v-if="error && !showForm" role="alert" class="text-xs text-destructive">{{ error }}</p>

    <button
      v-if="!showForm"
      :disabled="!settings"
      class="px-3 py-1.5 rounded-md border border-border text-sm hover:bg-muted transition-colors"
      @click="openForm()"
    >
      {{ t('settings.mcp.addMcpServer') }}
    </button>
  </div>
</template>
