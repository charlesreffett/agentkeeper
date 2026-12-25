<script setup lang="ts">
import { LOCAL_RUNTIME_ID, runtimeOf, runtimeRef } from '@shared/runtime-identity'
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { Terminal } from 'xterm'
import { FitAddon } from '@xterm/addon-fit'
import 'xterm/css/xterm.css'
import { useTerminalStore } from '@/stores/terminalStore'
import { useSessionStore } from '@/stores/sessions'
import { useLayoutStore } from '@/stores/layout'
import { isGeneralProject } from '@shared/ipc-contract'
import type { TerminalTab } from '@/stores/terminalStore'

const props = defineProps<{ tab: TerminalTab; active: boolean }>()

const terminalStore = useTerminalStore()
const sessionStore = useSessionStore()
const layoutStore = useLayoutStore()

function terminalTheme() {
  const c = layoutStore.colors
  return {
    background: c['code-background'],
    foreground: c['code-foreground'],
    cursor: c['code-foreground'],
    cursorAccent: c['code-background'],
    selectionBackground: c.accent,
  }
}

function terminalFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace'
}

const container = ref<HTMLDivElement | null>(null)

let xterm: Terminal | null = null
let fitAddon: FitAddon | null = null
let offData: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null

function wireListeners(id: string): void {
  offData = window.agentkeeper.terminal.onData((termId, data) => {
    if (termId === id) xterm?.write(data)
  })
  xterm!.onData(data => {
    window.agentkeeper.terminal.sendInput(id, data)
  })
  resizeObserver = new ResizeObserver(() => {
    fitAddon?.fit()
    if (xterm) window.agentkeeper.terminal.resize(id, xterm.cols, xterm.rows)
  })
  if (container.value) resizeObserver.observe(container.value)
}

onMounted(async () => {
  xterm = new Terminal({
    theme: terminalTheme(),
    fontSize: layoutStore.codeFontSize,
    fontFamily: terminalFont(),
    cursorBlink: true,
  })
  fitAddon = new FitAddon()
  xterm.loadAddon(fitAddon)

  if (container.value) {
    xterm.open(container.value)
    fitAddon.fit()
  }

  if (props.tab.ptyId) {
    const buffered = await window.agentkeeper.terminal.attach(props.tab.ptyId)
    if (buffered) xterm.write(buffered)
    wireListeners(props.tab.ptyId)
  } else {
    const active = sessionStore.currentSession?.worktreePath ?? sessionStore.currentSession?.projectPath
    const cwd = active && !isGeneralProject(active) ? active : runtimeRef(active ? runtimeOf(active) : LOCAL_RUNTIME_ID, '/')
    const id = await window.agentkeeper.terminal.create(cwd)
    terminalStore.setPtyId(props.tab.key, id)
    wireListeners(id)
  }

  if (props.active) {
    await nextTick()
    fitAddon?.fit()
    xterm.focus()
  }
})

watch(() => layoutStore.colors, () => {
  if (!xterm) return
  xterm.options.theme = terminalTheme()
  xterm.options.fontFamily = terminalFont()
  xterm.options.fontSize = layoutStore.codeFontSize
  fitAddon?.fit()
})

watch(() => props.active, async isActive => {
  if (isActive) {
    await nextTick()
    fitAddon?.fit()
    xterm?.focus()
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  offData?.()
  xterm?.dispose()
  // PTY intentionally left running; reattached via tab.ptyId on remount.
})
</script>

<template>
  <div ref="container" class="h-full w-full bg-code p-1 overflow-hidden" />
</template>
