<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { actionLabel, requestTrust, useProjectActionMutations, useProjectActionsState } from '@/composables/useProjectActions'
import { isGeneralProject, type ProjectConfigIssue } from '@shared/ipc-contract'
import { PROJECT_CONFIG_SCHEMA_URL, parseProjectConfigText } from '@shared/project-config'
import { displayPath } from '@shared/runtime-identity'
import { useRuntimesStore } from '@/stores/runtimes'
import { t } from '@/i18n'
import type { MessageKey } from '@shared/i18n/messages'

const runtimes = useRuntimesStore()
const { projects } = useProjectsQuery()
const realProjects = computed(() => projects.value.filter(p => !isGeneralProject(p.path) && !runtimes.isRefOffline(p.path)))
const projectPath = ref<string | null>(null)
watch(realProjects, (list) => {
  if (!projectPath.value || !list.some(p => p.path === projectPath.value)) projectPath.value = list[0]?.path ?? null
}, { immediate: true })

const { data: state, refetch } = useProjectActionsState(projectPath)
const { save, revoke } = useProjectActionMutations()

type FileId = 'project' | 'local'
const drafts = ref<Record<FileId, string>>({ project: '', local: '' })
const saveIssues = ref<Record<FileId, ProjectConfigIssue[]>>({ project: [], local: [] })

const TEMPLATES: Record<FileId, string> = {
  project: JSON.stringify({
    $schema: PROJECT_CONFIG_SCHEMA_URL,
    actions: {
      setup: { run: 'npm install', on: ['worktree.created'], copy: ['.env*'] }, // i18n-ignore: command
      check: { run: 'npm test' }, // i18n-ignore: command
      dev: { run: 'npm run dev', kind: 'server', port: 3000 }, // i18n-ignore: command
    },
  }, null, 2),
  local: JSON.stringify({ actions: {} }, null, 2),
}

// Reset drafts when the project changes or the file changes on disk, but not
// while the user has unsaved edits to that file.
const loadedText = ref<Record<FileId, string | null>>({ project: null, local: null })
watch(state, (next) => {
  if (!next) return
  for (const file of ['project', 'local'] as const) {
    const disk = next.files[file].text
    if (drafts.value[file] === (loadedText.value[file] ?? '') || loadedText.value[file] === null) drafts.value[file] = disk ?? ''
    loadedText.value[file] = disk ?? ''
  }
}, { immediate: true })
watch(projectPath, () => {
  loadedText.value = { project: null, local: null }
  saveIssues.value = { project: [], local: [] }
})

function dirty(file: FileId): boolean {
  return drafts.value[file] !== (loadedText.value[file] ?? '')
}

// Live validation as the user types; the main process validates again on save.
const liveIssues = computed<Record<FileId, ProjectConfigIssue[]>>(() => {
  const check = (file: FileId) => {
    const text = drafts.value[file]
    if (!text.trim()) return []
    const parsed = parseProjectConfigText(text, file)
    return parsed.ok ? [] : parsed.issues
  }
  return { project: check('project'), local: check('local') }
})

function issuesFor(file: FileId): ProjectConfigIssue[] {
  if (dirty(file)) return liveIssues.value[file]
  const disk = (state.value?.issues ?? []).filter(i => i.file === file)
  return saveIssues.value[file].length ? saveIssues.value[file] : disk
}

function issueText(issue: ProjectConfigIssue): string {
  const message = issue.key ? t(issue.key as MessageKey) : issue.message
  return issue.path ? `${issue.path}: ${message}` : message
}

