import { ref, watch } from 'vue'
import type { ContentBlock } from '@shared/ipc-contract'
import { fetchOutput } from '@/lib/transcriptPages'
import { toolResultText } from '@/lib/toolResultText'
import { t } from '@/i18n'

type Result = Extract<ContentBlock, { type: 'tool_result' }>

export function useToolOutput(block: () => Result | undefined, open: () => boolean) {
  const output = ref('')
  watch([block, open], async ([result, expanded], _, cleanup) => {
    let current = true
    cleanup(() => { current = false })
    output.value = result ? toolResultText(result) : ''
    if (!expanded || !result?.deferred) return
    output.value = t('shell.agent.loading')
    try {
      const full = await fetchOutput(result)
      if (current) output.value = toolResultText(full)
    } catch {
      if (current) output.value = t('sessions.search.historyError')
    }
  }, { immediate: true })
  return output
}
