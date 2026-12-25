<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@/i18n'
import { ShieldCheck, TriangleAlert } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { actionLabel, trustDialog, useProjectActionMutations } from '@/composables/useProjectActions'

const { trust } = useProjectActionMutations()
const changed = ref(false)
const state = computed(() => trustDialog.state)
const projectName = computed(() => state.value?.projectPath.split(/[\\/]/).filter(Boolean).pop() ?? '')

watch(() => trustDialog.open, (open) => { if (open) changed.value = false })

function close() {
  trustDialog.open = false
  trustDialog.onTrusted = null
}

async function confirm() {
  const current = state.value
  if (!current?.hash) return
  const next = await trust.mutateAsync({ projectPath: current.projectPath, hash: current.hash })
  if (next.trust !== 'trusted') {
    // The files changed while the dialog was open; show the new commands instead.
    trustDialog.state = next
    changed.value = true
    return
  }
  const after = trustDialog.onTrusted
  close()
  after?.()
}
</script>

<template>
  <Dialog :open="trustDialog.open" @update:open="(open) => { if (!open) close() }">
    <DialogContent class="w-[680px] max-w-[92vw]">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <ShieldCheck class="size-4" />
          {{ t('projectActions.trust.title', { project: projectName }) }}
        </DialogTitle>
        <DialogDescription>{{ t('projectActions.trust.description') }}</DialogDescription>
      </DialogHeader>

      <p v-if="changed" class="flex items-center gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300" role="alert">
        <TriangleAlert class="size-3.5 shrink-0" />
        {{ t('projectActions.trust.changedWhileOpen') }}
      </p>

      <ul v-if="state" class="max-h-[50vh] space-y-2 overflow-y-auto py-1" :aria-label="t('projectActions.trust.listLabel')">
        <li v-for="action in state.actions" :key="action.id" class="rounded-md border border-border p-2.5 text-xs">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-medium text-sm">{{ actionLabel(action) }}</span>
            <code class="text-muted-foreground">{{ action.id }}</code>
            <span class="rounded bg-muted px-1.5 py-0.5">{{ t(`projectActions.kind.${action.kind}`) }}</span>
            <span v-if="action.source === 'local'" class="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
              {{ t('projectActions.trust.localOverride') }}
            </span>
            <span v-for="event in action.on" :key="event" class="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
              {{ t('projectActions.trust.runsOn', { event }) }}
            </span>
          </div>
          <pre class="mt-1.5 whitespace-pre-wrap break-all rounded bg-code px-2 py-1.5 font-mono text-code-foreground">{{ action.command }}</pre>
          <dl class="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
            <template v-if="action.platformOverride">
              <dt>{{ t('projectActions.field.platform') }}</dt><dd>{{ action.platformOverride }}</dd>
            </template>
            <template v-if="action.cwd">
              <dt>{{ t('projectActions.field.cwd') }}</dt><dd class="font-mono">{{ action.cwd }}</dd>
            </template>
            <template v-if="Object.keys(action.env).length">
              <dt>{{ t('projectActions.field.env') }}</dt>
              <dd class="font-mono break-all">
                <div v-for="(value, key) in action.env" :key="key">{{ key }}={{ value }}</div>
              </dd>
            </template>
            <template v-if="action.copy.length">
              <dt>{{ t('projectActions.field.copy') }}</dt><dd class="font-mono">{{ action.copy.join(', ') }}</dd>
            </template>
            <template v-if="action.port">
              <dt>{{ t('projectActions.field.port') }}</dt><dd>{{ t('projectActions.trust.portWithOffset', { port: action.port }) }}</dd>
            </template>
          </dl>
        </li>
        <li v-for="recipe in state.environments" :key="`environment:${recipe.id}`" class="rounded-md border border-border p-2.5 text-xs">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-medium text-sm">{{ recipe.label ?? recipe.id }}</span>
            <code class="text-muted-foreground">{{ recipe.id }}</code>
            <span class="rounded bg-muted px-1.5 py-0.5">{{ t('projectActions.trust.environmentRecipe') }}</span>
            <span v-if="recipe.source === 'local'" class="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
              {{ t('projectActions.trust.localOverride') }}
            </span>
            <span v-if="recipe.idleSuspendMinutes" class="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
              {{ t('environments.idleSuspend', { minutes: recipe.idleSuspendMinutes }) }}
            </span>
          </div>
          <dl class="mt-1.5 space-y-1.5">
            <div v-for="(command, name) in recipe.commands" :key="name">
              <dt class="font-mono text-muted-foreground">{{ name }}</dt>
              <dd><pre class="whitespace-pre-wrap break-all rounded bg-code px-2 py-1.5 font-mono text-code-foreground">{{ command?.command }}</pre></dd>
            </div>
          </dl>
          <dl v-if="Object.keys(recipe.env).length" class="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 text-muted-foreground">
            <dt>{{ t('projectActions.field.env') }}</dt>
            <dd class="font-mono break-all"><div v-for="(value, key) in recipe.env" :key="key">{{ key }}={{ value }}</div></dd>
          </dl>
        </li>
      </ul>

      <p v-if="state?.issues.length" class="text-xs text-destructive">{{ t('projectActions.trust.hasIssues') }}</p>

      <DialogFooter>
        <Button variant="outline" @click="close">{{ t('projectActions.trust.notNow') }}</Button>
        <Button :disabled="!state?.hash || trust.isPending.value" @click="confirm">
          {{ trustDialog.onTrusted ? t('projectActions.trust.trustAndRun') : t('projectActions.trust.trust') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
