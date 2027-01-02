<script setup lang="ts">
import SkillPackageReview from '@/components/SkillPackageReview.vue'
import { type SkillPackagePreview, packageProviders, type PackageProvider } from '@shared/skill-packages'
import { t, formatters } from '@/i18n'
import { computed, onMounted, ref, toRaw, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { Skill, SkillPreview } from '@shared/ipc-contract'
import { useRuntimeUnion } from '@/composables/useRuntimeUnion'
import MachineLabel from '@/components/MachineLabel.vue'
import { queryKeys } from '@/lib/queryKeys'
import { displayPath, runtimeOf, scopeRef, type ProjectScope } from '@shared/runtime-identity'
import { usePageScope } from '@/composables/usePageScope'
import { useSkillsDataStore } from '@/stores/skillsData'
import { useHarnessAuthGuard } from '@/composables/useHarnessAuthGuard'
import ScopeBar from '@/components/ScopeBar.vue'
import { Check, ChevronLeft, ChevronRight, Copy, Download, Eye, Globe, Sparkles, Trash2, X } from '@/components/icons/app-icons'

const { scope, options, label, color, setScope, pickAndAdd, isAll, isProject, writeScope: writeTarget } =
  usePageScope('skills', { includeGlobal: true })
const skillsDataStore = useSkillsDataStore()
/** Where an existing item is, whichever project and machine the page shows. */
const scopeOf = (item: Skill): ProjectScope => item.projectPath ?? scopeRef(runtimeOf(item.path), null)
const { handleAuthError } = useHarnessAuthGuard()

const { items: allSkills, isLoading: allLoading, invalidate: invalidateAllScope } = useRuntimeUnion<Skill>({
  enabled: isAll,
  includeGlobal: true,
  key: queryKeys.skills.union,
  load: (target) => window.agentkeeper.skills.list(target),
  id: (item) => item.path,
})

const skills = computed<Skill[]>(() => (isAll.value ? allSkills.value : skillsDataStore.skills))
const loading = computed(() => (isAll.value ? allLoading.value : skillsDataStore.loading))
const message = ref<string | null>(null)

// Skills rail → detail in the main content area.
const view = ref<'skill' | 'install' | 'create'>('skill')
const selectedId = ref<string | null>(null)
const skillKey = (skill: Skill) => `${skill.scope}:${skill.path}`
const selectedSkill = computed(() =>
  selectedId.value ? skills.value.find((s) => skillKey(s) === selectedId.value) ?? null : null,
)

const selectedNamespace = ref<string | null>(null)

const namespaces = computed(() => {
  const counts = new Map<string, number>()
  for (const s of skills.value) counts.set(s.namespace, (counts.get(s.namespace) ?? 0) + 1)
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    // 'local' holds hand-made skills with no install source; keep it after the named sources.
    .sort((a, b) => Number(a.name === 'local') - Number(b.name === 'local') || a.name.localeCompare(b.name))
})

const namespaceSkills = computed(() =>
  selectedNamespace.value ? skills.value.filter((s) => s.namespace === selectedNamespace.value) : [],
)

// A remove or scope switch can empty the open namespace; fall back to the list.
watch(namespaceSkills, (list) => {
  if (selectedNamespace.value && list.length === 0 && !loading.value) closeNamespace()
})

function selectSkill(skill: Skill) {
  selectedId.value = skillKey(skill)
  view.value = 'skill'
}

function openNamespace(name: string) {
  selectedNamespace.value = name
}

function closeNamespace() {
  selectedNamespace.value = null
  exitSelectMode()
}

// ── Bulk selection ───────────────────────────────────────────────────────────

const selecting = ref(false)
const checkedKeys = ref(new Set<string>())
const checkedSkills = computed(() => namespaceSkills.value.filter((s) => checkedKeys.value.has(skillKey(s))))
const allChecked = computed<boolean | 'indeterminate'>(() => {
  const n = checkedSkills.value.length
  if (n === 0) return false
  return n === namespaceSkills.value.length ? true : 'indeterminate'
})

// Drop keys for skills that vanished (removed elsewhere, scope switch, refresh).
watch(namespaceSkills, (list) => {
  const live = new Set(list.map(skillKey))
  if ([...checkedKeys.value].some((k) => !live.has(k))) {
    checkedKeys.value = new Set([...checkedKeys.value].filter((k) => live.has(k)))
  }
})

function enterSelectMode(skill?: Skill) {
  selecting.value = true
  if (skill) checkedKeys.value = new Set([...checkedKeys.value, skillKey(skill)])
}

function exitSelectMode() {
  selecting.value = false
  checkedKeys.value = new Set()
}

function toggleChecked(skill: Skill) {
  const next = new Set(checkedKeys.value)
  const key = skillKey(skill)
  next.has(key) ? next.delete(key) : next.add(key)
  checkedKeys.value = next
}

function toggleAllChecked() {
  checkedKeys.value = allChecked.value === true ? new Set() : new Set(namespaceSkills.value.map(skillKey))
}

function onSkillClick(event: MouseEvent, skill: Skill) {
  if (selecting.value) {
    toggleChecked(skill)
  } else if (event.metaKey || event.ctrlKey) {
    enterSelectMode(skill)
  } else {
    selectSkill(skill)
  }
}

// Right-clicking a checked skill acts on the whole selection, like a file manager.
function contextTargets(skill: Skill): Skill[] {
  return checkedKeys.value.has(skillKey(skill)) && checkedSkills.value.length > 1 ? checkedSkills.value : [skill]
}

async function copyPath(skill: Skill) {
  await navigator.clipboard.writeText(displayPath(skill.path))
}

function beginInstall() {
  view.value = 'install'
}

function beginCreate() {
  view.value = 'create'
}

// ── Install tab ──────────────────────────────────────────────────────────────

type Step = 'source' | 'select'
const step = ref<Step>('source')
const installSource = ref('')
const providers = ref<PackageProvider[]>([])
const hooks = ref(false)
const supportsHooks = computed(() => !!packagePlan.value?.providers.some(p => p.hook && providers.value.includes(p.id)))
const packageDone = ref(false)
const packagePlan = ref<SkillPackagePreview>()
let reviewGeneration = 0
watch([installSource, scope, writeTarget], () => {
  reviewGeneration++
  packagePlan.value = undefined
  providers.value = []
  hooks.value = false
  packageDone.value = false
})
watch(supportsHooks, supported => { if (!supported) hooks.value = false })
const previewing = ref(false)
const previews = ref<SkillPreview[]>([])
const selectedIds = ref<string[]>([])
const installing = ref(false)

// ── Create tab ───────────────────────────────────────────────────────────────

const createPrompt = ref('')
const generating = ref(false)
const createId = ref('')
const createName = ref('')
const createDescription = ref('')
const createBody = ref('')
const saving = ref(false)

// Write target derives from the page context: Global/All → global (no project
// to write to), a scoped project → that project.
const writeScope = computed<'project' | 'global'>(() =>
  isProject.value ? 'project' : 'global',
)

function toSlug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

async function generateSkill() {
  const p = createPrompt.value.trim()
  if (!p) {
    message.value = t('skills.skillsView.descriptionRequired')
    return
  }
  generating.value = true
  message.value = null
  try {
    const raw = await window.agentkeeper.skills.generate(runtimeOf(writeTarget.value), p)
    const endIdx = raw.indexOf('\n---', 3)
    if (endIdx !== -1) {
      const fm = raw.slice(3, endIdx)
      const nameMatch = fm.match(/^name:\s*(.+)$/m)
      const descMatch = fm.match(/^description:\s*(.+)$/m)
      createName.value = nameMatch ? nameMatch[1]!.trim() : ''
      createDescription.value = descMatch ? descMatch[1]!.trim() : ''
      createBody.value = raw.slice(endIdx + 4).replace(/^\r?\n/, '').trimEnd()
      createId.value = toSlug(createName.value)
    } else {
      createBody.value = raw
    }
  } catch (e) {
    if (!handleAuthError(e)) {
      message.value = e instanceof Error ? e.message : String(e)
    }
  } finally {
    generating.value = false
  }
}

async function doSaveSkill() {
  const id = createId.value.trim()
  if (!id) {
    message.value = t('skills.skillsView.idRequired')
    return
  }
  if (!createName.value.trim()) {
    message.value = t('skills.skillsView.nameRequired')
    return
  }
  saving.value = true
  message.value = null
  try {
    const content = [
      '---',
      `name: ${createName.value.trim()}`,
      `description: ${createDescription.value.trim()}`,
      '---',
      '',
      createBody.value.trim(),
    ].join('\n')
    await window.agentkeeper.skills.save(writeTarget.value, id, writeScope.value, content)
    createPrompt.value = ''
    createId.value = ''
    createName.value = ''
    createDescription.value = ''
    createBody.value = ''
    await refresh()
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

// ── Shared ───────────────────────────────────────────────────────────────────

async function refresh() {
  message.value = null
  try {
    if (isAll.value) {
      await invalidateAllScope()
    } else {
      skillsDataStore.invalidate()
      await skillsDataStore.load(writeTarget.value)
    }
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  }
}

function resetInstallForm() {
  step.value = 'source'
  installSource.value = ''
  previews.value = []
  selectedIds.value = []
  message.value = null
}

async function startPreview(skillOnly = false) {
  if (installing.value || previewing.value) return
  const generation = reviewGeneration
  const source = installSource.value.trim()
  if (!source) {
    message.value = t('skills.skillsView.sourceRequired')
    return
  }
  previewing.value = true
  message.value = null
  try {
    if (!skillOnly) {
      packagePlan.value = undefined
      const plan = await window.agentkeeper.skills.previewPackage(writeTarget.value, source, writeScope.value)
      if (generation !== reviewGeneration) return
      if (plan) {
        providers.value = []
        hooks.value = false
        packagePlan.value = plan
        return
      }
    }
    const result = await window.agentkeeper.skills.preview(writeTarget.value, packagePlan.value?.source ?? source)
    if (generation !== reviewGeneration) return
    previews.value = result
    selectedIds.value = result.map((p) => p.id)
    step.value = 'select'
  } catch (e) {
    if (generation === reviewGeneration) message.value = e instanceof Error ? e.message : String(e)
  } finally {
    previewing.value = false
  }
}

async function doInstall(skillIds?: string[], native = false) {
  if (installing.value || (native && (!packagePlan.value || !providers.value.length))) return
  const source = installSource.value.trim()
  installing.value = true
  message.value = null
  const payload = {
    projectPath: writeTarget.value,
    source,
    scope: writeScope.value,
    skillIds: skillIds ? [...skillIds] : undefined,
    skillIdsCount: skillIds?.length ?? 0,
  }
  console.log('[skills] install →', payload)
  try {
    await window.agentkeeper.skills.install(
      writeTarget.value,
      native ? source : packagePlan.value?.source ?? source,
      writeScope.value,
      skillIds,
      native && packagePlan.value ? { token: packagePlan.value.token, providers: [...providers.value], hooks: hooks.value && supportsHooks.value } : undefined,
    )
    console.log('[skills] install ok', { source, count: payload.skillIdsCount })
    resetInstallForm()
    await refresh()
    packageDone.value = native
  } catch (e) {
    console.error('[skills] install failed', { payload, error: e })
    message.value = e instanceof Error ? e.message : String(e)
  } finally {
    installing.value = false
  }
}

function installSelected() {
  // Pass a plain copy — selectedIds.value is a Vue reactive Proxy and even
  // though preload's toPlain() should handle it, copying here means the
  // logging above shows exactly what crosses the bridge.
  const ids = selectedIds.value.length > 0 ? [...selectedIds.value] : undefined
  doInstall(ids)
}

function toggleAll() {
  if (selectedIds.value.length === previews.value.length) {
    selectedIds.value = []
  } else {
    selectedIds.value = previews.value.map((p) => p.id)
  }
}

function toggleId(id: string) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id)
  } else {
    selectedIds.value = [...selectedIds.value, id]
  }
}

