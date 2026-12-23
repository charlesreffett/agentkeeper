import type { TranscriptEvent } from '@shared/ipc-contract'
import { composeHistory, recentHistory, visibleText } from '@shared/transcript-history'

export function forkPrompt(events: TranscriptEvent[]) {
  const { recent, omitted } = recentHistory(events)
  if (!recent) return ''
  const objective = events.find(event => event.role === 'user' && visibleText(event))
  return composeHistory(objective ? visibleText(objective) : '', recent, { omitted }) + '\n'
}

export function exportConversation(events: TranscriptEvent[]) {
  return events.flatMap(event => {
    const text = visibleText(event)
    return text ? ['## ' + event.role + '\n\n' + text] : []
  }).join('\n\n')
}
