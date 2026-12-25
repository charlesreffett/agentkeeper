<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import PolicyRulesEditor from '@/components/policy/PolicyRulesEditor.vue'
import { usePolicyFile, useTestPolicyCommand } from '@/composables/usePolicy'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useHarnessList } from '@/composables/useHarness'
import { patternToText } from '@/lib/policyPattern'
import { isGeneralProject, type PolicyRule, type PolicyTestResult } from '@shared/ipc-contract'
import { displayPath, runtimeOf, scopeRef, type RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

const props = defineProps<{ runtimeId: RuntimeId }>()

const { projects } = useProjectsQuery()
const realProjects = computed(() => projects.value.filter(p => runtimeOf(p.path) === props.runtimeId && !isGeneralProject(p.path)))
const projectPath = ref<string | null>(null)
watch(realProjects, (list) => {
  if (!projectPath.value || !list.some(p => p.path === projectPath.value)) projectPath.value = list[0]?.path ?? null
}, { immediate: true })

const global = usePolicyFile('global', () => scopeRef(props.runtimeId, null))
const project = usePolicyFile('project', projectPath)

async function save(target: typeof global, rules: PolicyRule[]) {
  try {
    await target.save.mutateAsync(rules)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

const testCommand = ref('')
const testResult = ref<PolicyTestResult | null>(null)
const tester = useTestPolicyCommand()
const testing = tester.isPending
async function runTest() {
  const command = testCommand.value.trim()
  if (!command) return
  try {
    testResult.value = await tester.mutateAsync({ command, target: projectPath.value ?? scopeRef(props.runtimeId, null) })
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}
watch(projectPath, () => { testResult.value = null })

const { data: harnesses } = useHarnessList(() => props.runtimeId)
const guarantees = computed(() => (harnesses.value ?? []).map(h => ({
  id: h.id,
  name: h.name,
  level: (h.capabilities.commandPolicy ?? 'none') as 'enforced' | 'when-asked' | 'none',
})))

const decisionClass: Record<string, string> = {
  forbidden: 'bg-destructive/10 text-destructive',
  prompt: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  allow: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  none: 'bg-muted text-muted-foreground',
}
</script>

<template>
  <div class="space-y-6">
    <section class="space-y-2">
      <h2 class="text-sm font-semibold" :data-setting-key="'settings.policy.howTitle'">{{ t('settings.policy.howTitle') }}</h2>
      <p class="text-xs text-muted-foreground">{{ t('settings.policy.how') }}</p>
      <ul class="text-xs space-y-1">
        <li v-for="h in guarantees" :key="h.id" class="flex items-center gap-2">
          <span class="font-medium">{{ h.name }}</span>
          <span class="text-muted-foreground">{{ t(`settings.policy.level.${h.level}`) }}</span>
        </li>
      </ul>
    </section>

    <section class="space-y-2">
      <div>
        <h2 class="text-sm font-semibold" :data-setting-key="'settings.policy.globalTitle'">{{ t('settings.policy.globalTitle') }}</h2>
        <p class="text-xs text-muted-foreground font-mono truncate">{{ displayPath(global.file.value?.path) }}</p>
      </div>
      <PolicyRulesEditor autosave
        v-if="global.file.value"
        :rules="global.file.value.rules"
        :load-errors="global.file.value.errors"
        :saving="global.save.isPending.value"
        @save="rules => save(global, rules)"
      />
    </section>

    <section class="space-y-2">
      <div class="flex items-end gap-3">
        <div class="flex-1 min-w-0">
          <h2 class="text-sm font-semibold" :data-setting-key="'settings.policy.projectTitle'">{{ t('settings.policy.projectTitle') }}</h2>
          <p class="text-xs text-muted-foreground font-mono truncate">{{ displayPath(project.file.value?.path) }}</p>
        </div>
        <label v-if="realProjects.length" class="text-xs">
          <span class="sr-only">{{ t('settings.policy.project') }}</span>
          <select
            v-model="projectPath"
            class="rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:outline-none focus:border-ring"
          >
            <option v-for="p in realProjects" :key="p.path" :value="p.path">{{ p.name }}</option>
          </select>
        </label>
      </div>
      <p v-if="!realProjects.length" class="text-xs text-muted-foreground">{{ t('settings.policy.noProjects') }}</p>
      <PolicyRulesEditor autosave
        v-else-if="project.file.value"
        :key="projectPath ?? ''"
        :rules="project.file.value.rules"
        :load-errors="project.file.value.errors"
        :saving="project.save.isPending.value"
        @save="rules => save(project, rules)"
      />
      <p class="text-xs text-muted-foreground">{{ t('settings.policy.roleHint') }}</p>
    </section>

    <section class="space-y-2">
      <h2 class="text-sm font-semibold" :data-setting-key="'settings.policy.testTitle'">{{ t('settings.policy.testTitle') }}</h2>
      <form class="flex gap-2" @submit.prevent="runTest">
        <input
          v-model="testCommand"
          type="text"
          spellcheck="false"
          :placeholder="t('settings.policy.testPlaceholder')"
          :aria-label="t('settings.policy.testTitle')"
          class="flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono focus:outline-none focus:border-ring"
        />
        <button
          type="submit"
          class="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted transition-colors disabled:opacity-50"
          :disabled="testing || !testCommand.trim()"
        >{{ t('settings.policy.test') }}</button>
      </form>
      <div v-if="testResult" class="rounded-md border border-border p-3 space-y-2 text-xs" aria-live="polite">
        <div class="flex items-center gap-2">
          <span class="rounded-full px-2 py-0.5 font-medium" :class="decisionClass[testResult.decision ?? 'none']">
            {{ t(`settings.policy.result.${testResult.decision ?? 'none'}`) }}
          </span>
          <span v-if="testResult.opaque" class="text-muted-foreground">{{ t('settings.policy.opaque') }}</span>
        </div>
        <p v-if="testResult.match">
          {{ t('settings.policy.matched', { scope: t(`settings.policy.scope.${testResult.match.scope}`) }) }}
          <code class="font-mono">{{ patternToText(testResult.match.rule.pattern) }}</code>
          <span v-if="testResult.match.rule.justification" class="text-muted-foreground"> — {{ testResult.match.rule.justification }}</span>
        </p>
        <div v-if="testResult.segments.length > 1 || testResult.segments[0]?.length">
          <p class="text-muted-foreground">{{ t('settings.policy.parsed') }}</p>
          <ul class="font-mono">
            <li v-for="(segment, i) in testResult.segments" :key="i">{{ segment.join(' ') }}</li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>
