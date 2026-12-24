import { randomUUID } from 'node:crypto'
import { tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { sessionPolicyFor } from '../agent'
import { approvalBroker } from '../approvals'
import { evalCommand } from '../browser-cdp'
import { loadCommandPolicy } from '../command-policy'
import { resolveAddress } from '../navigation-policy'
import { resolveCaller, type McpCaller } from '../plan-orchestration'
import { attachBrowserEvidence, workspaceRevision } from '../project-actions'
import { approvalOptions } from '../project-action-auth'
import type { BrowserEvidenceCapture, BrowserToolRequest, BrowserToolResult } from '../../shared/browser-tools'

// Everything in this file is read by the model, so it stays in English.

/** Runs one browser operation in the client that hosts the in-app browser. */
export type BrowserToolRunner = (request: BrowserToolRequest, signal?: AbortSignal) => Promise<unknown>

const text = (value: string): BrowserToolResult => ({ content: [{ type: 'text', text: value }] })
const failure = (value: string): BrowserToolResult => ({ ...text(`Error: ${value}`), isError: true })

async function authorizeEval(caller: McpCaller, origin: string, expression: string, signal: AbortSignal | undefined): Promise<string | null> {
  const policy = sessionPolicyFor(caller.agentLocalId) ?? await loadCommandPolicy({ projectPath: caller.projectPath })
  const options = approvalOptions()
  const command = evalCommand(origin, expression)
  const decision = await approvalBroker.request(
    { agentLocalId: caller.agentLocalId, sessionLocalId: caller.sessionLocalId, policy: () => policy },
    { id: randomUUID(), kind: 'command', title: `browser_eval ${origin}`, toolName: 'browser_eval', command, options }, // i18n-ignore: tool name
    signal,
  )
  if (options.find((option) => option.id === decision.optionId)?.decision === 'allow') return null
  return decision.message ?? 'The user denied this action.' // i18n-ignore: model-facing
}

const tabId = z.string().optional().describe('Tab to use, from browser_open. Defaults to the tab you used last.')
const ref = z.string().describe('Element ref from browser_snapshot, e.g. "e12".')
const since = z.number().int().min(0).optional().describe('Return only entries after this cursor (the "next" value of an earlier call).')

function signalOf(extra: unknown): AbortSignal | undefined {
  return (extra as { signal?: AbortSignal } | undefined)?.signal
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildBrowserAgentTools(callerId: string, run: BrowserToolRunner): SdkMcpToolDefinition<any>[] {
  function address(input: string): string {
    const url = resolveAddress(input)
    if (!url) throw new Error('Only http:// and https:// URLs without credentials can be opened, and not AgentKeeper itself.') // i18n-ignore: model-facing
    return url
  }

  // The signal fires when the agent's turn is interrupted; the client stops the operation.
  function request(op: BrowserToolRequest['op'], args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const caller = resolveCaller(callerId)
    return run({ op, sessionLocalId: caller.sessionLocalId, projectPath: caller.projectPath, args }, signal)
  }

  async function guarded(work: () => Promise<unknown>): Promise<BrowserToolResult> {
    try {
      return await work() as BrowserToolResult
    } catch (error) {
      return failure(error instanceof Error ? error.message : String(error))
    }
  }

  const simple = (op: BrowserToolRequest['op']) => (args: Record<string, unknown>, extra: unknown) => guarded(() => request(op, args, signalOf(extra)))

  return [
    tool(
      'browser_open',
      'Open a URL in a new in-app browser tab and return its tab id. Use it to check a dev server or web page you are working on. The tab starts signed out, shares nothing with the user\'s own tabs, and is visible to the user.',
      { url: z.string().describe('http(s) URL, e.g. "http://localhost:5173".') },
      ({ url }) => guarded(() => request('open', { url: address(url) })),
    ),
    tool(
      'browser_navigate',
      'Load another URL in one of your browser tabs.',
      { url: z.string(), tabId },
      ({ url, tabId: id }) => guarded(() => request('navigate', { url: address(url), tabId: id })),
    ),
    tool(
      'browser_snapshot',
      'Read the page as an accessibility tree. Interactive elements carry a [ref=…] for browser_click, browser_type, and browser_screenshot. A ref stays valid until the page navigates. Prefer this over a screenshot for reading and acting.',
      { tabId },
      simple('snapshot'),
    ),
    tool('browser_click', 'Click an element.', { ref, tabId }, simple('click')),
    tool(
      'browser_type',
      'Enter text in a field, replacing what is there. For a <select>, pass the option label. Set append to keep the existing text.',
      { ref, text: z.string().max(20_000), append: z.boolean().optional(), tabId },
      simple('type'),
    ),
    tool(
      'browser_press',
      'Press a key on the focused element, e.g. "Enter", "Escape", "ArrowDown", "Control+A". Clipboard shortcuts are not available.',
      { key: z.string().max(40), tabId },
      simple('press'),
    ),
    tool(
      'browser_screenshot',
      'Take a screenshot of the visible page, or of one element when ref is given.',
      { ref: ref.optional(), tabId },
      simple('screenshot'),
    ),
    tool(
      'browser_evidence',
      'Attach a screenshot and current console/network errors to an action run in your workspace. Evidence includes URL, capture time, owning session, and tab. Inspect the page first and pass the run id from project action history.',
      { runId: z.string(), tabId },
      ({ runId, tabId: id }) => guarded(async () => {
        const caller = resolveCaller(callerId)
        if (!caller.cwd) throw new Error('No workspace is available.') // i18n-ignore: model-facing
        const capture = await request('evidence', { tabId: id }) as BrowserEvidenceCapture
        attachBrowserEvidence(runId, caller.cwd, {
          ...capture.evidence,
          revision: await workspaceRevision(caller.cwd),
          sessionLocalId: caller.sessionLocalId,
        })
        return text(`Evidence attached to action run ${runId}. ${capture.tabDescription}`)
      }),
    ),
    tool('browser_console', 'Read console messages and uncaught errors from a tab.', { since, tabId }, simple('console')),
    tool(
      'browser_network_errors',
      'List failed requests and HTTP responses with status 400 or higher from a tab.',
      { since, tabId },
      simple('networkErrors'),
    ),
    tool(
      'browser_wait_for',
      'Wait until text appears on the page or a CSS selector matches. Pass exactly one of them.',
      {
        text: z.string().min(1).optional(),
        selector: z.string().min(1).optional(),
        timeoutMs: z.number().int().min(0).max(60_000).optional().describe('Default 10000.'),
        tabId,
      },
      (args, extra) => guarded(async () => {
        if ((args.text === undefined) === (args.selector === undefined)) throw new Error('Pass exactly one of text or selector.') // i18n-ignore: model-facing
        return request('waitFor', args, signalOf(extra))
      }),
    ),
    tool(
      'browser_eval',
      'Run JavaScript in the page and return the JSON result. The user is asked to approve each script, so use the other tools when they can do the job.',
      { expression: z.string().min(1).max(10_000), tabId },
      ({ expression, tabId: id }, extra) => guarded(async () => {
        const target = await request('evalPrepare', { tabId: id, expression }) as { tabId: string; origin: string; documentId: string }
        // The document's own origin, not the tab's URL: a navigation in between
        // must not put one site's name on another site's approval.
        const denied = await authorizeEval(resolveCaller(callerId), target.origin, expression, signalOf(extra))
        if (denied) return failure(denied)
        return request('evalRun', { tabId: target.tabId, documentId: target.documentId, expression })
      }),
    ),
    tool(
      'browser_close',
      'Close one of your browser tabs. Closing the last one clears its cookies and storage.',
      { tabId },
      simple('close'),
    ),
  ]
}
