<script setup lang="ts">
import { t } from '@/i18n'
import { ref, watch, computed } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { Button } from '@/components/ui/button'
import {
  type Role,
  type PolicyRule,
  type RoleDraft,
  type RoleScope,
} from '@shared/ipc-contract'
import { useHarnessAuthGuard } from '@/composables/useHarnessAuthGuard'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { usePageScope, SCOPE_ALL } from '@/composables/usePageScope'
import { useRolesQuery } from '@/composables/useRolesQuery'
import ScopeBar from '@/components/ScopeBar.vue'
import ModelPicker from '@/components/ModelPicker.vue'
import PolicyRulesEditor from '@/components/policy/PolicyRulesEditor.vue'
import { Plus } from '@/components/icons/app-icons'

const { scope, options, label, color, setScope, pickAndAdd, isAll, isGlobal, isProject, currentProject } =
  usePageScope('roles', { includeGlobal: true })
const { projects } = useProjectsQuery()
const queryClient = useQueryClient()

// Scoped list input: project → its path (project + global); Global → null
// (global-only); All → '' disables the scoped query (the union query below
// serves All).
const rolesQueryPath = computed(() =>
  isAll.value ? '' : isProject.value ? currentProject.value?.path ?? null : null,
)

const {
  roles: scopedRoles,
  isLoading: scopedLoading,
  saveRole,
  removeRole,
} = useRolesQuery(rolesQueryPath)

// All scope = union of global + every project's roles, deduped by file path.
const { data: allRoles, isLoading: allLoading } = useQuery({
  queryKey: computed(() => ['roles', 'list', SCOPE_ALL, projects.value.map((p) => p.path).sort().join('|')]),
  enabled: isAll,
  queryFn: async () => {
    const paths = [null, ...projects.value.map((p) => p.path)]
    const lists = await Promise.all(paths.map((p) => window.agentkeeper.roles.list(p)))
    const byPath = new Map<string, Role>()
    for (const list of lists) for (const r of list) byPath.set(r.path, r)
    return Array.from(byPath.values()).sort((a, b) => a.name.localeCompare(b.name))
  },
})

const roles = computed<Role[]>(() => (isAll.value ? allRoles.value ?? [] : scopedRoles.value))
const loading = computed(() => (isAll.value ? allLoading.value : scopedLoading.value))

function invalidateAllScope(): void {
  void queryClient.invalidateQueries({ queryKey: ['roles', 'list', SCOPE_ALL] })
}

const selectedId = ref<string | null>(null)
const editing = ref(false)

// Editor form state
const form = ref<RoleDraft & { scope: RoleScope }>({
  id: '',
  name: '',
  description: '',
  harnessId: null,
  model: null,
  effort: 'medium',
  systemPrompt: '',
  scope: 'project',
})
const saving = ref(false)
const message = ref<string | null>(null)

const generatePrompt = ref('')
const generating = ref(false)
const generateError = ref<string | null>(null)

const { handleAuthError } = useHarnessAuthGuard()

function resetGenerate() {
  generatePrompt.value = ''
  generating.value = false
  generateError.value = null
}

