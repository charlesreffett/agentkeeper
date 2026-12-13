<script setup lang="ts">
import { computed } from 'vue'
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { isMacPlatform, shortcutKeys } from '@/lib/shortcutKeys'

export interface HintRow {
  label: string
  shortcut?: string
}

// Must sit INSIDE a Popover/DropdownMenu `as-child` trigger, never around it:
// TooltipRoot provides its own Popper context, which would shadow the menu's
// and steal its anchor, leaving the menu content positioned offscreen. Attrs
// are forwarded to the trigger so the outer `as-child` props reach the element.
defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  label?: string
  shortcut?: string
  /** Extra rows, e.g. an alternate action with its own shortcut. */
  rows?: HintRow[]
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  disabled?: boolean
}>(), {
  side: 'top',
  align: 'center',
})

const allRows = computed<{ label: string; keys: string[] }[]>(() =>
  [
    ...(props.label ? [{ label: props.label, shortcut: props.shortcut }] : []),
    ...(props.rows ?? []),
  ].map((row) => ({
    label: row.label,
    keys: row.shortcut ? shortcutKeys(row.shortcut, isMacPlatform) : [],
  })),
)
</script>

<template>
  <TooltipRoot
    :delay-duration="400"
    :disabled="disabled || allRows.length === 0"
    ignore-non-keyboard-focus
  >
    <TooltipTrigger as-child v-bind="$attrs">
      <slot />
    </TooltipTrigger>
    <TooltipPortal>
      <TooltipContent
        :side="side"
        :align="align"
        :side-offset="6"
        :collision-padding="8"
        class="z-50 flex select-none flex-col gap-1 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-md animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
      >
        <div v-for="row in allRows" :key="row.label" class="flex items-center justify-between gap-3">
          <span>{{ row.label }}</span>
          <span v-if="row.keys.length" class="flex items-center gap-0.5">
            <kbd
              v-for="key in row.keys"
              :key="key"
              class="min-w-[1.125rem] rounded-[4px] bg-background/15 px-1 text-center font-sans text-[10px] leading-4 text-background/75"
            >{{ key }}</kbd>
          </span>
        </div>
      </TooltipContent>
    </TooltipPortal>
  </TooltipRoot>
</template>
