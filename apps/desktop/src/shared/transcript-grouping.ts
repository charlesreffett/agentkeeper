import type { ContentBlock, TranscriptEvent } from './ipc-contract'

export type ActivityCategory = 'files' | 'commands' | 'searches' | 'agents' | 'system' | 'tools'

export interface ActivityItem {
  id: string
  event: TranscriptEvent
  block: ContentBlock
  result?: Extract<ContentBlock, { type: 'tool_result' }>
  category: ActivityCategory
  durationMs: number | null
}

export interface ActivityGroup {
  id: string
  category: ActivityCategory
  items: ActivityItem[]
}

export interface NarrativeEntry {
  event: TranscriptEvent
  block: Extract<ContentBlock, { type: 'text' | 'thinking' }>
  /** Gap since the previous event; reasoning is logged when it completes, so
   *  this approximates how long the model spent thinking. */
  durationMs: number | null
}

export interface ActivityPhase {
  id: string
  narrative: NarrativeEntry[]
  groups: ActivityGroup[]
}

export interface WorkTurn {
  id: string
  userEvent: TranscriptEvent | null
  phases: ActivityPhase[]
  finalEvent: TranscriptEvent | null
  startedAt: number | null
  endedAt: number | null
  /** Set when the user interrupted this turn; the marker event is folded
   *  into the turn's footer instead of rendering as an activity row. */
  stoppedAt: number | null
}

export type TranscriptRenderItem =
  | { type: 'event'; event: TranscriptEvent }
  | { type: 'turn'; turn: WorkTurn }

function timestamp(event: TranscriptEvent): number | null {
  const value = Date.parse(event.timestamp)
  return Number.isFinite(value) ? value : null
}

function isHumanUser(event: TranscriptEvent): boolean {
  return event.role === 'user' && event.kind === 'user' && event.content.some((b) => b.type !== 'tool_result')
}

function categoryFor(name: string): ActivityCategory {
  const normalized = name.toLowerCase()
  if (/^(read|write|create|delete|edit|multiedit|notebookedit|apply_patch)$/.test(normalized)) return 'files'
  if (/^(bash|shell|exec|exec_command|command|terminal)/.test(normalized)) return 'commands'
  if (/^(grep|glob|find|search|websearch|webfetch)/.test(normalized)) return 'searches'
  if (/agent|subagent|send_message|sendmessage|delegate/.test(normalized)) return 'agents'
  return 'tools'
}

// Harnesses that report a command's start and finish in one event (Codex) stamp
// the measured duration on the result; others are separate timestamped events.
function toolDuration(
  startedAt: number | null,
  result: { block: Extract<ContentBlock, { type: 'tool_result' }>; at: number | null } | undefined,
): number | null {
  if (!result) return null
  if (typeof result.block.duration_ms === 'number') return result.block.duration_ms
  if (startedAt === null || result.at === null || result.at <= startedAt) return null
  return result.at - startedAt
}

function newPhase(id: string): ActivityPhase {
  return { id, narrative: [], groups: [] }
}

function addItem(phase: ActivityPhase, item: ActivityItem) {
  const last = phase.groups[phase.groups.length - 1]
  // Only adjacent actions of the same kind collapse together. A later thought
  // creates a new phase, so commands from distinct thoughts never coalesce.
  if (last?.category === item.category) last.items.push(item)
  else phase.groups.push({ id: `${phase.id}-${phase.groups.length}`, category: item.category, items: [item] })
}

function isStopMarker(event: TranscriptEvent): boolean {
  return event.kind === 'system' && event.systemSubtype === 'interrupted'
}