// ── Remove (single + bulk) ───────────────────────────────────────────────────

const removeTargets = ref<Skill[]>([])
const confirmRemove = ref(false)
const removing = ref(false)
const removeError = ref('')

function askRemove(targets: Skill[]) {
  if (targets.length === 0) return
  removeTargets.value = [...targets]
  removeError.value = ''
  confirmRemove.value = true
}

function onRemoveDialogOpen(open: boolean) {
  if (!removing.value) confirmRemove.value = open
}

async function doRemove() {
  if (removing.value || removeTargets.value.length === 0) return
  const targets = removeTargets.value.map((skill) => ({
    ...toRaw(skill),
    locations: [...skill.locations],
    harnessIds: [...skill.harnessIds],
  }))
  removing.value = true
  removeError.value = ''
  try {
    // One call per place: a call goes to one machine only.
    const places = new Map<ProjectScope, Skill[]>()
    for (const skill of targets) places.set(scopeOf(skill), [...(places.get(scopeOf(skill)) ?? []), skill])
    const results = await Promise.all([...places].map(([place, items]) => window.agentkeeper.skills.removeMany(place, items)
      .catch((error: unknown) => ({
        removed: [],
        failed: items.map(({ path }) => ({ path, error: error instanceof Error ? error.message : String(error) })),
      }))))
    const result = { removed: results.flatMap((r) => r.removed), failed: results.flatMap((r) => r.failed) }
    const removed = new Set(result.removed)
    if (selectedSkill.value && removed.has(selectedSkill.value.path)) selectedId.value = null
    const removedKeys = new Set(targets.filter((t) => removed.has(t.path)).map(skillKey))
    checkedKeys.value = new Set([...checkedKeys.value].filter((k) => !removedKeys.has(k)))
    await refresh()
    if (result.failed.length === 0) {
      confirmRemove.value = false
      if (checkedKeys.value.size === 0) exitSelectMode()
      return
    }
    const failedPaths = new Set(result.failed.map((f) => f.path))
    removeTargets.value = removeTargets.value.filter((skill) => failedPaths.has(skill.path))
    const first = result.failed[0]!.error
    removeError.value = removed.size
      ? t('skills.skillsView.partialRemoval', { removed: formatters.value.number(removed.size), count: formatters.value.number(result.failed.length), error: first }, result.failed.length)
      : t('skills.skillsView.failedRemoval', { count: formatters.value.number(result.failed.length), error: first }, result.failed.length)
  } catch (e) {
    removeError.value = e instanceof Error ? e.message : String(e)
  } finally {
    removing.value = false
  }
}

