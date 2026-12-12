<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import type { HarnessInstallSource, HarnessVersionState } from '@shared/ipc-contract'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Copy } from '@/components/icons/app-icons'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { useAppUpdates, useHarnessUpdates } from '@/composables/useUpdates'
import { useSettingsQuery } from '@/composables/useSettingsQuery'

const { state: update, check: checkApp, download, install } = useAppUpdates()
const { snapshot, harnesses, updatable, busy, check, update: updateHarnesses } = useHarnessUpdates()
const { saveSettings } = useSettingsQuery()

const SOURCE_LABELS: Record<HarnessInstallSource, string> = {
  self: 'Native installer',
  npm: 'npm global',
  pnpm: 'pnpm global',
  bun: 'Bun global',
  homebrew: 'Homebrew',
  unknown: 'Unrecognized install',
}

const lastChecked = computed(() => {
  const times = harnesses.value.map((h) => h.checkedAt).filter((t): t is number => t !== null)
  return times.length ? new Date(Math.max(...times)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null
})
const checking = computed(() => check.isPending.value || harnesses.value.some((h) => h.activity === 'checking'))

function statusText(h: HarnessVersionState): string {
  if (h.status === 'missing') return 'Not installed'
  if (h.status === 'outdated') return `${h.latestVersion} available`
  if (h.status === 'current') return 'Up to date'
  if (h.checkError) return `Couldn’t check for updates: ${h.checkError}`
  if (h.canUpdate && h.source === 'self' && h.checkedAt) return 'No release feed; its updater checks when run'
  return snapshot.value?.autoCheck ? 'Not checked yet' : 'Automatic checks are off'
}

function dotClass(h: HarnessVersionState): string {
  if (h.status === 'outdated') return 'bg-primary'
  if (h.status === 'current') return 'bg-success'
  return 'bg-muted-foreground/40'
}

async function copy(command: string) {
  await navigator.clipboard.writeText(command)
  toast.success('Command copied')
}

function setAutoCheck(value: boolean) {
  void saveSettings({ harnessUpdateChecks: value })
}
</script>

<template>
  <SettingsPage title="Updates" description="Keep AgentKeeper and the harness CLIs it drives current.">
    <section v-if="update" class="space-y-3" aria-labelledby="updates-heading">
      <h2 id="updates-heading" class="text-sm font-semibold">AgentKeeper</h2>
      <div class="flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">Version {{ update.currentVersion }}</p>
          <p class="mt-1 text-xs text-muted-foreground" role="status" aria-live="polite">
            <template v-if="update.status === 'unsupported'">{{ update.message }}</template>
            <template v-else-if="update.status === 'checking'">Checking for updates…</template>
            <template v-else-if="update.status === 'available'">Version {{ update.availableVersion }} is available.</template>
            <template v-else-if="update.status === 'downloading'">Downloading {{ update.availableVersion }}… {{ update.progressPercent ?? 0 }}%</template>
            <template v-else-if="update.status === 'downloaded'">Version {{ update.availableVersion }} is ready to install.</template>
            <template v-else-if="update.status === 'up-to-date'">AgentKeeper is up to date.</template>
            <template v-else-if="update.status === 'error'">{{ update.message ?? 'Update check failed.' }}</template>
            <template v-else>Updates are checked shortly after startup.</template>
          </p>
        </div>
        <Button v-if="update.status === 'available'" size="sm" @click="download">Download update</Button>
        <Button v-else-if="update.status === 'downloaded'" size="sm" @click="install">Restart and install</Button>
        <Button v-else size="sm" variant="outline" :disabled="update.status === 'checking' || update.status === 'downloading' || update.status === 'unsupported'" @click="checkApp">Check for updates</Button>
      </div>
    </section>

    <section v-if="snapshot" class="space-y-3" aria-labelledby="harness-updates-heading">
      <div class="flex items-end justify-between gap-4">
        <div>
          <h2 id="harness-updates-heading" class="text-sm font-semibold">Harnesses</h2>
          <p class="mt-1 text-xs text-muted-foreground">
            Each CLI updates through whatever installed it. Running turns finish on the version they started with.
          </p>
        </div>
        <div class="flex shrink-0 gap-2">
          <Button v-if="updatable.length > 1" size="sm" :disabled="busy.length > 0" @click="updateHarnesses(updatable.map((h) => h.harnessId))">Update all</Button>
          <Button size="sm" variant="outline" :disabled="checking" @click="check.mutate()">{{ checking ? 'Checking…' : 'Check now' }}</Button>
        </div>
      </div>

      <div class="divide-y rounded-lg border">
        <label class="flex items-center gap-4 px-4 py-3">
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium">Check for harness updates automatically</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">
              Looks up the latest release on the npm registry, Homebrew, or the CLI’s own feed every few hours.
              <template v-if="lastChecked"> Last checked {{ lastChecked }}.</template>
            </span>
          </span>
          <Switch :model-value="snapshot.autoCheck" aria-label="Check for harness updates automatically" @update:model-value="setAutoCheck" />
        </label>

        <div v-for="h in harnesses" :key="h.harnessId" class="space-y-2 px-4 py-3">
          <div class="flex items-center gap-3">
            <span class="size-2 shrink-0 rounded-full" :class="dotClass(h)" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium">
                {{ h.harnessName }}
                <span v-if="h.currentVersion" class="ml-1 font-normal tabular-nums text-muted-foreground">{{ h.currentVersion }}</span>
              </p>
              <p class="mt-0.5 text-xs text-muted-foreground" :class="h.status === 'outdated' && 'text-foreground'" role="status">
                <template v-if="h.status !== 'missing'">{{ SOURCE_LABELS[h.source] }} · </template>{{ statusText(h) }}
              </p>
            </div>
            <Button
              v-if="h.canUpdate && (h.status === 'outdated' || (h.status === 'unknown' && h.source === 'self'))"
              size="sm"
              :variant="h.status === 'outdated' ? 'default' : 'outline'"
              :disabled="h.activity !== 'idle'"
              @click="updateHarnesses([h.harnessId])"
            >
              {{ h.activity === 'updating' ? 'Updating…' : h.status === 'outdated' ? 'Update' : 'Run updater' }}
            </Button>
          </div>

          <div v-if="h.status !== 'missing' && h.updateCommand && !h.canUpdate" class="flex items-center gap-2 pl-5">
            <code class="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">{{ h.updateCommand }}</code>
            <Button size="icon" variant="ghost" class="size-7" :aria-label="`Copy update command for ${h.harnessName}`" @click="copy(h.updateCommand)"><Copy class="size-3.5" /></Button>
          </div>
          <p v-else-if="h.status !== 'missing' && !h.updateCommand && h.binaryPath" class="pl-5 text-xs text-muted-foreground">
            Installed at <span class="font-mono">{{ h.binaryPath }}</span> by a tool AgentKeeper doesn’t recognize. Update it the way you installed it.
          </p>

          <details v-if="h.lastResult?.outcome === 'failed'" class="pl-5 text-xs">
            <summary class="cursor-pointer text-destructive">Last update failed: {{ h.lastResult.message }}</summary>
            <pre v-if="h.lastResult.output" class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 font-mono">{{ h.lastResult.output }}</pre>
          </details>
        </div>
      </div>
    </section>
    <p v-else-if="!update" class="text-sm text-muted-foreground">Loading update information…</p>
  </SettingsPage>
</template>