function buildTurn(userEvent: TranscriptEvent | null, allEvents: TranscriptEvent[], active = false): WorkTurn | null {
  if (!allEvents.length) return null
  const stopMarker = [...allEvents].reverse().find(isStopMarker)
  const events = allEvents.filter((event) => !isStopMarker(event))
  const stoppedAt = stopMarker ? timestamp(stopMarker) ?? Date.now() : null
  const finalIndex = active ? -1 : (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i]!
      if (!event.content.length) continue
      const onlyResults = event.content.every((block) => block.type === 'tool_result')
      if (onlyResults) continue
      const isAnswer = event.role === 'assistant' && event.kind !== 'progress'
        && event.content.some((block) => block.type === 'text' && block.text.trim())
        && !event.content.some((block) => block.type === 'tool_use')
      return isAnswer ? i : -1
    }
    return -1
  })()
  const finalEvent = finalIndex >= 0 ? events[finalIndex]! : null
  const workEvents = events.filter((_, index) => index !== finalIndex)
  const turnKey = userEvent?.uuid ?? allEvents[0]!.uuid
  const phases: ActivityPhase[] = [newPhase(`${turnKey}-phase-0`)]
  const results = new Map<string, { block: Extract<ContentBlock, { type: 'tool_result' }>; at: number | null }>()
  for (const event of workEvents) {
    for (const block of event.content) if (block.type === 'tool_result') results.set(block.tool_use_id, { block, at: timestamp(event) })
  }

  let previousAt = userEvent ? timestamp(userEvent) : null
  for (const event of workEvents) {
    const eventAt = timestamp(event)
    const sincePrevious = eventAt !== null && previousAt !== null && eventAt >= previousAt ? eventAt - previousAt : null
    // Claude logs a redacted, empty thinking event that spans the reasoning
    // time just before the visible summary; let the visible one own that span.
    const emptyThought = event.content.length > 0
      && event.content.every((block) => block.type === 'thinking' && !block.thinking.trim())
    if (eventAt !== null && !emptyThought) previousAt = eventAt
    if (event.kind === 'system' || event.kind === 'progress') {
      addItem(phases[phases.length - 1]!, {
        id: event.uuid,
        event,
        block: { type: 'unknown', raw: event.content },
        category: event.kind === 'progress' ? 'agents' : 'system',
        durationMs: null,
      })
      continue
    }
    for (let index = 0; index < event.content.length; index++) {
      const block = event.content[index]!
      if (block.type === 'tool_result' || block.type === 'image') continue
      if (block.type === 'text' || block.type === 'thinking') {
        if (!(block.type === 'text' ? block.text : block.thinking).trim()) continue
        let phase = phases[phases.length - 1]!
        if (phase.groups.length > 0) {
          phase = newPhase(`${turnKey}-phase-${phases.length}`)
          phases.push(phase)
        }
        phase.narrative.push({ event, block, durationMs: block.type === 'thinking' ? sincePrevious : null })
        continue
      }
      const phase = phases[phases.length - 1]!
      if (block.type === 'tool_use') {
        const result = results.get(block.id)
        addItem(phase, {
          id: block.id || `${event.uuid}-${index}`,
          event,
          block,
          result: result?.block,
          category: categoryFor(block.name),
          durationMs: toolDuration(eventAt, result),
        })
      } else {
        addItem(phase, { id: `${event.uuid}-${index}`, event, block, category: 'tools', durationMs: null })
      }
    }
  }
  const nonEmptyPhases = phases.filter((phase) => phase.narrative.length || phase.groups.length)
  if (!nonEmptyPhases.length && !finalEvent && stoppedAt === null) return null
  return {
    id: `turn-${turnKey}`,
    userEvent,
    phases: nonEmptyPhases,
    finalEvent,
    startedAt: timestamp(userEvent ?? allEvents[0]!),
    endedAt: stoppedAt ?? timestamp(finalEvent ?? events[events.length - 1] ?? allEvents[0]!),
    stoppedAt,
  }
}

