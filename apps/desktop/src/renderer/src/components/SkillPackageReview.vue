<script setup lang="ts">
import { t } from '@/i18n'
import { packageProviders, type PackageProvider, type PackageFile, type SkillPackagePreview } from '@shared/skill-packages'

defineProps<{ plan: SkillPackagePreview }>()
const providers = defineModel<PackageProvider[]>('providers', { required: true })
const hooks = defineModel<boolean>('hooks', { required: true })

function location(file: PackageFile) {
  return (file.exists ? t('skills.skillsView.existingPath') : t('skills.skillsView.newPath')) + ' · ' + file.path
}
</script>

<template>
  <div class="space-y-3 text-xs break-words">
    <p class="text-muted-foreground">{{ t('skills.skillsView.planHint') }}</p>
    <div v-if="plan.dependencies.length" class="rounded-md bg-muted/50 p-3 space-y-1">
      <div class="font-medium">{{ t('skills.skillsView.engine') }} </div>
      <code class="break-all text-muted-foreground">{{ plan.dependencies.join(', ') }}</code>
    </div>
    <details v-if="plan.commands.length">
      <summary class="cursor-pointer font-medium">{{ t('skills.skillsView.packageCommands') }} ({{ plan.commands.length }})</summary>
      <div class="max-h-56 overflow-y-auto mt-2 space-y-2">
        <div v-for="command in plan.commands" :key="command.name">
          <code>/{{ plan.name }} {{ command.name }}</code>
          <p class="text-muted-foreground">{{ command.description }}</p>
        </div>
      </div>
    </details>
    <label v-if="plan.providers.some(p => p.hook && providers.includes(p.id))" class="flex items-start gap-2">
      <input v-model="hooks" class="mt-0.5" type="checkbox" />{{ t('skills.skillsView.packageHooks') }}
    </label>
    <section v-for="item in plan.providers" :key="item.id" class="rounded-md border border-border p-3 space-y-2">
      <label class="flex items-center gap-2 font-medium text-sm">
        <input v-model="providers" type="checkbox" :value="item.id" :disabled="item.conflict" />
        {{ packageProviders[item.id] }}
        <span class="ml-auto text-xs text-muted-foreground">{{ t('shell.nav.skills') }} ({{ item.skills.length }})</span>
      </label>
      <p v-if="item.conflict" class="text-destructive">{{ t('skills.skillsView.packageConflict') }}</p>
      <div v-for="skill in item.skills" :key="skill.path">
        <div class="font-medium">{{ skill.name }} {{ skill.version }}</div>
        <code class="block break-all text-muted-foreground">{{ location(skill) }}</code>
        <details>
          <summary class="cursor-pointer">{{ t('skills.skillsView.packageFiles') }} ({{ skill.files.length }})</summary>
          <p class="my-2 text-muted-foreground">{{ skill.description }}</p>
          <div class="max-h-48 overflow-auto">
            <code v-for="file in skill.files" :key="file.path" class="block break-all">{{ location(file) }}</code>
          </div>
        </details>
      </div>
      <details v-if="item.agents.length">
        <summary class="cursor-pointer">{{ t('skills.skillsView.packageAgents') }} ({{ item.agents.length }})</summary>
        <div v-for="agent in item.agents" :key="agent.path" class="mt-2">
          <code class="break-all">{{ location(agent) }}</code>
          <p class="text-muted-foreground">{{ agent.description }}</p>
        </div>
      </details>
      <code v-for="command in item.commands" :key="command.path" class="block break-all">{{ location(command) }}</code>
      <div v-if="item.hook && providers.includes(item.id)" class="rounded bg-muted/50 p-2 space-y-1">
        <details>
          <summary class="cursor-pointer">{{ item.hook.events.join(' · ') }}</summary>
          <pre class="overflow-auto max-h-48">{{ item.hook.content }}</pre>
        </details>
        <code class="break-all">{{ location(item.hook) }}</code>
        <code v-for="file in item.hook.files" :key="file.path" class="block break-all">{{ location(file) }}</code>
      </div>
    </section>
  </div>
</template>
