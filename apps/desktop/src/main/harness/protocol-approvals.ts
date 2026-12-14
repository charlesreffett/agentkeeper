import path from 'node:path'
import type { HarnessApprovalKind, HarnessApprovalOption, HarnessApprovalRequest } from '@agentkeeper/core'
import { t } from '../translate'
import { textDiff } from './claude-approvals'

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function shownPath(file: string, cwd: string): string {
  return path.isAbsolute(file) ? path.relative(cwd, file) || file : file
}

// Cursor sends no rawInput and renders the command as a markdown code span in
// the title; left wrapped, the policy would read the backticks as substitution.
function titleCommand(title: string): string {
  return /^`[^`]+`$/.test(title) ? title.slice(1, -1) : title
}

function commandText(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.filter((part): part is string => typeof part === 'string').join(' ') || undefined
  return str(value)
}

const ACP_OPTION_SHAPES: Record<string, Pick<HarnessApprovalOption, 'decision' | 'scope'> & { label: () => string }> = {
  allow_once: { decision: 'allow', scope: 'once', label: () => t('harness.approval.allowOnce') },
  // The agent remembers its own "always"; the broker mirrors it for the session.
  allow_always: { decision: 'allow', scope: 'session', label: () => t('harness.approval.allowSession') },
  reject_once: { decision: 'deny', scope: 'once', label: () => t('harness.approval.deny') },
  reject_always: { decision: 'deny', scope: 'always', label: () => t('harness.approval.deny') },
}

/** ACP `session/request_permission` params as a broker request. Option ids are
 *  the agent's own, so the decision's optionId goes straight back. */
export function acpApprovalRequest(params: Record<string, unknown> | undefined, cwd: string): HarnessApprovalRequest | null {
  const toolCall = record(params?.toolCall)
  const rawOptions = Array.isArray(params?.options) ? params.options as unknown[] : []
  const options = rawOptions.flatMap((entry): HarnessApprovalOption[] => {
    const option = record(entry)
    const id = str(option.optionId)
    const shape = ACP_OPTION_SHAPES[str(option.kind) ?? '']
    if (!id || !shape) return []
    return [{ id, label: str(option.name) ?? shape.label(), decision: shape.decision, scope: shape.scope }]
  })
  if (!options.some(option => option.decision === 'allow')) return null
  const input = record(toolCall.rawInput)
  const toolKind = str(toolCall.kind)
  const id = str(toolCall.toolCallId) ?? `acp-${Date.now()}`
  const title = str(toolCall.title) ?? toolKind ?? 'tool' // i18n-ignore: tool id fallback
  const base = { id, title, toolName: toolKind, input, options }
  if (toolKind === 'execute') {
    return { ...base, kind: 'command', command: commandText(input.command) ?? titleCommand(title), cwd: str(input.cwd) ?? cwd }
  }
  if (toolKind === 'edit' || toolKind === 'delete' || toolKind === 'move') {
    const diffs = (Array.isArray(toolCall.content) ? toolCall.content as unknown[] : [])
      .map(record)
      .filter(item => item.type === 'diff' && str(item.path) && typeof item.newText === 'string')
    const first = diffs[0]
    const filePath = str(first?.path) ?? str(input.path) ?? str(input.file_path)
    return {
      ...base,
      kind: 'file-edit',
      ...(filePath ? { filePath, title: shownPath(filePath, cwd) } : {}),
      ...(diffs.length
        ? { diff: diffs.map(item => textDiff(shownPath(item.path as string, cwd), typeof item.oldText === 'string' ? item.oldText : undefined, item.newText as string)).join('\n') }
        : {}),
    }
  }
  if (toolKind === 'switch_mode' && str(input.plan)) return { ...base, kind: 'plan', plan: str(input.plan) }
  const kind: HarnessApprovalKind = toolKind === 'fetch' ? 'network' : 'tool'
  return { ...base, kind }
}

const OPENCODE_EDIT = new Set(['edit', 'write', 'patch', 'multiedit']) // i18n-ignore: tool ids
const OPENCODE_NETWORK = new Set(['webfetch', 'websearch', 'codesearch']) // i18n-ignore: tool ids

export type OpenCodeReply = 'once' | 'always' | 'reject'

/** OpenCode's `permission.asked` (v2) or `permission.updated` (v1) payload as
 *  a broker request. Option ids are OpenCode's reply values. */
export function openCodeApprovalRequest(props: Record<string, unknown>, cwd: string): HarnessApprovalRequest | null {
  const id = str(props.id)
  if (!id) return null
  const permission = str(props.permission) ?? str(props.type) ?? 'tool'
  const patterns = Array.isArray(props.patterns)
    ? (props.patterns as unknown[]).filter((p): p is string => typeof p === 'string')
    : Array.isArray(props.pattern) ? (props.pattern as unknown[]).filter((p): p is string => typeof p === 'string') : str(props.pattern) ? [props.pattern as string] : []
  const metadata = record(props.metadata)
  const options: HarnessApprovalOption[] = [
    { id: 'once', label: t('harness.approval.allowOnce'), decision: 'allow', scope: 'once' },
    { id: 'always', label: t('harness.approval.allowSession'), decision: 'allow', scope: 'session' },
    { id: 'reject', label: t('harness.approval.deny'), decision: 'deny', scope: 'once' },
  ]
  const title = str(props.title) ?? (patterns.length ? `${permission}: ${patterns.join(', ')}` : permission)
  const base = { id, title, toolName: permission, input: metadata, options }
  if (permission === 'bash') {
    return { ...base, kind: 'command', command: str(metadata.command) ?? (patterns.join(' ') || title), cwd }
  }
  if (OPENCODE_EDIT.has(permission)) {
    const filePath = str(metadata.filepath) ?? str(metadata.filePath) ?? patterns[0]
    return {
      ...base,
      kind: 'file-edit',
      ...(filePath ? { filePath, title: shownPath(filePath, cwd) } : {}),
      ...(str(metadata.diff) ? { diff: metadata.diff as string } : {}),
    }
  }
  return { ...base, kind: OPENCODE_NETWORK.has(permission) ? 'network' : 'tool' }
}