async function generate() {
  if (!generatePrompt.value.trim()) return
  generating.value = true
  generateError.value = null
  try {
    const result = await window.agentkeeper.roles.generate(generatePrompt.value.trim())
    form.value.id = uniqueRoleId(result.id)
    form.value.name = result.name
    form.value.description = result.description
    form.value.systemPrompt = result.systemPrompt
  } catch (e) {
    if (!handleAuthError(e)) {
      generateError.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    generating.value = false
  }
}

const { effortLevelsFor } = useModelsQuery(() => form.value.harnessId ?? undefined)


function beginNew() {
  selectedId.value = null
  editing.value = true
  form.value = {
    id: '',
    name: '',
    description: '',
    harnessId: null,
    model: null,
    effort: 'medium',
    systemPrompt: '',
    policy: [],
    // Global/All scopes have no project to write to — new roles go global.
    scope: isGlobal.value || isAll.value ? 'global' : 'project',
  }
  resetGenerate()
}

function beginEdit(role: Role) {
  selectedId.value = role.id
  editing.value = true
  form.value = {
    id: role.id,
    name: role.name,
    description: role.description,
    harnessId: role.harnessId,
    model: role.model,
    effort: role.effort,
    systemPrompt: role.systemPrompt,
    policy: role.policy ?? [],
    scope: role.scope,
  }
  resetGenerate()
}

function cancelEdit() {
  editing.value = false
  selectedId.value = null
  resetGenerate()
}

function uniqueRoleId(base: string): string {
  const existing = new Set(roles.value.map((r) => r.id))
  if (!existing.has(base)) return base
  let n = 2
  while (existing.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

function validId(s: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(s)
}

async function save() {
  if (!form.value.name.trim()) {
    message.value = t('agencies.rolesView.nameRequired')
    return
  }
  if (!form.value.id.trim()) {
    message.value = t('agencies.rolesView.idRequired')
    return
  }
  if (!validId(form.value.id)) {
    message.value =
      t('agencies.rolesView.invalidId')
    return
  }

  saving.value = true
  message.value = null
  try {
    const draft: RoleDraft = {
      id: form.value.id.trim(),
      name: form.value.name.trim(),
      description: form.value.description.trim(),
      harnessId: form.value.harnessId,
      model: form.value.model || null,
      effort: form.value.effort || null,
      systemPrompt: form.value.systemPrompt.trim(),
      policy: JSON.parse(JSON.stringify(form.value.policy ?? [])) as PolicyRule[],
    }
    await saveRole({ scope: form.value.scope, path: rolesQueryPath.value, draft })
    invalidateAllScope()
    editing.value = false
    resetGenerate()
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

async function remove(role: Role) {
  // eslint-disable-next-line no-alert
  if (!confirm(t('agencies.rolesView.confirmRemove', { name: role.name, scope: t(`agencies.scope.${role.scope}`) }))) return
  try {
    await removeRole({ scope: role.scope, path: rolesQueryPath.value, id: role.id })
    invalidateAllScope()
    if (selectedId.value === role.id) cancelEdit()
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  }
}

watch(
  () => scope.value,
  () => {
    editing.value = false
    selectedId.value = null
  },
)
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
            {{ t('agencies.rolesView.newRole') }}
          </Button>
        </div>
        <div class="flex-1 overflow-y-auto">
        <div v-if="loading" class="p-4 text-sm text-muted-foreground">
          {{ t('common.state.loading') }}
        </div>
        <div
          v-else-if="roles.length === 0 && !editing"
          class="p-4 text-sm text-muted-foreground leading-relaxed"
        >
          <i18n-t keypath="agencies.rolesView.empty" scope="global">
            <template #projectPath><code class="font-mono text-foreground">.agentkeeper/roles/</code></template>
            <template #globalPath><code class="font-mono text-foreground">~/.agentkeeper/roles/</code></template>
          </i18n-t>
        </div>
        <ul v-else>
          <li
            v-for="r in roles"
            :key="`${r.scope}:${r.id}`"
            class="border-b border-border/50 px-4 py-3 cursor-pointer transition hover:bg-accent/50"
            :class="selectedId === r.id ? 'bg-accent' : ''"
            @click="beginEdit(r)"
          >
            <div class="text-sm font-medium truncate">{{ r.name }}</div>
            <div class="text-xs text-muted-foreground truncate">
              {{ r.description || t('agencies.rolesView.noDescription') }}
            </div>
            <div class="mt-1 flex items-center gap-2 text-[10px] tabular-nums">
              <span
                class="px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground font-mono"
              >
                {{ t(`agencies.scope.${r.scope}`) }}
              </span>
              <span class="text-muted-foreground font-mono">{{ r.id }}</span>
            </div>
          </li>
        </ul>
        </div>
      </aside>

      <main class="flex-1 min-w-0" :class="editing ? 'overflow-hidden' : 'overflow-y-auto'">
        <div v-if="!editing" class="h-full flex items-center justify-center text-muted-foreground text-sm p-8">
          {{ t('agencies.rolesView.selectHint') }}
        </div>
        <div v-else class="grid grid-cols-[2fr_3fr] h-full">
          <!-- Left column: metadata fields -->
          <div class="overflow-y-auto p-6 space-y-4">
            <div class="space-y-1.5">
              <label class="text-xs font-medium">{{ t('agencies.rolesView.idFilename') }}</label>
              <input
                v-model="form.id"
                type="text"
                :placeholder="t('agencies.rolesView.idPlaceholder')"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring font-mono"
              />
            </div>

            <div class="space-y-1.5">
              <label class="text-xs font-medium">{{ t('agencies.rolesView.name') }}</label>
              <input
                v-model="form.name"
                type="text"
                :placeholder="t('agencies.rolesView.namePlaceholder')"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring"
              />
            </div>

            <div class="space-y-1.5">
              <label class="text-xs font-medium">{{ t('agencies.rolesView.description') }}</label>
              <textarea
                v-model="form.description"
                rows="3"
                :placeholder="t('agencies.rolesView.descriptionPlaceholder')"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring resize-none"
              />
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div class="min-w-0 space-y-1.5">
                <label class="text-xs font-medium">{{ t('agencies.rolesView.defaultModel') }}</label>
                <div class="min-w-0 w-full">
                  <ModelPicker
                    :model-value="form.model ?? ''"
                    :harness-id="form.harnessId ?? undefined"
                    harness-switchable
                    @update:model-value="form.model = $event || null"
                    @update:harness-id="form.harnessId = $event"
                  />
                </div>
              </div>
              <div class="min-w-0 space-y-1.5">
                <label class="text-xs font-medium">{{ t('agencies.rolesView.effort') }}</label>
                <select
                  v-model="form.effort"
                  class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring"
                >
                  <option :value="null">{{ t('agencies.rolesView.sdkDefault') }}</option>
                  <option v-for="e in effortLevelsFor(form.model)" :key="e" :value="e">
                    {{ e }}
                  </option>
                </select>
              </div>
            </div>

            <div class="rounded-md border border-border/60 bg-muted/20 p-3 space-y-2">
              <label class="text-xs font-medium text-muted-foreground">{{ t('agencies.rolesView.generateWithAi') }}</label>
              <textarea
                v-model="generatePrompt"
                rows="2"
                :placeholder="t('agencies.rolesView.generatePlaceholder')"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring font-sans resize-none"
              />
              <div class="flex items-center gap-3">
                <Button size="sm" variant="secondary" :disabled="generating || !generatePrompt.trim()" @click="generate">
                  {{ generating ? t('agencies.rolesView.generating') : t('agencies.rolesView.generate') }}
                </Button>
                <span v-if="generateError" class="text-xs text-destructive">{{ generateError }}</span>
              </div>
            </div>

            <div class="space-y-1.5">
              <label class="text-xs font-medium">{{ t('agencies.rolesView.policy') }}</label>
              <p class="text-[11px] text-muted-foreground">{{ t('agencies.rolesView.policyHint') }}</p>
              <PolicyRulesEditor
                :key="selectedId ?? 'new'"
                embedded
                :rules="form.policy ?? []"
                @change="rules => (form.policy = rules)"
              />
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
                    const r = roles.find((x) => x.id === selectedId)
                    if (r) remove(r)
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

          <!-- Right column: system prompt -->
          <div class="flex flex-col p-6 border-l border-border min-h-0">
            <label class="text-xs font-medium mb-1.5">{{ t('agencies.rolesView.systemPrompt') }}</label>
            <textarea
              v-model="form.systemPrompt"
              :placeholder="t('agencies.rolesView.systemPromptPlaceholder')"
              class="flex-1 h-full w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-relaxed focus:outline-none focus:border-ring font-sans resize-none"
            />
            <p class="text-[11px] text-muted-foreground mt-1.5">
              {{ t('agencies.rolesView.systemPromptHint') }}
            </p>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>