async function saveFile(file: FileId) {
  if (!projectPath.value || !dirty(file) || liveIssues.value[file].length) return
  const text = drafts.value[file]
  try {
    const result = await save.mutateAsync({ projectPath: projectPath.value, file, text })
    if (result.ok) {
      saveIssues.value[file] = []
      loadedText.value[file] = result.state.files[file].text ?? ''
      if (drafts.value[file] === text) drafts.value[file] = loadedText.value[file] ?? ''
      if (result.state.trust === 'untrusted') requestTrust(result.state)
    } else {
      saveIssues.value[file] = result.issues
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

function useTemplate(file: FileId) {
  drafts.value[file] = TEMPLATES[file]
  void saveFile(file)
}

async function revokeTrust() {
  if (projectPath.value) await revoke.mutateAsync(projectPath.value)
}

const trustClass = {
  trusted: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  untrusted: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  none: 'bg-muted text-muted-foreground',
} as const
</script>

<template>
  <SettingsPage :title="t('settings.sections.projectActions')" :description="t('settings.pages.projectActionsDescription')">
    <section class="flex items-end gap-3">
      <div class="flex-1 min-w-0">
        <h2 class="text-sm font-semibold" :data-setting-key="'projectActions.settings.project'">{{ t('projectActions.settings.project') }}</h2>
        <p class="text-xs text-muted-foreground">{{ t('projectActions.settings.intro') }}</p>
      </div>
      <label v-if="realProjects.length" class="text-xs">
        <span class="sr-only">{{ t('projectActions.settings.project') }}</span>
        <select v-model="projectPath" class="rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:border-ring">
          <option v-for="p in realProjects" :key="p.path" :value="p.path">{{ [p.name, runtimes.machineOf(p.path)].filter(Boolean).join(' · ') }}</option>
        </select>
      </label>
    </section>
    <p v-if="!realProjects.length" class="text-xs text-muted-foreground">{{ t('projectActions.settings.noProjects') }}</p>

    <template v-else-if="state">
      <section class="space-y-2">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-semibold" :data-setting-key="'projectActions.settings.trustTitle'">{{ t('projectActions.settings.trustTitle') }}</h2>
          <span class="rounded-full px-2 py-0.5 text-xs font-medium" :class="trustClass[state.trust]">{{ t(`projectActions.trustState.${state.trust}`) }}</span>
          <div class="ml-auto flex gap-2">
            <button
              v-if="state.trust === 'untrusted'"
              class="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted"
              @click="requestTrust(state)"
            >{{ t('projectActions.settings.review') }}</button>
            <button
              v-if="state.trust === 'trusted'"
              class="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted"
              :disabled="revoke.isPending.value"
              @click="revokeTrust"
            >{{ t('projectActions.settings.revoke') }}</button>
            <button class="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted" @click="refetch()">{{ t('projectActions.settings.reload') }}</button>
          </div>
        </div>
        <p class="text-xs text-muted-foreground">{{ t('projectActions.settings.trustHint') }}</p>
      </section>

      <section class="space-y-2">
        <h2 class="text-sm font-semibold" :data-setting-key="'projectActions.settings.resolvedTitle'">{{ t('projectActions.settings.resolvedTitle') }}</h2>
        <p v-if="!state.actions.length" class="text-xs text-muted-foreground">{{ t('projectActions.settings.noActions') }}</p>
        <table v-else class="w-full text-xs">
          <thead class="text-left text-muted-foreground">
            <tr>
              <th class="py-1 pr-3 font-medium">{{ t('projectActions.field.action') }}</th>
              <th class="py-1 pr-3 font-medium">{{ t('projectActions.field.command') }}</th>
              <th class="py-1 font-medium">{{ t('projectActions.field.details') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="action in state.actions" :key="action.id" class="border-t border-border/60 align-top">
              <td class="py-1.5 pr-3">
                <div class="font-medium">{{ actionLabel(action) }}</div>
                <code class="text-muted-foreground">{{ action.id }}</code>
              </td>
              <td class="py-1.5 pr-3 font-mono break-all">{{ action.command }}</td>
              <td class="py-1.5 space-x-1 whitespace-nowrap">
                <span class="rounded bg-muted px-1.5 py-0.5">{{ t(`projectActions.kind.${action.kind}`) }}</span>
                <span v-if="action.source === 'local'" class="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">{{ t('projectActions.trust.localOverride') }}</span>
                <span v-if="action.port" class="rounded bg-muted px-1.5 py-0.5">:{{ action.port }}</span>
                <span v-for="event in action.on" :key="event" class="rounded bg-primary/10 px-1.5 py-0.5 text-primary">{{ event }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section v-for="file in (['project', 'local'] as const)" :key="file" class="space-y-2">
        <div class="flex items-end gap-2">
          <div class="flex-1 min-w-0">
            <h2 class="text-sm font-semibold">{{ t(`projectActions.settings.${file}File`) }}</h2>
            <p class="text-xs text-muted-foreground font-mono truncate">{{ displayPath(state.files[file].path) }}</p>
          </div>
          <button
            v-if="!drafts[file].trim()"
            class="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted"
            @click="useTemplate(file)"
          >{{ t('projectActions.settings.startFromTemplate') }}</button>

        </div>
        <p v-if="file === 'local' && state.files.local.exists && !state.localIgnored" class="text-xs text-amber-700 dark:text-amber-300">
          {{ t('projectActions.settings.localNotIgnored') }}
        </p>
        <p v-if="file === 'local'" class="text-xs text-muted-foreground">{{ t('projectActions.settings.localHint') }}</p>
        <textarea
          v-model="drafts[file]"
          @change="saveFile(file)"
          spellcheck="false"
          rows="12"
          :aria-label="t(`projectActions.settings.${file}File`)"
          :aria-invalid="issuesFor(file).length > 0"
          class="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus:outline-none focus:border-ring"
        />
        <ul v-if="issuesFor(file).length" class="space-y-0.5 text-xs text-destructive" role="alert">
          <li v-for="(issue, i) in issuesFor(file)" :key="i" class="font-mono">{{ issueText(issue) }}</li>
        </ul>
      </section>
    </template>
  </SettingsPage>
</template>
