<script setup lang="ts">
import { t, formatters } from '@/i18n'
import { computed, onMounted, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import type { SlashCommand } from '@shared/ipc-contract'
import { useHarnessAuthGuard } from '@/composables/useHarnessAuthGuard'
import { useRuntimeUnion } from '@/composables/useRuntimeUnion'
import MachineLabel from '@/components/MachineLabel.vue'
import { queryKeys } from '@/lib/queryKeys'
import { runtimeOf, scopeRef, type ProjectScope } from '@shared/runtime-identity'
import { usePageScope } from '@/composables/usePageScope'
import { useCommandsDataStore } from '@/stores/commandsData'
import ScopeBar from '@/components/ScopeBar.vue'
import { Plus } from '@/components/icons/app-icons'

const { scope, options, label, color, setScope, pickAndAdd, isAll, isProject, writeScope: writeTarget } =
  usePageScope('commands', { includeGlobal: true })
const commandsDataStore = useCommandsDataStore()
/** Where an existing item is, whichever project and machine the page shows. */
const scopeOf = (item: SlashCommand): ProjectScope => item.projectPath ?? scopeRef(runtimeOf(item.path), null)
const { handleAuthError } = useHarnessAuthGuard()

const { items: allCommands, isLoading: allLoading, invalidate: invalidateAllScope } = useRuntimeUnion<SlashCommand>({
  enabled: isAll,
  includeGlobal: true,
  key: queryKeys.commands.union,
  load: (target) => window.agentkeeper.commands.list(target),
  id: (item) => item.path,
})

const commands = computed<SlashCommand[]>(() =>
  isAll.value ? allCommands.value : commandsDataStore.commands,
)
const selectedCommand = computed(() =>
  selectedId.value ? commands.value.find((c) => c.path === selectedId.value) ?? null : null,
)
const loading = computed(() => (isAll.value ? allLoading.value : commandsDataStore.loading))
const selectedId = ref<string | null>(null)
const editing = ref(false)
const message = ref<string | null>(null)
const saving = ref(false)

const form = ref<{ id: string; scope: 'project' | 'global'; body: string }>({
  id: '',
  scope: 'project',
  body: '',
})
const isNew = ref(false)

const generatePrompt = ref('')
const generating = ref(false)

function toSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

async function generateCommand() {
  const p = generatePrompt.value.trim()
  if (!p) {
    message.value = t('commands.commandsView.descriptionRequired')
    return
  }
  generating.value = true
  message.value = null
  try {
    const body = await window.agentkeeper.commands.generate(runtimeOf(writeTarget.value), p)
    form.value.body = body
    // Auto-suggest ID from H1 only if user hasn't typed one yet
    if (!form.value.id) {
      const h1Match = body.match(/^#\s+(.+)$/m)
      if (h1Match) form.value.id = toSlug(h1Match[1]!)
    }
  } catch (e) {
    if (!handleAuthError(e)) {
      message.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    generating.value = false
  }
}

async function refresh() {
  message.value = null
  try {
    if (isAll.value) {
      await invalidateAllScope()
    } else {
      commandsDataStore.invalidate()
      await commandsDataStore.load(writeTarget.value)
    }
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  }
}

function beginNew() {
  selectedId.value = null
  isNew.value = true
  editing.value = true
  // Global/All scopes have no project to write to — new commands go global.
  form.value = { id: '', scope: isProject.value ? 'project' : 'global', body: '' }
  generatePrompt.value = ''
  message.value = null
}

function beginEdit(cmd: SlashCommand) {
  if (cmd.scope === 'plugin') {
    selectedId.value = cmd.path
    editing.value = false
    return
  }
  selectedId.value = cmd.path
  isNew.value = false
  editing.value = true
  form.value = { id: cmd.id, scope: cmd.scope as 'project' | 'global', body: cmd.body }
}

function cancelEdit() {
  editing.value = false
  selectedId.value = null
}

function validId(s: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(s)
}

async function save() {
  const id = form.value.id.trim()
  if (!id) {
    message.value = t('commands.commandsView.idRequired')
    return
  }
  if (!validId(id)) {
    message.value = t('commands.commandsView.invalidId')
    return
  }
  saving.value = true
  message.value = null
  try {
    await window.agentkeeper.commands.save(
      form.value.scope,
      !isNew.value && selectedCommand.value ? scopeOf(selectedCommand.value) : writeTarget.value,
      id,
      form.value.body,
      isNew.value ? undefined : selectedCommand.value ?? undefined,
    )
    await refresh()
    editing.value = false
    selectedId.value = null
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

async function remove(cmd: SlashCommand) {
  // eslint-disable-next-line no-alert
  if (!confirm(t('commands.commandsView.confirmRemove', { id: cmd.id, scope: t(`agencies.scope.${cmd.scope}`) }))) return
  try {
    await window.agentkeeper.commands.remove(scopeOf(cmd), { ...cmd })
    await refresh()
    if (selectedId.value === cmd.path) cancelEdit()
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  }
}

async function adopt(cmd: SlashCommand) {
  try {
    await window.agentkeeper.commands.adopt(scopeOf(cmd), { ...cmd })
    await refresh(); selectedId.value = null; editing.value = false
  } catch (e) { message.value = e instanceof Error ? e.message : String(e) }
}

watch(
  () => scope.value,
  async () => {
    editing.value = false
    selectedId.value = null
    await refresh()
  },
)

onMounted(async () => {
  editing.value = false
  selectedId.value = null
  await refresh()
})
</script>

<template>
  <div class="h-full flex flex-col overflow-hidden">
    <div class="flex min-h-0 flex-1">
      <aside
        class="w-64 border-r border-border shrink-0 flex flex-col bg-card/30"
      >
        <div class="p-3 border-b border-border shrink-0">
          <ScopeBar
            :scope="scope"
            :options="options"
            :label="label"
            :color="color"
            @select="setScope"
            @pick-and-add="pickAndAdd"
          />
        </div>
        <div class="p-2 border-b border-border shrink-0">
          <Button class="w-full gap-1.5" @click="beginNew">
            <Plus class="size-3.5" />
            {{ t('commands.commandsView.newCommand') }}
          </Button>
        </div>
        <div class="flex-1 overflow-y-auto">
        <div v-if="loading" class="p-4 text-sm text-muted-foreground">{{ t('common.state.loading') }}</div>
        <div
          v-else-if="commands.length === 0 && !editing"
          class="p-4 text-sm text-muted-foreground leading-relaxed"
        >
          <i18n-t keypath="commands.commandsView.empty" scope="global">
            <template #projectPath><code class="font-mono text-foreground">.agents/commands/</code></template>
            <template #globalPath><code class="font-mono text-foreground">~/.agents/commands/</code></template>
          </i18n-t>
        </div>
        <ul v-else>
          <li
            v-for="cmd in commands"
            :key="cmd.path"
            class="border-b border-border/50 px-4 py-3 cursor-pointer transition hover:bg-accent/50"
            :class="selectedId === cmd.path ? 'bg-accent' : ''"
            @click="beginEdit(cmd)"
          >
            <div class="text-sm font-medium truncate font-mono">/{{ cmd.id }}</div>
            <div class="text-xs text-muted-foreground truncate">
              {{ cmd.name !== cmd.id ? cmd.name : '(no title)' }}
            </div>
            <div class="mt-1 flex items-center gap-1 text-[10px] tabular-nums">
              <span
                class="px-1.5 py-0.5 rounded font-mono"
                :class="cmd.scope === 'plugin'
                  ? 'bg-primary/10 text-primary'
                  : 'bg-muted/60 text-muted-foreground'"
              >
                {{ cmd.scope === 'plugin' ? (cmd.pluginName ?? t('commands.commandsView.plugin')) : t(`agencies.scope.${cmd.scope}`) }}
              </span>
              <span v-if="cmd.scope === 'plugin'" class="text-muted-foreground">{{ t('commands.commandsView.readOnly') }}</span>
              <span v-else-if="cmd.shared" class="text-primary">{{ t('commands.commandsView.shared') }}</span>
              <span v-if="cmd.conflict" class="text-destructive">{{ t('commands.commandsView.conflict') }}</span>
              <MachineLabel :of="cmd.path" />
            </div>
          </li>
        </ul>
        </div>
      </aside>

      <main class="flex-1 overflow-y-auto min-w-0">
        <!-- Plugin command — read-only view -->
        <div
          v-if="!editing && selectedCommand?.scope === 'plugin'"
          class="p-6 space-y-3"
        >
          <div class="flex items-center gap-2">
            <span class="font-mono text-lg font-semibold">/{{ selectedCommand.id }}</span>
            <span class="text-xs px-1.5 py-0.5 rounded bg-primary/10 text-primary">
              {{ selectedCommand.pluginName ?? t('commands.commandsView.plugin') }}
            </span>
          </div>
          <p class="text-xs text-muted-foreground">
            <i18n-t keypath="commands.commandsView.pluginHint" scope="global">
              <template #command><code class="font-mono">/{{ selectedCommand.id }}</code></template>
            </i18n-t>
          </p>
          <pre class="rounded-md border border-border bg-muted/20 p-4 text-xs font-mono whitespace-pre-wrap leading-relaxed">{{ selectedCommand.body }}</pre>
        </div>
        <div
          v-else-if="!editing"
          class="h-full flex items-center justify-center text-muted-foreground text-sm p-8"
        >
          {{ t('commands.commandsView.selectHint') }}
        </div>
        <div v-else class="p-6 space-y-4">
          <div class="space-y-1.5">
            <label class="text-xs font-medium">{{ t('commands.commandsView.idSlashCommandName') }}</label>
            <input
              v-model="form.id"
              type="text"
              :placeholder="t('commands.commandsView.idPlaceholder')"
              :disabled="!isNew"
              class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring font-mono disabled:opacity-50"
            />
          </div>

          <div v-if="selectedCommand && !selectedCommand.shared" class="rounded-md border border-border p-3 text-xs">
            <div>{{ t('commands.commandsView.registrations', { harnesses: formatters.list(selectedCommand.harnessIds) || t('commands.commandsView.agentkeeperOnly') }) }}</div>
            <Button class="mt-2" size="sm" variant="outline" :disabled="selectedCommand.conflict" @click="adopt(selectedCommand)">{{ t('commands.commandsView.makeShared') }}</Button>
            <p v-if="selectedCommand.conflict" class="mt-1 text-destructive">{{ t('commands.commandsView.conflictHint') }}</p>
          </div>

          <div v-if="isNew" class="space-y-1.5 border border-border rounded-md p-3 bg-muted/20">
            <label class="text-xs font-medium">{{ t('commands.commandsView.generateWithAi') }}</label>
            <div class="flex gap-2">
              <textarea
                v-model="generatePrompt"
                rows="2"
                :placeholder="t('commands.commandsView.generatePlaceholder')"
                :disabled="generating || saving"
                class="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring resize-none"
              />
              <Button
                size="sm"
                :disabled="generating || saving"
                class="self-end"
                @click="generateCommand"
              >
                {{ generating ? t('commands.commandsView.generating') : t('commands.commandsView.generate') }}
              </Button>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="text-xs font-medium">{{ t('commands.commandsView.bodyMarkdown') }}</label>
            <textarea
              v-model="form.body"
              rows="16"
              :placeholder="t('commands.commandsView.bodyPlaceholder')"
              class="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-relaxed focus:outline-none focus:border-ring font-mono resize-none"
            />
            <p class="text-[11px] text-muted-foreground">
              <i18n-t keypath="commands.commandsView.bodyHint" scope="global">
                <template #arguments><code class="font-mono">$ARGUMENTS</code></template>
              </i18n-t>
            </p>
          </div>

          <div
            v-if="message"
            class="text-xs rounded-md bg-muted/40 px-3 py-2"
            :class="saving ? 'text-muted-foreground' : 'text-destructive'"
          >
            {{ message }}
          </div>

          <div class="flex items-center justify-between pt-2">
            <Button
              v-if="selectedId"
              variant="ghost"
              size="sm"
              class="text-destructive"
              @click="
                () => {
                  const cmd = commands.find((x) => x.path === selectedId)
                  if (cmd) remove(cmd)
                }
              "
            >
              {{ t('common.action.delete') }}
            </Button>
            <div v-else />
            <div class="flex gap-2">
              <Button variant="ghost" size="sm" @click="cancelEdit">{{ t('common.action.cancel') }}</Button>
              <Button size="sm" :disabled="saving" @click="save">
                {{ saving ? t('common.action.saving') : t('common.action.save') }}
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>
