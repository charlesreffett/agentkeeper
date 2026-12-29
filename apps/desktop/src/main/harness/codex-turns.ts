import path from 'node:path'
import type { HarnessApprovalChannel, HarnessApprovalOption, HarnessApprovalRequest, HarnessEvent, HarnessSessionOptions } from '@agentkeeper/core'
import { sanitizeCustomModel } from '@agentkeeper/core'
import { jsonLines, spawnHarnessProcess } from './cli-process'
import { t } from '../translate'

type Json = Record<string, unknown>
type RpcMessage = { id?: number | string; method?: string; params?: Json; result?: unknown; error?: { message?: string } }

export const CODEX_FULL_ACCESS = 'danger-full-access'

/** App-server turns (which can ask for approval) instead of `codex exec`.
 *  Opt-in until verified across Codex releases. */
export function codexAppServerTurns(): boolean {
  return process.env.AGENTKEEPER_CODEX_APP_SERVER === '1'
}

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

// ─── Item translation ───────────────────────────────────────────────────────

const ITEM_TYPES: Record<string, string> = {
  collabAgentToolCall: 'collab_tool_call',
  agentMessage: 'agent_message',
  commandExecution: 'command_execution',
  fileChange: 'file_change',
  mcpToolCall: 'mcp_tool_call',
  reasoning: 'reasoning',
  plan: 'plan',
}

function changeKind(kind: unknown): string {
  const type = str(record(kind).type)
  return type === 'add' ? 'add' : type === 'delete' ? 'delete' : 'update'
}

/** App-server items in the snake_case shape `codex exec --json` emits, which
 *  the transcript normalizer already renders. */
export function toExecItem(item: Json): Json | null {
  const type = ITEM_TYPES[str(item.type) ?? '']
  if (!type) return null
  const base = { id: item.id, type }
  switch (type) {
    case 'collab_tool_call':
      return { ...base, tool: item.tool, sender_thread_id: item.senderThreadId, receiver_thread_ids: item.receiverThreadIds ?? [], prompt: item.prompt, agents_states: item.agentsStates ?? {}, status: item.status }
    case 'agent_message':
    case 'plan':
      return { ...base, text: item.text ?? '' }
    case 'reasoning': {
      const summary = Array.isArray(item.summary) ? item.summary : []
      const content = Array.isArray(item.content) ? item.content : []
      return { ...base, text: [...(summary.length ? summary : content)].join('\n\n') }
    }
    case 'command_execution':
      return { ...base, command: item.command ?? '', aggregated_output: item.aggregatedOutput ?? '', exit_code: item.exitCode ?? null, status: item.status }
    case 'file_change': {
      const changes = (Array.isArray(item.changes) ? item.changes : []).map(raw => {
        const change = record(raw)
        return { path: change.path, kind: changeKind(change.kind), diff: change.diff }
      })
      return { ...base, changes, status: item.status }
    }
    case 'mcp_tool_call':
      return { ...base, name: `${str(item.server) ?? 'mcp'}.${str(item.tool) ?? 'tool'}`, arguments: item.arguments ?? {}, result: item.result ?? item.error ?? '', status: item.status }
  }
  return null
}

// ─── Approvals ──────────────────────────────────────────────────────────────

export const CODEX_APPROVAL_METHODS = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'])

function codexOptions(): HarnessApprovalOption[] {
  return [
    { id: 'accept', label: t('harness.approval.allowOnce'), decision: 'allow', scope: 'once' },
    { id: 'acceptForSession', label: t('harness.approval.allowSession'), decision: 'allow', scope: 'session' },
    { id: 'decline', label: t('harness.approval.deny'), decision: 'deny', scope: 'once' },
  ]
}

/** Every path a patch writes, moves included, or null if any is unclear. */
function changedPaths(changes: Json[], cwd: string): string[] | null {
  const paths: string[] = []
  for (const change of changes) {
    const target = str(change.path)
    if (!target) return null
    paths.push(target)
    const kind = record(change.kind)
    const moved = kind.move_path ?? kind.movePath
    if (moved === null || moved === undefined) continue
    if (typeof moved !== 'string' || !moved) return null
    paths.push(moved)
  }
  return paths.length ? paths.map((entry) => path.isAbsolute(entry) ? entry : path.join(cwd, entry)) : null
}

/** The file change being approved arrives earlier as an `item/started`
 *  fileChange; `items` holds those by id so the card can show the diff. */