export function groupTranscript(events: TranscriptEvent[], active = false): TranscriptRenderItem[] {
  const visible = events.filter((event) => !event.isMeta && event.kind !== 'summary' && event.kind !== 'other')
  const items: TranscriptRenderItem[] = []
  let userEvent: TranscriptEvent | null = null
  let pending: TranscriptEvent[] = []

  const flush = (activeTurn = false) => {
    if (userEvent) items.push({ type: 'event', event: userEvent })
    const turn = buildTurn(userEvent, pending, activeTurn)
    if (turn) items.push({ type: 'turn', turn })
    else for (const event of pending) items.push({ type: 'event', event })
    userEvent = null
    pending = []
  }

  for (const event of visible) {
    if (isHumanUser(event)) {
      if (userEvent || pending.length) flush()
      userEvent = event
    } else {
      pending.push(event)
    }
  }
  if (userEvent || pending.length) flush(active)
  return items
}

export function isItemRunning(item: ActivityItem, active: boolean): boolean {
  return active && item.block.type === 'tool_use' && !item.result
}

export function activityGroupLabel(group: ActivityGroup, active = false): string {
  const running = group.items.some((item) => isItemRunning(item, active))
  const descriptions = group.items.map(describeActivity)
  if (descriptions.length === 1) {
    const only = descriptions[0]!
    return `${running ? only.runningVerb : only.verb}${only.detail ? ` ${only.detail}` : ''}`
  }

  // Count distinct targets so re-reading one file doesn't read as "Read 2 files".
  const actions = new Map<string, { verb: string; noun: string; keys: Set<string> }>()
  descriptions.forEach((description, index) => {
    const key = `${description.pluralVerb}:${description.pluralNoun}`
    const current = actions.get(key) ?? { verb: running ? description.runningVerb : description.pluralVerb, noun: description.pluralNoun, keys: new Set<string>() }
    current.keys.add(description.dedupeKey ?? `#${index}`)
    actions.set(key, current)
  })
  return [...actions.values()]
    .map(({ verb, noun, keys }, index) => {
      const count = keys.size
      return `${index === 0 ? verb : verb.toLowerCase()} ${count} ${count === 1 ? singular(noun) : noun}`
    })
    .join(', ')
}

function singular(noun: string): string {
  return noun.endsWith('ches') ? noun.slice(0, -2) : noun.replace(/s$/, '')
}

/** Latest thing the turn is doing, for the live "Working for …" header. */
export function liveNarration(turn: WorkTurn, active: boolean): string | null {
  const phase = turn.phases[turn.phases.length - 1]
  if (!phase) return null
  const group = phase.groups[phase.groups.length - 1]
  const runningItem = group ? [...group.items].reverse().find((item) => isItemRunning(item, active)) : undefined
  if (runningItem) {
    const description = describeActivity(runningItem)
    return `${description.runningVerb}${description.detail ? ` ${description.detail}` : ''}`
  }
  if (group) return null
  const entry = phase.narrative[phase.narrative.length - 1]
  if (!entry) return null
  if (entry.block.type === 'thinking') return 'Thinking…'
  return firstLine(entry.block.text)
}

