import {speakable} from '../shared/speakable'
import type { ContentBlock, TranscriptEvent } from '../shared/ipc-contract'
import type { Translate } from '../shared/i18n/messages'
import { activityGroupLabel, activityLabel, describeActivity, describeToolCall, groupTranscript } from '../shared/transcript-grouping'

export interface MobileActivityItem {
  label: string
  failed: boolean
}

/** One entry of the companion's conversation view: prose (`message`) or a
 *  collapsed run of tool calls (`activity`). `uuid` is the pagination cursor. */
export interface MobileTimelineEntry {
  speakable?:string[]
  uuid: string
  sessionId: string
  agentLocalId: string
  message?: { type: 'user' | 'assistant'; message: { role: 'user' | 'assistant'; content: string } }
  activity?: { label: string; failed: boolean; items: MobileActivityItem[] }
}

function proseText(blocks: ContentBlock[]): string {
  return blocks
    .map((b) => (b.type === 'text' ? b.text : ''))
    .filter((s) => s.trim())
    .join('\n')
}

export function buildMobileTimeline(t: Translate, events: TranscriptEvent[], sessionId: string, agentLocalId: string): MobileTimelineEntry[] {
  const out: MobileTimelineEntry[] = []
  // One transcript event can yield prose in several phases (text, tools, text);
  // suffixes keep every entry's cursor unique.
  const seen = new Map<string, number>()
  const cursor = (uuid: string) => {
    const n = seen.get(uuid) ?? 0
    seen.set(uuid, n + 1)
    return n === 0 ? uuid : `${uuid}#${n}`
  }
  const prose = (event: TranscriptEvent, blocks: ContentBlock[]) => {
    const content = proseText(blocks)
    if (!content) return
    const role = event.role === 'user' || event.kind === 'user' ? 'user' : 'assistant'
    out.push({
      ...(role === 'assistant' ? { speakable: speakable({ ...event, content: blocks }) } : {}),
      uuid: cursor(event.uuid),
      sessionId,
      agentLocalId,
      message: { type: role, message: { role, content } },
    })
  }

  for (const item of groupTranscript(events.filter((e) => !e.isSidechain))) {
    if (item.type === 'event') {
      if (item.event.kind === 'user' || item.event.kind === 'assistant') prose(item.event, item.event.content)
      continue
    }
    for (const phase of item.turn.phases) {
      let run: { event: TranscriptEvent; blocks: ContentBlock[] } | null = null
      for (const entry of phase.narrative) {
        if (entry.block.type !== 'text') continue
        if (run && run.event === entry.event) run.blocks.push(entry.block)
        else {
          if (run) prose(run.event, run.blocks)
          run = { event: entry.event, blocks: [entry.block] }
        }
      }
      if (run) prose(run.event, run.blocks)
      for (const group of phase.groups) {
        const items = group.items.map((activity) => {
          const d = describeActivity(t, activity)
          return { label: activityLabel(t, d.verb, d.detail), failed: activity.result?.is_error === true }
        })
        out.push({
          uuid: `activity:${group.id}`,
          sessionId,
          agentLocalId,
          activity: { label: activityGroupLabel(t, group), failed: items.some((i) => i.failed), items },
        })
      }
    }
    if (item.turn.finalEvent) prose(item.turn.finalEvent, item.turn.finalEvent.content)
  }
  return out
}

/** A subagent's own words. The phone has no separate place for them, so they would
 *  read as the main agent's. */
export function isSubagentProse(message: unknown): boolean {
  const m = message as { parent_tool_use_id?: unknown; message?: { content?: unknown } } | null
  if (!m?.parent_tool_use_id) return false
  const content = m.message?.content
  return !Array.isArray(content) || !content.some((block) => block?.type === 'tool_use' || block?.type === 'tool_result')
}

/** What the phone adds to a live message: text to read aloud, and a label for a
 *  tool call, which carries no prose of its own. */
export function liveExtras(t: Translate, message: unknown): { speakable: string[]; activity: string | null } {
  const m = message as { type?: unknown; parent_tool_use_id?: unknown; message?: { content?: unknown } } | null
  const content = m?.message?.content
  const spoken = m?.type === 'assistant' && !m.parent_tool_use_id && Array.isArray(content)
  return { speakable: spoken ? speakable({ kind: 'assistant', content }) : [], activity: liveActivityLabel(t, message) }
}

/** Present-tense label for the newest tool call in a live SDK message, or null
 *  when the message carries none. */
export function liveActivityLabel(t: Translate, message: unknown): string | null {
  const m = message as { type?: unknown; message?: { content?: unknown } } | null
  if (m?.type !== 'assistant' || !Array.isArray(m.message?.content)) return null
  const calls = (m.message.content as ContentBlock[]).filter(
    (b): b is Extract<ContentBlock, { type: 'tool_use' }> => b?.type === 'tool_use' && typeof b.name === 'string',
  )
  const last = calls[calls.length - 1]
  if (!last) return null
  const d = describeToolCall(t, { ...last, input: last.input ?? {} })
  return activityLabel(t, d.runningVerb, d.detail)
}
