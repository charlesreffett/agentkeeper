<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PopoverPortal } from 'reka-ui'
import { CircleArrowUp, Loader2 } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { useAppUpdates, useHarnessUpdates } from '@/composables/useUpdates'

const router = useRouter()
const open = ref(false)
const { state: app, download, install } = useAppUpdates()
const { outdated, updatable, busy, update } = useHarnessUpdates()

const appPending = computed(() => ['available', 'downloading', 'downloaded'].includes(app.value?.status ?? ''))
const count = computed(() => outdated.value.length + (appPending.value ? 1 : 0))
const updating = computed(() => busy.value.length > 0 || app.value?.status === 'downloading')
const visible = computed(() => count.value > 0 || updating.value)

const label = computed(() => {
  if (busy.value.length) return `Updating ${busy.value[0]!.harnessName}…`
  if (app.value?.status === 'downloading') return `Downloading ${app.value.progressPercent ?? 0}%`
  if (app.value?.status === 'downloaded' && count.value === 1) return 'Restart to update'
  return count.value === 1 ? '1 update' : `${count.value} updates`
})

function reviewInSettings() {
  open.value = false
  void router.push('/settings/updates')
}
</script>

<template>
  <SidebarMenuItem v-if="visible">
    <Popover v-model:open="open">
      <PopoverTrigger as-child>
        <SidebarMenuButton size="sm" :tooltip="label" :aria-label="label" class="text-primary hover:text-primary">
          <span class="relative flex w-8 shrink-0 items-center justify-center">
            <Loader2 v-if="updating" class="size-5 animate-spin" />
            <CircleArrowUp v-else class="size-5" />
          </span>
          <span class="flex-1 truncate">{{ label }}</span>
        </SidebarMenuButton>
      </PopoverTrigger>
      <!-- Keep the panel above the composer and its project picker stacking context. -->
      <PopoverPortal>
        <PopoverContent side="right" align="end" class="w-80 p-0">
          <div class="border-b px-3 py-2">
            <p class="text-sm font-medium">Updates</p>
            <p class="text-xs text-muted-foreground">Running turns finish on the version they started with.</p>
          </div>
          <ul class="divide-y">
            <li v-if="appPending && app" class="flex items-center gap-3 px-3 py-2.5">
              <div class="min-w-0 flex-1">
                <p class="text-sm">AgentKeeper</p>
                <p class="text-xs tabular-nums text-muted-foreground">{{ app.currentVersion }} → {{ app.availableVersion }}</p>
              </div>
              <Button v-if="app.status === 'available'" size="sm" variant="outline" @click="download">Download</Button>
              <Button v-else-if="app.status === 'downloaded'" size="sm" @click="install">Restart</Button>
              <span v-else class="text-xs tabular-nums text-muted-foreground">{{ app.progressPercent ?? 0 }}%</span>
            </li>
            <li v-for="h in outdated" :key="h.harnessId" class="flex items-center gap-3 px-3 py-2.5">
              <div class="min-w-0 flex-1">
                <p class="text-sm">{{ h.harnessName }}</p>
                <p class="text-xs tabular-nums text-muted-foreground">{{ h.currentVersion }} → {{ h.latestVersion }}</p>
              </div>
              <Button v-if="h.canUpdate" size="sm" variant="outline" :disabled="h.activity !== 'idle'" @click="update([h.harnessId])">
                {{ h.activity === 'updating' ? 'Updating…' : 'Update' }}
              </Button>
              <Button v-else size="sm" variant="ghost" @click="reviewInSettings">How to</Button>
            </li>
            <li v-for="h in busy.filter((b) => b.status !== 'outdated')" :key="`busy-${h.harnessId}`" class="flex items-center gap-3 px-3 py-2.5">
              <p class="min-w-0 flex-1 text-sm">{{ h.harnessName }}</p>
              <span class="text-xs text-muted-foreground">Updating…</span>
            </li>
          </ul>
          <div class="flex items-center justify-between gap-2 border-t px-3 py-2">
            <Button size="sm" variant="ghost" @click="reviewInSettings">Settings</Button>
            <Button v-if="updatable.length > 1" size="sm" :disabled="busy.length > 0" @click="update(updatable.map((h) => h.harnessId))">Update all</Button>
          </div>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  </SidebarMenuItem>
</template>