export function codexApprovalRequest(method: string, params: Json, cwd: string, items: Map<string, Json>): HarnessApprovalRequest | null {
  const id = str(params.approvalId) ?? str(params.itemId)
  if (!id) return null
  if (method === 'item/commandExecution/requestApproval') {
    const command = str(params.command) ?? ''
    const isNetwork = !!params.networkApprovalContext
    return {
      id,
      kind: isNetwork ? 'network' : 'command',
      title: str(params.reason) ?? command,
      toolName: 'commandExecution', // i18n-ignore: tool id
      command,
      cwd: str(params.cwd) ?? cwd,
      input: params,
      options: codexOptions(),
    }
  }
  if (method === 'item/fileChange/requestApproval') {
    const item = items.get(str(params.itemId) ?? '')
    const changes = (Array.isArray(item?.changes) ? item.changes : []).map(record)
    const first = str(changes[0]?.path)
    const filePaths = params.grantRoot ? null : changedPaths(changes, cwd)
    return {
      id,
      kind: 'file-edit',
      title: first ? path.relative(cwd, first) || first : (str(params.reason) ?? t('sessions.approval.kind.file-edit')),
      toolName: 'fileChange', // i18n-ignore: tool id
      ...(first ? { filePath: first } : {}),
      ...(filePaths ? { filePaths } : {}),
      ...(changes.some(c => str(c.diff)) ? { diff: changes.map(c => str(c.diff) ?? '').filter(Boolean).join('\n') } : {}),
      input: params,
      options: codexOptions(),
    }
  }
  return null
}

// ─── Session ────────────────────────────────────────────────────────────────

export interface CodexTurnInput {
  prompt: string
  imagePaths: string[]
}

export interface CodexAppServerRun {
  bin: string
  configArgs?: string[]
  env: Record<string, string>
  options: HarnessSessionOptions
  /** First turn, then each later one; undefined ends the session. */
  nextTurn(first: boolean): Promise<CodexTurnInput | undefined>
}

/** Approval policy for the thread. Full access never asks. Other sandboxes
 *  use `untrusted`, which asks before any command Codex doesn't know to be
 *  safe; `on-request` leaves asking to the model, which in practice lets the
 *  sandbox fail the command instead. */
export function codexApprovalPolicy(permissionMode: string | undefined, canAsk: boolean): 'never' | 'untrusted' {
  return canAsk && permissionMode && permissionMode !== CODEX_FULL_ACCESS ? 'untrusted' : 'never'
}

class Rpc {
  private nextId = 1
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  readonly notifications: RpcMessage[] = []
  private waiters: Array<() => void> = []
  closed: Error | null = null

  constructor(private write: (message: Json) => void, private onRequest: (message: RpcMessage) => void) {}

  call(method: string, params: Json): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed)
    const id = this.nextId++
    const promise = new Promise<unknown>((resolve, reject) => this.pending.set(id, { resolve, reject }))
    this.write({ jsonrpc: '2.0', id, method, params })
    return promise
  }

  notify(method: string) { this.write({ jsonrpc: '2.0', method }) }
  respond(id: number | string, result: unknown) { this.write({ jsonrpc: '2.0', id, result }) }
  respondError(id: number | string, message: string) { this.write({ jsonrpc: '2.0', id, error: { code: -32601, message } }) }

  handle(message: RpcMessage) {
    if (message.id !== undefined && message.method) { this.onRequest(message); return }
    if (message.id !== undefined) {
      const waiter = typeof message.id === 'number' ? this.pending.get(message.id) : undefined
      if (!waiter) return
      this.pending.delete(message.id as number)
      if (message.error) waiter.reject(new Error(message.error.message ?? t('harness.errors.codexRejected')))
      else waiter.resolve(message.result)
      return
    }
    if (message.method) this.push(message)
  }

  push(message: RpcMessage) {
    this.notifications.push(message)
    this.waiters.splice(0).forEach(wake => wake())
  }

  async next(): Promise<RpcMessage> {
    while (!this.notifications.length) await new Promise<void>(resolve => this.waiters.push(resolve))
    return this.notifications.shift()!
  }

  close(error: Error) {
    this.closed ??= error
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
    this.push({ method: '__closed' })
  }
}

/** One long-lived `codex app-server` per session; each queued message is a
 *  turn on the same thread. Unlike `exec`, the server can stop and ask. */