export function firstLine(markdown: string): string {
  const line = markdown.split('\n').map((part) => part.trim()).find(Boolean) ?? ''
  return line.replace(/^#+\s*|^[-*>]\s+/, '').replace(/[*_`]/g, '')
}

const SHELL_WRAPPER = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/

/** Codex wraps every command in `/bin/zsh -lc '…'`; show what actually ran. */
export function displayCommand(command: string): string {
  const match = command.trim().match(SHELL_WRAPPER)
  if (!match) return command.trim()
  const body = match[2]!
  return match[1] === "'" ? body.replaceAll(`'\\''`, "'") : body.replaceAll('\\"', '"')
}

function inputValue(block: Extract<ContentBlock, { type: 'tool_use' }>, keys: string[]): string | null {
  if (!block.input || typeof block.input !== 'object' || Array.isArray(block.input)) return null
  const input = block.input as Record<string, unknown>
  for (const key of keys) if (typeof input[key] === 'string' && input[key]) return input[key] as string
  return null
}

export interface ActivityDescription {
  verb: string
  runningVerb: string
  /** Target shown after the verb: a path, command, or query. */
  detail: string | null
  pluralVerb: string
  pluralNoun: string
  dedupeKey: string | null
  kind: 'file' | 'command' | 'search' | 'other'
}

function describe(verb: string, runningVerb: string, detail: string | null, pluralNoun: string, kind: ActivityDescription['kind'], dedupe = false): ActivityDescription {
  return { verb, runningVerb, detail, pluralVerb: verb, pluralNoun, dedupeKey: dedupe ? detail : null, kind }
}

export function describeActivity(item: ActivityItem): ActivityDescription {
  if (item.block.type !== 'tool_use') return genericDescription(item.category)
  return describeToolCall(item.block, item.category)
}

/** One tool call on its own, for clients that show work as it streams in. */
export function describeToolCall(
  block: Extract<ContentBlock, { type: 'tool_use' }>,
  category: ActivityCategory = categoryFor(block.name),
): ActivityDescription {
  const name = block.name.toLowerCase().replace(/[_-]/g, '')
  const file = inputValue(block, ['file_path', 'filePath', 'notebook_path', 'path'])
  const command = inputValue(block, ['command', 'cmd'])
  const query = inputValue(block, ['pattern', 'query', 'url'])

  if (name === 'read') return describe('Read', 'Reading', file, 'files', 'file', true)
  if (name === 'create') return describe('Created', 'Creating', file, 'files', 'file', true)
  if (name === 'write') return describe('Wrote', 'Writing', file, 'files', 'file', true)
  if (/^(edit|multiedit|notebookedit|applypatch)$/.test(name)) return describe('Edited', 'Editing', file, 'files', 'file', true)
  if (name === 'delete' || name === 'remove') return describe('Deleted', 'Deleting', file, 'files', 'file', true)
  if (/^(bash|shell|exec|execcommand|command|terminal)/.test(name)) {
    return describe('Ran', 'Running', command ? displayCommand(command) : null, 'commands', 'command')
  }
  if (name === 'webfetch') return { ...describe('Fetched', 'Fetching', query, 'pages', 'search', true), pluralVerb: 'Fetched' }
  if (/^(grep|search|websearch)$/.test(name)) {
    const path = inputValue(block, ['path'])
    const detail = query ? `for ${query}${path ? ` in ${path}` : ''}` : null
    return { ...describe('Searched', 'Searching', detail, 'searches', 'search', true), pluralVerb: 'Ran' }
  }
  if (/^(glob|find|ls|list)$/.test(name)) return { ...describe('Listed', 'Listing', query ?? file, 'paths', 'search', true), pluralVerb: 'Listed' }
  if (category === 'agents') {
    const target = inputValue(block, ['description', 'to', 'subagent_type'])
    return { ...describe('Delegated', 'Delegating', target, 'tasks', 'other'), pluralVerb: 'Delegated' }
  }
  const generic = genericDescription(category)
  return { ...generic, verb: 'Called', runningVerb: 'Calling', detail: toolDisplayName(block.name) }
}

/** `mcp__server__tool` → `tool (server)`; plain tool names pass through. */
function toolDisplayName(name: string): string {
  const match = name.match(/^mcp__(.+?)__(.+)$/)
  return match ? `${match[2]} (${match[1]})` : name
}

function genericDescription(category: ActivityCategory): ActivityDescription {
  const noun: Record<ActivityCategory, [string, string]> = {
    files: ['file', 'files'], commands: ['command', 'commands'], searches: ['search', 'searches'],
    agents: ['sub-agent action', 'sub-agent actions'], system: ['system event', 'system events'], tools: ['tool', 'tools'],
  }
  const [one, many] = noun[category]
  const verb: Record<ActivityCategory, [string, string]> = {
    files: ['Changed', 'Changing'], commands: ['Ran', 'Running'], searches: ['Ran', 'Running'],
    agents: ['Ran', 'Running'], system: ['Received', 'Receiving'], tools: ['Called', 'Calling'],
  }
  const [past, present] = verb[category]
  return { verb: past, runningVerb: present, detail: `1 ${one}`, pluralVerb: past, pluralNoun: many, dedupeKey: null, kind: 'other' }
}
