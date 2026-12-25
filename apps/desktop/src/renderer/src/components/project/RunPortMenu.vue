<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { loopbackPort } from '@shared/browser'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'
import { Copy, ExternalLink, MoreHorizontal, X } from '@/components/icons/app-icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useForwardedPorts } from '@/composables/useForwardedPorts'

const props = defineProps<{ url: string; runtimeId: RuntimeId }>()
const { ports, forward, stop } = useForwardedPorts(() => props.runtimeId)

const port = computed(() => loopbackPort(props.url))
const label = computed(() => t('projectActions.port.more', { address: new URL(props.url).host }))
const forwarded = computed(() => ports.value.find((item) => item.port === port.value) ?? null)

function localUrl(localPort: number): string {
  const url = new URL(props.url)
  url.hostname = '127.0.0.1'
  url.port = String(localPort)
  return url.href
}

async function attempt(work: () => Promise<unknown>) {
  try {
    await work()
  } catch (error) {
    toast.error(t('projectActions.port.failed'), { description: error instanceof Error ? error.message : String(error) })
  }
}

const copy = () => attempt(async () => {
  const address = localUrl((await forward.mutateAsync(port.value!)).localPort)
  await navigator.clipboard.writeText(address)
  toast.success(t('projectActions.port.copied', { address }))
})
const openExternal = () => attempt(() => window.agentkeeper.links.openExternal(props.runtimeId, props.url))
</script>

<template>
  <DropdownMenu v-if="port !== null">
    <DropdownMenuTrigger as-child>
      <button type="button" class="rounded p-0.5 hover:bg-muted hover:text-foreground" data-testid="run-port-menu" :title="label" :aria-label="label">
        <MoreHorizontal class="size-3" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuLabel v-if="forwarded" class="max-w-72 text-xs font-normal text-muted-foreground" data-testid="run-port-forwarded">{{ t('projectActions.port.forwarded', { address: `127.0.0.1:${forwarded.localPort}` }) }}</DropdownMenuLabel>
      <DropdownMenuItem @select="openExternal"><ExternalLink class="size-4" />{{ t('shell.browser.openExternal') }}</DropdownMenuItem>
      <DropdownMenuItem data-testid="run-port-copy" @select="copy"><Copy class="size-4" />{{ t('projectActions.port.copy') }}</DropdownMenuItem>
      <DropdownMenuItem v-if="forwarded" data-testid="run-port-stop" @select="attempt(() => stop.mutateAsync(forwarded!.port))"><X class="size-4" />{{ t('projectActions.port.stop') }}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
