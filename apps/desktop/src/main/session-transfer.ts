import type { HarnessSessionOptions } from '@agentkeeper/core'
import type { Agent, Session } from '../shared/ipc-contract'
import { historyPrefix, readAgentEvents } from '../shared/transcript-history'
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
        const events = await readAgentEvents(agent, session.worktreePath ?? session.projectPath, readSession)
        const prefix = historyPrefix(events, session.initialPrompt)
        const raw = turn.message.content
        const content = Array.isArray(raw) ? [{ type: 'text', text: prefix }, ...raw] : prefix + raw
        yield { ...turn, message: { ...turn.message, content } }
      }
    },
  }
}