export async function* runCodexAppServerSession(run: CodexAppServerRun): AsyncIterable<HarnessEvent> {
  const { options } = run
  const signal = options.abortController?.signal
  const approvals: HarnessApprovalChannel | undefined = options.approvals
  const child = spawnHarnessProcess(run.bin, [...(run.configArgs ?? []), 'app-server'], { cwd: options.cwd, env: run.env, signal })
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4_000) })
  child.stdin.on('error', () => {})
  const startedItems = new Map<string, Json>()

  const rpc: Rpc = new Rpc(
    message => child.stdin.write(`${JSON.stringify(message)}\n`),
    message => {
      const id = message.id!
      const method = message.method!
      const request = approvals && CODEX_APPROVAL_METHODS.has(method)
        ? codexApprovalRequest(method, message.params ?? {}, options.cwd, startedItems)
        : null
      if (!request) {
        // Approvals are only enabled when a channel exists; anything else the
        // server asks for (user input, elicitation) has no UI here.
        if (CODEX_APPROVAL_METHODS.has(method)) rpc.respond(id, { decision: 'decline' })
        else rpc.respondError(id, t('harness.errors.codexRequestUnsupported', { method }))
        return
      }
      approvals!.request(request, signal)
        .then(decision => {
          const known = request.options.some(option => option.id === decision.optionId)
          rpc.respond(id, { decision: known ? decision.optionId : 'decline' })
        })
        .catch(() => rpc.respond(id, { decision: 'cancel' }))
    },
  )

  const reader = (async () => {
    for await (const raw of jsonLines(child.stdout)) rpc.handle(raw as RpcMessage)
  })()
  const exit = new Promise<void>(resolve => child.once('exit', () => resolve()))
  void Promise.race([reader, exit]).then(() => {
    const detail = stderr.trim()
    rpc.close(new Error(detail ? `${t('errors.codexAppServer.codexAppServerExitedBeforeResponding')}: ${detail}` : t('errors.codexAppServer.codexAppServerExitedBeforeResponding')))
  }, (error: unknown) => rpc.close(error instanceof Error ? error : new Error(String(error))))

  let threadId: string | undefined
  let activeTurn: string | null = null
  const onAbort = () => {
    if (threadId && activeTurn) void rpc.call('turn/interrupt', { threadId, turnId: activeTurn }).catch(() => {})
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    await rpc.call('initialize', { clientInfo: { name: 'agentkeeper', title: 'AgentKeeper', version: '0' } })
    rpc.notify('initialized')

    const model = options.model && sanitizeCustomModel(options.model)
    const threadParams: Json = {
      cwd: options.cwd,
      approvalPolicy: codexApprovalPolicy(options.permissionMode, !!approvals),
      sandbox: options.permissionMode ?? CODEX_FULL_ACCESS,
      ...(model && model !== 'default' ? { model } : {}),
      ...(options.systemPrompt ? { developerInstructions: options.systemPrompt } : {}),
    }
    const started = record(options.resume
      ? await rpc.call('thread/resume', { threadId: options.resume, ...threadParams, excludeTurns: true })
      : await rpc.call('thread/start', threadParams))
    threadId = str(record(started.thread).id) ?? options.resume
    if (!threadId) throw new Error(t('harness.errors.codexTurnFailed'))
    yield { type: 'system', subtype: 'init', session_id: threadId }

    let first = true
    while (!signal?.aborted) {
      const turn = await run.nextTurn(first)
      first = false
      if (!turn) return
      const input = [
        { type: 'text', text: turn.prompt, text_elements: [] },
        ...turn.imagePaths.map(imagePath => ({ type: 'localImage', path: imagePath })),
      ]
      const response = record(await rpc.call('turn/start', {
        threadId,
        input,
        ...(options.effort ? { effort: options.effort } : {}),
      }))
      activeTurn = str(record(response.turn).id) ?? null
      let finalText = ''
      let failure: string | undefined
      let status: string | undefined

      while (status === undefined) {
        const message = await rpc.next()
        if (message.method === '__closed') throw rpc.closed ?? new Error(t('harness.errors.codexTurnFailed'))
        const params = record(message.params)
        if (str(params.threadId) && params.threadId !== threadId) continue
        switch (message.method) {
          case 'turn/started':
            activeTurn = str(record(params.turn).id) ?? activeTurn
            break
          case 'item/started':
          case 'item/completed': {
            const item = record(params.item)
            if (message.method === 'item/started' && str(item.id)) startedItems.set(item.id as string, item)
            const execItem = toExecItem(item)
            if (!execItem) break
            if (message.method === 'item/completed' && execItem.type === 'agent_message') {
              finalText = String(execItem.text ?? '')
              yield { type: 'assistant', session_id: threadId, message: { role: 'assistant', content: [{ type: 'text', text: finalText }], model: options.model } }
              // `codex exec` reports the question tool next to its text; the app-server only marks the text.
              if (Array.isArray(item.questions) && item.questions.length) {
                yield { type: 'stream_event', provider: 'codex', event: { type: 'item.completed', item: { id: `${String(item.id)}:question`, type: 'tool_call', tool: 'request_user_input_async' } } }
              }
            } else {
              yield { type: 'stream_event', provider: 'codex', event: { type: message.method === 'item/started' ? 'item.started' : 'item.completed', item: execItem } }
            }
            if (message.method === 'item/completed') startedItems.delete(String(item.id))
            break
          }
          case 'error':
            if (params.willRetry !== true) failure = str(record(params.error).message) ?? failure
            break
          case 'turn/completed': {
            const turnInfo = record(params.turn)
            status = str(turnInfo.status) ?? 'completed'
            failure = str(record(turnInfo.error).message) ?? failure
            break
          }
        }
      }
      activeTurn = null
      if (status === 'interrupted' && signal?.aborted) return
      if (status === 'failed') throw new Error(failure ? `${t('harness.errors.codexTurnFailed')}: ${failure}` : t('harness.errors.codexTurnFailed'))
      yield { type: 'result', subtype: 'success', session_id: threadId, result: finalText }
      if (!options.messageQueue) return
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    child.kill()
  }
}
