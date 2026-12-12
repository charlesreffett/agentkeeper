import type { HarnessSessionOptions } from '@agentkeeper/core'
import type { Agent, Session } from '../shared/ipc-contract'
import { historyPrefix, readAgentEvents } from '../shared/transcript-history'
import { imageBlocks, imageIds, readContext } from './context-store'
import { readSession } from './sessions'

type Queue = NonNullable<HarnessSessionOptions['messageQueue']>

// A harness may open a new iterator for every turn. Share the prefix across
// iterators, and leave the original inputs untouched for replay and display.
export function withHistory(input: Queue, agent: Agent, session: Session): Queue {
  let first = true
  return {
    async *[Symbol.asyncIterator]() {
      for await (const turn of input) {
        if (!first) {
          yield turn
          continue
        }
        first = false
        const pending = readContext(agent.localId, 'pending')
        const prefix = pending?.prefix ?? historyPrefix(
          await readAgentEvents(agent, session.worktreePath ?? session.projectPath, readSession), session.initialPrompt)
        const raw = turn.message.content
        const existing = imageIds(raw)
        const images = pending ? imageBlocks(agent.localId, pending.images.filter(id => !existing.includes(id))) : []
        // Preserve the original recovery payload for a later retry on a
        // vision-capable harness. Only the approved outgoing copy is filtered.
        const blocks = Array.isArray(raw)
          ? raw.filter(block => !imageIds([block]).some(key => pending?.descriptions?.includes(key)))
          : [{ type: 'text', text: raw }]
        const content = Array.isArray(raw) || images.length
          ? [{ type: 'text', text: prefix }, ...images, ...blocks]
          : prefix + raw
        yield { ...turn, message: { ...turn.message, content } }
      }
    },
  }
}
