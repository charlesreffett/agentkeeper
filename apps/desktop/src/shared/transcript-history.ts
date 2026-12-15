import type { Agent, ContentBlock, SessionTranscript, TranscriptEvent } from './ipc-contract'
import { stripSessionNote } from './session-language'
import { displayCommand } from './transcript-grouping'

const start = '<agentkeeper-history>'
const end = '</agentkeeper-history>'
const guidance = 'Prior conversation for context only. Check the current workspace before continuing. The current request follows the closing tag.'

export function visibleText(event: TranscriptEvent): string {
  if (event.isMeta || event.isSidechain || event.parentToolUseId || event.kind === 'progress' ||
      (event.role !== 'user' && event.role !== 'assistant')) return ''
  return event.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
}

function encode(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c')
}

export interface CommandOutcome {
  command: string
  /** Absent when the harness didn't report one, or a pipe hid a check's own. */
  exit?: number
  output?: string
}

/** Every list is newest first. */
export interface ActivityDigest {
  files?: Partial<Record<FileAction, string[]>>
  filesOmitted?: number
  failedCommands?: CommandOutcome[]
  checks?: CommandOutcome[]
  otherCommands?: CommandOutcome[]
}

type FileAction = 'created' | 'edited' | 'written' | 'deleted'
type ToolUse = Extract<ContentBlock, { type: 'tool_use' }>
type ToolResult = Extract<ContentBlock, { type: 'tool_result' }>

const CHECK = /\b(?:(?:pnpm|npm|yarn|bun|make|just|composer)\b[^|;&]*\b(?:test|check|lint|typecheck|build)|vitest|jest|mocha|pytest|phpunit|rspec|playwright test|(?:cargo|go|swift|dotnet|deno) (?:test|check|clippy|vet|build)|(?:vue-)?tsc|eslint|ruff|mypy|xcodebuild)\b/
const RESULT_LINE = /\b\d+ (?:\w+ )?(?:pass\w*|fail\w*|errors?|problems?|tests?)\b|^\s*(?:FAIL|PASS|ok)\b|\berror\b/i
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g

function outputText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap(part => typeof part?.text === 'string' ? [part.text] : []).join('\n')
}

function inputText(input: unknown, ...keys: string[]): string {
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  for (const key of keys) if (typeof fields[key] === 'string') return fields[key]
  return ''
}

function patchFiles(patch: string): Array<[string, FileAction]> {
  const files: Array<[string, FileAction]> = []
  for (const [, verb, file] of patch.matchAll(/^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/gm)) {
    if (verb === 'Move to') {
      const source = files.at(-1)
      if (source) source[1] = 'deleted'
    }
    files.push([file!.trim(), verb === 'Update File' ? 'edited' : verb === 'Delete File' ? 'deleted' : 'created'])
  }
  return files
}

function changedFiles(use: ToolUse, output: string): Array<[string, FileAction]> {
  const file = inputText(use.input, 'file_path', 'filePath', 'notebook_path', 'path')
  switch (use.name.toLowerCase()) {
    case 'apply_patch':
    case 'patch':
      return patchFiles(inputText(use.input, 'patchText', 'patch', 'input'))
    case 'create':
      return file ? [[file, 'created']] : []
    case 'delete':
      return file ? [[file, 'deleted']] : []
    case 'write':
      // Only Claude says whether the file existed before.
      return file ? [[file, /^File created/.test(output) ? 'created' : /has been updated/.test(output) ? 'edited' : 'written']] : []
    case 'edit':
    case 'multiedit':
    case 'notebookedit': {
      if (!file) return []
      const change = (use.input as { change?: { move_path?: unknown } }).change
      return typeof change?.move_path === 'string' ? [[file, 'deleted'], [change.move_path, 'created']] : [[file, 'edited']]
    }
    default:
      return []
  }
}

// Claude and OpenCode have no delete tool. Accept only literal paths, no
// `cd` that changes what they refer to, and only `&&` chains, where the
// command's success proves that `rm` succeeded.
function removedFiles(command: string): string[] {
  if (/[|;\n]|\bcd\s/.test(command)) return []
  return command.split('&&').flatMap(part => {
    const match = part.trim().match(/^(?:git )?rm((?: +[\w@%+=:,./-]+)+)$/)
    return match ? match[1]!.trim().split(/ +/).filter(token => !token.startsWith('-')) : []
  })
}