async function adopt(skill: Skill) {
  message.value = null
  try {
    await window.agentkeeper.skills.adopt(scopeOf(skill), { ...skill, locations: [...skill.locations], harnessIds: [...skill.harnessIds] })
    await refresh()
    selectedId.value = null
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e)
  }
}

watch(
  () => scope.value,
  async () => {
    selectedId.value = null
    closeNamespace()
    await refresh()
  },
)

onMounted(async () => {
  selectedId.value = null
  view.value = 'install'
  resetInstallForm()
  await refresh()
})
</script>

<template>
  <div class="h-full flex overflow-hidden">
    <aside class="w-64 shrink-0 border-r border-border flex flex-col bg-card/30">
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
      <div class="p-2 border-b border-border shrink-0 space-y-2">
        <Button class="w-full gap-1.5" @click="beginInstall">
          <Download class="size-3.5" />
          {{ t('skills.skillsView.installSkill') }}
        </Button>
        <Button class="w-full gap-1.5" variant="secondary" @click="beginCreate">
          <Sparkles class="size-3.5" />
          {{ t('skills.skillsView.createWithAi') }}
        </Button>
      </div>
      <div class="flex-1 overflow-y-auto">
        <div v-if="loading" class="p-4 text-sm text-muted-foreground">{{ t('common.state.loading') }}</div>
        <div
          v-else-if="skills.length === 0"
          class="p-4 text-sm text-muted-foreground leading-relaxed"
        >
          <i18n-t keypath="skills.skillsView.empty" scope="global">
            <template #path><code class="font-mono text-foreground">.agents/skills/</code></template>
          </i18n-t>
        </div>
        <ul v-else-if="!selectedNamespace">
          <ContextMenu v-for="ns in namespaces" :key="ns.name">
            <ContextMenuTrigger as-child>
              <li
                class="border-b border-border/50 px-4 py-3 cursor-pointer transition hover:bg-accent/50 data-[state=open]:bg-accent/50 flex items-center gap-2"
                @click="openNamespace(ns.name)"
              >
                <span class="flex-1 min-w-0 text-sm font-medium font-mono truncate">{{ ns.name }}</span>
                <span class="px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground text-[10px] tabular-nums shrink-0">
                  {{ formatters.number(ns.count) }}
                </span>
                <ChevronRight class="size-3.5 text-muted-foreground shrink-0" />
              </li>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem @select="openNamespace(ns.name)">
                <Eye />
                {{ t('skills.skillsView.open') }}
              </ContextMenuItem>
              <ContextMenuItem @select="openNamespace(ns.name); enterSelectMode()">
                <Check />
                {{ t('skills.skillsView.selectSkills') }}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                :disabled="skills.some(s => s.namespace === ns.name && s.providerPackage)"
                @select="askRemove(skills.filter((s) => s.namespace === ns.name))"
              >
                <Trash2 />
                {{ t('skills.skillsView.removeAllCount', { count: formatters.number(ns.count) }, ns.count) }}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        </ul>
        <template v-else>
          <div class="flex items-center border-b border-border">
            <button
              class="flex-1 min-w-0 flex items-center gap-1.5 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-accent/50 transition"
              @click="closeNamespace"
            >
              <ChevronLeft class="size-3.5 shrink-0" />
              <span class="font-mono truncate text-foreground">{{ selectedNamespace }}</span>
              <span class="ml-auto tabular-nums">{{ formatters.number(namespaceSkills.length) }}</span>
            </button>
            <button
              v-if="!selecting"
              class="px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-accent/50 transition shrink-0"
              @click="enterSelectMode()"
            >
              {{ t('skills.skillsView.select') }}
            </button>
          </div>
          <div
            v-if="selecting"
            class="sticky top-0 z-10 flex items-center gap-2 px-3 py-2 border-b border-border bg-card"
          >
            <Checkbox
              :model-value="allChecked"
              :aria-label="t('skills.skillsView.selectAllSkillsInThisGroup')"
              @update:model-value="toggleAllChecked"
            />
            <span class="flex-1 text-xs tabular-nums text-muted-foreground">
              {{ t('skills.skillsView.selectedCount', { count: formatters.number(checkedSkills.length) }, checkedSkills.length) }}
            </span>
            <Button
              variant="destructive"
              size="sm"
              class="h-7 gap-1 px-2 text-xs"
              :disabled="checkedSkills.length === 0 || checkedSkills.some(s => s.providerPackage)"
              @click="askRemove(checkedSkills)"
            >
              <Trash2 class="size-3.5" />
              {{ t('skills.skillsView.remove') }}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-7 px-1.5"
              :aria-label="t('skills.skillsView.exitSelection')"
              @click="exitSelectMode"
            >
              <X class="size-3.5" />
            </Button>
          </div>
          <ul>
            <ContextMenu v-for="skill in namespaceSkills" :key="skillKey(skill)">
              <ContextMenuTrigger as-child>
                <li
                  class="border-b border-border/50 px-4 py-3 cursor-pointer transition hover:bg-accent/50 data-[state=open]:bg-accent/50 flex items-start gap-2.5"
                  :class="
                    (selecting ? checkedKeys.has(skillKey(skill)) : selectedId === skillKey(skill)) ? 'bg-accent' : ''
                  "
                  @click="onSkillClick($event, skill)"
                >
                  <Checkbox
                    v-if="selecting"
                    :model-value="checkedKeys.has(skillKey(skill))"
                    class="mt-0.5 shrink-0"
                    :aria-label="t('skills.skillsView.selectName', { name: skill.name })"
                    @click.stop
                    @update:model-value="toggleChecked(skill)"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-medium truncate">{{ skill.name }}</div>
                    <div class="text-xs text-muted-foreground truncate">
                      {{ skill.description || t('skills.skillsView.noDescription') }}
                    </div>
                    <div class="mt-1 flex items-center gap-2 text-[10px] tabular-nums">
                      <span
                        class="px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground font-mono"
                      >
                        {{ t(`agencies.scope.${skill.scope}`) }}
                      </span>
                      <span class="text-muted-foreground font-mono truncate">{{ skill.providerPackage ? packageProviders[skill.providerPackage] : skill.id }}</span>
                      <span v-if="skill.managed && !skill.providerPackage" class="text-primary">{{ t('skills.skillsView.managed') }}</span>
                      <span v-if="skill.conflict" class="text-destructive">{{ t('skills.skillsView.conflict') }}</span>
                    </div>
                  </div>
                </li>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem @select="selectSkill(skill)">
                  <Eye />
                  {{ t('skills.skillsView.open') }}
                </ContextMenuItem>
                <ContextMenuItem @select="selecting ? toggleChecked(skill) : enterSelectMode(skill)">
                  <Check />
                  {{ checkedKeys.has(skillKey(skill)) ? t('skills.skillsView.deselect') : t('skills.skillsView.select') }}
                </ContextMenuItem>
                <ContextMenuItem
                  v-if="!skill.managed && !skill.providerPackage"
                  :disabled="skill.conflict"
                  @select="adopt(skill)"
                >
                  <Globe />
                  {{ t('skills.skillsView.makeAvailableEverywhere') }}
                </ContextMenuItem>
                <ContextMenuItem @select="copyPath(skill)">
                  <Copy />
                  {{ t('skills.skillsView.copyPath') }}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" :disabled="contextTargets(skill).some(s => s.providerPackage)" @select="askRemove(contextTargets(skill))">
                  <Trash2 />
                  {{
                    contextTargets(skill).length > 1
                      ? t('skills.skillsView.removeSelected', { count: formatters.number(contextTargets(skill).length) }, contextTargets(skill).length)
                      : t('skills.skillsView.removeMenu')
                  }}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </ul>
        </template>
      </div>
    </aside>

    <main class="flex-1 min-w-0 overflow-y-auto">
      <!-- Selected skill detail -->
      <div v-if="view === 'skill' && selectedSkill" class="p-6 space-y-3">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-lg font-semibold truncate">{{ selectedSkill.name }}</span>
              <span
                class="px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground font-mono text-[10px] shrink-0"
              >
                {{ t(`agencies.scope.${selectedSkill.scope}`) }}
              </span>
            </div>
            <p v-if="selectedSkill.description" class="text-sm text-muted-foreground mt-1">
              {{ selectedSkill.description }}
            </p>
            <div class="text-xs text-muted-foreground font-mono mt-1">{{ selectedSkill.providerPackage ? packageProviders[selectedSkill.providerPackage] : selectedSkill.id }}</div>
            <div class="text-xs text-muted-foreground mt-2">
              {{ t('skills.skillsView.registrations', { harnesses: formatters.list(selectedSkill.harnessIds) || t('skills.skillsView.canonicalStoreOnly') }) }}
            </div>
            <p v-if="selectedSkill.providerPackage" class="text-xs text-muted-foreground mt-2">{{ t('skills.skillsView.packageOwned') }}</p>
            <div v-if="selectedSkill.conflict" class="text-xs text-destructive mt-1">
              {{ t('skills.skillsView.conflictHint') }}
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <Button
              v-if="!selectedSkill.managed && !selectedSkill.providerPackage"
              variant="secondary"
              size="sm"
              class="text-xs"
              :disabled="selectedSkill.conflict"
              @click="adopt(selectedSkill)"
            >
              {{ t('skills.skillsView.makeAvailableEverywhere') }}
            </Button>
            <Button
              v-if="!selectedSkill.providerPackage"
              variant="ghost"
              size="sm"
              class="text-destructive text-xs"
              @click="askRemove([selectedSkill])"
            >
              {{ t('skills.skillsView.remove') }}
            </Button>
          </div>
        </div>
        <pre
          class="rounded-md border border-border bg-muted/20 p-4 text-xs font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto"
        >{{ selectedSkill.body }}</pre>
      </div>

      <!-- Install panel -->
      <div v-else-if="view === 'install'" class="p-6 space-y-3">
        <template v-if="step === 'source'">
          <p class="text-xs font-medium">{{ t('skills.skillsView.installSkill') }}</p>
          <div class="flex gap-2">
            <input
              v-model="installSource"
              type="text"
              :placeholder="t('skills.skillsView.sourcePlaceholder')"
              class="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring font-mono"
              :disabled="previewing || installing"
              @keydown.enter="startPreview()"
            />
            <Button size="sm" :disabled="previewing || installing" @click="startPreview()">
              {{ previewing ? t('skills.skillsView.previewing') : t('skills.skillsView.previewPackage') }}
            </Button>
          </div>
          <Button v-if="packagePlan" variant="ghost" size="sm" :disabled="installing || previewing" @click="startPreview(true)">
            {{ t('skills.skillsView.skillOnly') }}
          </Button>
          <fieldset v-if="packagePlan" :disabled="installing || previewing" class="min-w-0 rounded-lg border border-border p-4 space-y-3 text-sm">
            <legend class="px-1 font-medium">{{ packagePlan.name }} {{ packagePlan.version }} · {{ t(`agencies.scope.${writeScope}`) }}</legend>
            <SkillPackageReview v-model:providers="providers" v-model:hooks="hooks" :plan="packagePlan" />
            <p class="text-xs text-muted-foreground">{{ t('skills.skillsView.packageInfo') }}</p>
            <Button size="sm" :disabled="!providers.length || installing || previewing" @click="doInstall(undefined, true)">
              {{ installing ? t('skills.skillsView.installing') : t('skills.skillsView.packageInstall') }}
            </Button>
          </fieldset>
          <p v-if="packageDone" role="status" class="text-sm">{{ t('skills.skillsView.packageDone') }}</p>
        </template>

        <template v-else>
          <div class="flex items-center gap-2">
            <Button variant="ghost" size="sm" @click="step = 'source'">{{ t('skills.skillsView.back') }}</Button>
            <p class="text-xs font-medium">
              <i18n-t keypath="skills.skillsView.selectSource" scope="global">
                <template #source><span class="font-mono">{{ installSource }}</span></template>
                <template #scope><span class="text-muted-foreground">{{ t(`agencies.scope.${writeScope}`) }}</span></template>
              </i18n-t>
            </p>
          </div>

          <div v-if="previews.length === 0" class="space-y-2">
            <p class="text-sm text-muted-foreground">
              {{ t('skills.skillsView.noPreviews') }}
            </p>
            <Button size="sm" :disabled="installing" @click="doInstall()">
              {{ installing ? t('skills.skillsView.installing') : t('skills.skillsView.installAll') }}
            </Button>
          </div>

          <div v-else class="space-y-2">
            <div class="flex items-center justify-between">
              <button
                class="text-xs text-muted-foreground hover:text-foreground"
                @click="toggleAll"
              >
                {{
                  selectedIds.length === previews.length
                    ? t('skills.skillsView.deselectAll')
                    : t('skills.skillsView.selectAll')
                }}
              </button>
            </div>
            <ul class="space-y-1.5">
              <li
                v-for="preview in previews"
                :key="preview.id"
                class="flex items-start gap-2 cursor-pointer"
                @click="toggleId(preview.id)"
              >
                <input
                  type="checkbox"
                  :checked="selectedIds.includes(preview.id)"
                  class="mt-0.5 shrink-0"
                  @click.stop="toggleId(preview.id)"
                />
                <div class="min-w-0">
                  <div class="text-sm font-medium font-mono">{{ preview.name }}</div>
                  <div
                    v-if="preview.description"
                    class="text-xs text-muted-foreground"
                  >
                    {{ preview.description }}
                  </div>
                </div>
              </li>
            </ul>
            <Button
              size="sm"
              :disabled="installing || selectedIds.length === 0"
              @click="installSelected"
            >
              {{ installing ? t('skills.skillsView.installing') : t('skills.skillsView.installSelected', { count: formatters.number(selectedIds.length) }, selectedIds.length) }}
            </Button>
          </div>
        </template>

        <div
          v-if="message"
          class="text-xs rounded-md bg-muted/40 px-3 py-2 text-destructive"
        >
          {{ message }}
        </div>
      </div>

      <!-- Create with AI panel -->
      <div v-else-if="view === 'create'" class="p-6 space-y-3">
        <p class="text-xs font-medium">{{ t('skills.skillsView.generateTitle') }}</p>
        <textarea
          v-model="createPrompt"
          rows="3"
          :placeholder="t('skills.skillsView.generatePlaceholder')"
          class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring resize-none"
          :disabled="generating || saving"
        />
        <div class="flex gap-2">
          <Button size="sm" :disabled="generating || saving" @click="generateSkill">
            {{ generating ? t('skills.skillsView.generating') : t('skills.skillsView.generate') }}
          </Button>
        </div>

        <!-- Review / edit fields shown after generation -->
        <template v-if="createName || createBody">
          <div class="space-y-2 pt-1 border-t border-border">
            <div class="flex gap-2 pt-2">
              <div class="flex-1 space-y-1">
                <label class="text-[10px] text-muted-foreground uppercase tracking-wide">{{ t('skills.skillsView.name') }}</label>
                <input
                  v-model="createName"
                  type="text"
                  :disabled="saving"
                  class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
                />
              </div>
              <div class="space-y-1">
                <label class="text-[10px] text-muted-foreground uppercase tracking-wide">{{ t('skills.skillsView.idSlug') }}</label>
                <input
                  v-model="createId"
                  type="text"
                  :disabled="saving"
                  class="rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring font-mono"
                />
              </div>
            </div>
            <div class="space-y-1">
              <label class="text-[10px] text-muted-foreground uppercase tracking-wide">{{ t('skills.skillsView.description') }}</label>
              <input
                v-model="createDescription"
                type="text"
                :disabled="saving"
                class="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm focus:outline-none focus:border-ring"
              />
            </div>
            <div class="space-y-1">
              <label class="text-[10px] text-muted-foreground uppercase tracking-wide">{{ t('skills.skillsView.body') }}</label>
              <textarea
                v-model="createBody"
                rows="8"
                :disabled="saving"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:border-ring resize-y font-mono"
              />
            </div>
            <div class="flex items-center gap-2 pt-1">
              <Button size="sm" :disabled="saving" @click="doSaveSkill">
                {{ saving ? t('common.action.saving') : t('skills.skillsView.saveSkill') }}
              </Button>
            </div>
          </div>
        </template>

        <div
          v-if="message"
          class="text-xs rounded-md bg-muted/40 px-3 py-2 text-destructive"
        >
          {{ message }}
        </div>
      </div>

      <!-- Empty state -->
      <div
        v-else
        class="h-full flex items-center justify-center text-muted-foreground text-sm p-8"
      >
        {{ t('skills.skillsView.selectHint') }}
      </div>
    </main>

    <AlertDialog :open="confirmRemove" @update:open="onRemoveDialogOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {{ t('skills.skillsView.confirmRemove', { name: removeTargets[0]?.name ?? '', count: formatters.number(removeTargets.length) }, removeTargets.length) }}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {{ t('skills.skillsView.removeWarning') }}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div
          v-if="removeTargets.length > 1"
          class="max-h-48 overflow-y-auto rounded-md border border-border bg-background p-3"
        >
          <ul class="space-y-1 text-sm">
            <li v-for="skill in removeTargets" :key="skillKey(skill)" class="flex items-center gap-2 min-w-0">
              <span class="truncate">{{ skill.name }}</span>
              <span class="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">{{ t(`agencies.scope.${skill.scope}`) }}</span>
            </li>
          </ul>
        </div>
        <p v-if="removeError" class="text-sm text-destructive">{{ removeError }}</p>
        <AlertDialogFooter>
          <AlertDialogCancel :disabled="removing">{{ t('common.action.cancel') }}</AlertDialogCancel>
          <Button variant="destructive" :disabled="removing" @click="doRemove">
            {{ removing ? t('skills.skillsView.removing') : removeError ? t('common.action.retry') : t('skills.skillsView.remove') }}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>