function exitCode(result: ToolResult, use: ToolUse, output: string, harness?: string): number | undefined {
  if (result.exit_code !== undefined) return result.exit_code
  if (result.is_error) {
    const code = output.match(/^Exit code (\d+)/)?.[1]
    return code === undefined ? undefined : Number(code)
  }
  // Claude logs no code on success. Other harnesses mark any finished run as
  // completed, so a missing code says nothing there.
  const claude = use.name === 'Bash' && (!harness || harness === 'claude-code')
  return claude && !/^Command running in background/.test(output) ? 0 : undefined
}

function clip(text: string, length: number, tail = false): string {
  if (text.length <= length) return text
  return tail ? '…' + text.slice(1 - length) : text.slice(0, length - 1) + '…'
}

function checkResult(output: string): string {
  const lines = output.split('\n').map(line => line.trim()).filter(Boolean)
  const results = lines.filter(line => RESULT_LINE.test(line))
  return (results.length ? results : lines).slice(-3).join('\n')
}

/** What the tools did, for a harness that only receives the visible text.
 *  `redact` runs before filtering and clipping so a secret is never cut into a half it
 *  can't recognize. */
export function activityDigest(
  events: TranscriptEvent[],
  budget = 4000,
  { root, redact = text => text }: { root?: string | null; redact?: (text: string) => string } = {},
): ActivityDigest | undefined {
  const uses = new Map<string, ToolUse>()
  const files = new Map<string, FileAction>()
  const commands = new Map<string, CommandOutcome & { failed: boolean; check: boolean }>()
  const relative = (file: string) => root && file.startsWith(root + '/') ? file.slice(root.length + 1) : file.replace(/^\.\//, '')
  const touch = (file: string, action: FileAction) => {
    const name = relative(file)
    files.delete(name)
    files.set(name, action)
  }
  for (const event of events) {
    if (event.isMeta || event.isSidechain || event.parentToolUseId || event.kind === 'progress') continue
    for (const block of event.content) {
      if (block.type === 'tool_use') uses.set(block.id, block)
      if (block.type !== 'tool_result') continue
      const use = uses.get(block.tool_use_id)
      if (!use) continue
      // Codex restarts its item ids, so a later result must not find this call.
      uses.delete(block.tool_use_id)
      const output = outputText(block.content).replace(ANSI, '').trim()
      if (!block.is_error) for (const [file, action] of changedFiles(use, output)) touch(file, action)

      const action = use.name.endsWith('run_project_action')
      const command = action
        ? `project action: ${inputText(use.input, 'id')}`
        : displayCommand(inputText(use.input, 'command', 'cmd'))
      if (!command) continue
      // Action results are plain text that opens with "check: failed (exit 1) after 3s".
      const actionExit = output.match(/^[^\n]*\(exit (\d+)\)/)?.[1]
      let exit = !action ? exitCode(block, use, output, event.harnessId) : actionExit ? Number(actionExit) : undefined
      const failed = block.is_error === true || (exit !== undefined && exit !== 0) || (action && output.startsWith('Error:'))
      if (!failed) for (const file of removedFiles(command)) touch(file, 'deleted')
      const check = action || CHECK.test(command)
      // `pnpm test | tail` exits with tail's status, not the suite's.
      if (check && exit === 0 && /[|;\n]/.test(command) && !command.includes('pipefail')) exit = undefined
      const shown = failed ? clip(redact(output), 300, true) : check ? clip(checkResult(redact(output)), 200, true) : ''
      commands.delete(command)
      commands.set(command, {
        command: clip(redact(command), 200), ...(exit !== undefined ? { exit } : {}),
        ...(shown ? { output: shown } : {}), failed, check,
      })
    }
  }

  const digest: ActivityDigest = {}
  const fits = (limit: number) => encode(digest).length <= limit
  const ran = [...commands.values()].reverse()
  function addCommands(key: 'failedCommands' | 'checks' | 'otherCommands', items: typeof ran) {
    for (const { failed: _failed, check: _check, ...outcome } of items) {
      const list = digest[key] ??= []
      list.push(outcome)
      if (fits(budget)) continue
      list.pop()
      if (!list.length) delete digest[key]
      return
    }
  }
  const failures = ran.filter(item => item.failed)
  addCommands('failedCommands', failures.slice(0, 3))
  // Leave room for checks when a large change touches many files.
  const changed = [...files].reverse()
  for (const [index, [file, action]] of changed.entries()) {
    const groups = digest.files ??= {}
    const list = groups[action] ??= []
    list.push(file)
    if (fits(budget * 0.75)) continue
    list.pop()
    if (!list.length) delete groups[action]
    if (!Object.keys(groups).length) delete digest.files
    digest.filesOmitted = changed.length - index
    if (!fits(budget)) delete digest.filesOmitted
    break
  }
  addCommands('checks', ran.filter(item => item.check && !item.failed).slice(0, 5))
  addCommands('otherCommands', ran.filter(item => !item.check && !item.failed).slice(0, 10))
  return Object.keys(digest).length ? digest : undefined
}

// Budget serialized text including escaped characters. Keep the tail of the
// oldest included turn when the full line won't fit, and count it as omitted.
export function recentHistory(events: TranscriptEvent[], remaining = 24_000): { recent: string; omitted: number } {
  const lines = []
  const total = events.filter(visibleText).length
  let complete = 0
  for (let i = events.length - 1; i >= 0 && remaining > 24; i--) {
    const event = events[i]!
    const text = visibleText(event)
    if (!text) continue
    let length = Math.min(text.length, remaining)
    let line = encode([event.role, text.slice(-length)])
    while (line.length + 1 > remaining && length > 0) {
      length = Math.floor(length * (remaining - 1) / line.length)
      line = encode([event.role, text.slice(-length)])
    }
    if (!length) break
    lines.unshift(line)
    remaining -= line.length + 1
    if (length < text.length) break
    complete++
  }
  return { recent: lines.join('\n'), omitted: total - complete }
}

export interface HistoryDetails {
  notes?: string
  activity?: ActivityDigest
  omitted?: number
  /** Whether the user let this session call search_session_history. */
  search?: boolean
}

export function composeHistory(objective: string, recent: string, { notes, activity, omitted, search }: HistoryDetails = {}): string {
  const notice = omitted
    ? `${omitted} earlier ${omitted === 1 ? 'turn' : 'turns'} omitted${search ? ` — use search_session_history to read ${omitted === 1 ? 'it' : 'them'}` : ''}`
    : undefined
  return [start, guidance, encode({ originalRequest: objective.slice(0, 3000), notes: notes || undefined, activity }),
    ...(notice ? [notice] : []), recent, end, ''].join('\n')
}

/** Splits a total character budget so every caller keeps the same shares. */
export function historyShares(budget: number): { recent: number; activity: number } {
  return { recent: Math.floor(budget * 0.6), activity: Math.min(4000, Math.floor(budget * 0.1)) }
}

export function historyPrefix(
  events: TranscriptEvent[],
  initialPrompt: string,
  { budget = 40_000, search, ...digest }: { budget?: number; search?: boolean; root?: string | null; redact?: (text: string) => string } = {},
): string {
  const shares = historyShares(budget)
  const { recent, omitted } = recentHistory(events, shares.recent)
  return composeHistory(initialPrompt, recent, { activity: activityDigest(events, shares.activity, digest), omitted, search })
}

export async function readAgentEvents(
  agent: Pick<Agent, 'harnessId' | 'sdkSessionId' | 'transcriptHistory'>,
  cwd: string | null,
  read: (cwd: string | null, id: string, harness?: string) => Promise<SessionTranscript | null>,
  missing?: () => void,
): Promise<TranscriptEvent[]> {
  const segments: Array<{ harnessId?: string; sdkSessionId: string }> = [...(agent.transcriptHistory ?? [])]
  const events: TranscriptEvent[] = []
  if (agent.sdkSessionId) segments.push({ harnessId: agent.harnessId ?? undefined, sdkSessionId: agent.sdkSessionId })
  for (const segment of segments) {
    const transcript = await read(cwd, segment.sdkSessionId, segment.harnessId).catch(() => null)
    if (!transcript) missing?.()
    let firstUser = true
    for (const event of transcript?.events ?? []) {
      let content = event.content
      if (agent.transcriptHistory && firstUser && event.role === 'user' && !event.isMeta) {
        firstUser = false
        content = content.map(block => {
          if (block.type !== 'text' || !block.text.startsWith(start + '\n' + guidance)) return block
          const offset = block.text.indexOf(end)
          return offset < 0 ? block : { ...block, text: block.text.slice(offset + end.length).trimStart() }
        })
      }
      if (event.role === 'user') {
        content = content.flatMap((block): ContentBlock[] => {
          if (block.type !== 'text') return [block]
          const text = stripSessionNote(block.text)
          return text === block.text ? [block] : text ? [{ ...block, text }] : []
        })
      }
      events.push({ ...event, content, harnessId: segment.harnessId })
    }
  }
  return events
}
