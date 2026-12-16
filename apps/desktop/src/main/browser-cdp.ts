import type { PickedElement } from '../shared/browser'

// Errors here are returned to the model, so they stay in English.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** The part of Electron's `webContents.debugger` this module needs. */
export interface DebuggerLike {
  isAttached(): boolean
  attach(version?: string): void
  detach(): void
  sendCommand(method: string, params?: Record<string, unknown>): Promise<any>
  on(event: 'message', listener: (event: unknown, method: string, params: any) => void): unknown
  on(event: 'detach', listener: (event: unknown, reason: string) => void): unknown
  off(event: 'message', listener: (event: unknown, method: string, params: any) => void): unknown
  off(event: 'detach', listener: (event: unknown, reason: string) => void): unknown
}

/** Keyboard input addressed to one page. The DevTools `Input` key commands are not:
 *  for a <webview> they go to whatever has focus, which can be AgentKeeper's own UI. */
export interface PageInput {
  insertText(text: string): Promise<void>
  sendInputEvent(event: { type: 'keyDown' | 'keyUp' | 'char'; keyCode: string; modifiers?: Array<'alt' | 'control' | 'meta' | 'shift'> }): void
  /** Wraps a mouse click, which would otherwise take the user's keyboard focus. */
  click(run: () => Promise<void>): Promise<void>
}

const COMMAND_TIMEOUT_MS = 30_000
const MAX_LOG_ENTRIES = 500
const MAX_ENTRY_CHARS = 2_000
export const MAX_SNAPSHOT_CHARS = 40_000
const MAX_EVAL_CHARS = 20_000
const EVAL_TIMEOUT_MS = 15_000
const MAX_HTML_CHARS = 4_000

export interface LogEntry {
  seq: number
  level: string
  text: string
  location: string | null
}

export interface NetworkError {
  seq: number
  method: string
  url: string
  status: number | null
  error: string | null
}

interface AxNode {
  nodeId: string
  ignored: boolean
  role?: { value?: string }
  name?: { value?: string }
  value?: { value?: unknown }
  properties?: Array<{ name: string; value: { value?: unknown } }>
  childIds?: string[]
  parentId?: string
  backendDOMNodeId?: number
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text
}

function oneLine(value: unknown, max = 300): string {
  return clip(String(value ?? '').replace(/\s+/g, ' ').trim(), max)
}

class Ring<T extends { seq: number }> {
  private items: T[] = []
  private last = 0

  add(item: Omit<T, 'seq'>): void {
    this.items.push({ ...item, seq: ++this.last } as T)
    if (this.items.length > MAX_LOG_ENTRIES) this.items.shift()
  }

  since(seq: number): { entries: T[]; next: number } {
    return { entries: this.items.filter((item) => item.seq > seq), next: this.last }
  }
}

// ─── Snapshot ───────────────────────────────────────────────────────────────

const STATE_PROPERTIES = ['disabled', 'checked', 'pressed', 'expanded', 'selected', 'required', 'invalid', 'readonly', 'level', 'focused']
const ACTIONABLE = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'listbox', 'PopUpButton', 'DisclosureTriangle',
])
const NOISE = new Set(['InlineTextBox', 'LineBreak', 'RootWebArea', 'none', 'ListMarker', 'LabelText', 'MenuListPopup'])
const STRUCTURAL = new Set(['generic', 'StaticText', 'paragraph', 'LayoutTableRow', 'Section'])

export function formatSnapshot(nodes: AxNode[], refFor: (backendNodeId: number, label: string) => string): string {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const lines: string[] = []

  const visit = (node: AxNode, depth: number, parentName: string): void => {
    const role = node.role?.value ?? ''
    const name = oneLine(node.name?.value)
    const shown = !node.ignored && !NOISE.has(role) && !(STRUCTURAL.has(role) && !name)
    // A link's only text child would repeat the link's own name.
    const repeats = role === 'StaticText' && !!parentName && parentName.includes(name)
    let childDepth = depth
    if (shown && !repeats) {
      const indent = '  '.repeat(Math.min(depth, 20))
      if (role === 'StaticText') {
        lines.push(`${indent}- text: ${name}`)
      } else {
        const states = (node.properties ?? [])
          .filter((p) => STATE_PROPERTIES.includes(p.name) && p.value.value !== false && p.value.value !== 'false' && p.value.value !== undefined)
          .map((p) => (p.value.value === true || p.value.value === 'true' ? p.name : `${p.name}=${oneLine(p.value.value, 40)}`))
        const value = node.value?.value
        const focusable = node.properties?.some((p) => p.name === 'focusable' && p.value.value === true)
        const ref = node.backendDOMNodeId !== undefined && (ACTIONABLE.has(role) || focusable || role === 'image' || role === 'heading' || role === 'dialog' || role === 'form')
          ? ` [ref=${refFor(node.backendDOMNodeId, `${role}${name ? ` ${JSON.stringify(clip(name, 60))}` : ''}`)}]`
          : ''
        lines.push(`${indent}- ${role}${name ? ` ${JSON.stringify(name)}` : ''}${ref}${states.map((s) => ` [${s}]`).join('')}${value !== undefined && value !== '' ? `: ${oneLine(value)}` : ''}`)
      }
      childDepth = depth + 1
    }
    // A text field's children only repeat its value.
    if (shown && (role === 'textbox' || role === 'searchbox') && node.value?.value) return
    for (const id of node.childIds ?? []) {
      const child = byId.get(id)
      if (child) visit(child, childDepth, shown ? name || parentName : parentName)
    }
  }

  for (const node of nodes) if (!node.parentId || !byId.has(node.parentId)) visit(node, 0, '')
  return lines.join('\n')
}

// ─── Keys ───────────────────────────────────────────────────────────────────

const NAMED_KEYS: Record<string, { code: string; keyCode: number; text?: string; key?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Space: { code: 'Space', keyCode: 32, text: ' ', key: ' ' },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
}
const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Cmd: 4, Command: 4, Shift: 8 }

export interface KeyPress {
  key: string
  code: string
  windowsVirtualKeyCode: number
  modifiers: number
  text?: string
  selectAll?: boolean
}

/** Electron's names for keys, where they differ from the DOM's. */
const INPUT_KEY_NAMES: Record<string, string> = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' } // i18n-ignore: key names

export function parseKey(input: string): KeyPress {
  const parts = input === '+' ? ['+'] : input.split('+')
  const name = parts.pop() || '+'
  let modifiers = 0
  for (const part of parts) {
    const bit = MODIFIERS[part]
    if (!bit) throw new Error(`Unknown modifier "${part}". Use Alt, Control, Meta, or Shift.`)
    modifiers |= bit
  }
  const chord = (modifiers & (MODIFIERS.Control! | MODIFIERS.Meta!)) !== 0
  const lower = name.toLowerCase()
  // Pasting would put whatever the user last copied into the page.
  if ((chord && ['c', 'x', 'v'].includes(lower)) || lower === 'insert') throw new Error('Clipboard shortcuts are not available. Use browser_type to enter text.')
  const named = NAMED_KEYS[name]
  if (named) {
    return {
      key: named.key ?? name,
      code: named.code,
      windowsVirtualKeyCode: named.keyCode,
      modifiers,
      ...(named.text && !chord ? { text: named.text } : {}),
    }
  }
  if ([...name].length !== 1) throw new Error(`Unknown key "${name}". Use a single character or one of: ${Object.keys(NAMED_KEYS).join(', ')}.`)
  const upper = name.toUpperCase()
  const letter = /^[A-Z]$/.test(upper)
  const digit = /^[0-9]$/.test(name)
  const shifted = letter && (modifiers & 8) !== 0 ? upper : name
  return {
    key: shifted,
    code: letter ? `Key${upper}` : digit ? `Digit${name}` : '',
    windowsVirtualKeyCode: letter || digit ? upper.charCodeAt(0) : 0,
    modifiers,
    ...(chord ? {} : { text: shifted }),
    // macOS maps shortcuts to editing commands outside the page, so a
    // synthesized key needs the command spelled out.
    ...(chord && lower === 'a' ? { selectAll: true } : {}),
  }
}

/** The broker applies command policy to this, so a rule can be scoped to an origin. */
export function evalCommand(origin: string, expression: string): string {
  return `browser_eval ${origin} '${expression.replaceAll("'", `'\\''`)}'`
}

// ─── Page functions ─────────────────────────────────────────────────────────
// Serialized into the page's isolated world; they can't use anything in scope here.

const PREPARE_TYPING = `function (text, replace) {
  const el = this;
  if (el instanceof HTMLSelectElement) {
    const option = [...el.options].find(o => o.label.trim() === text || o.value === text);
    if (!option) return { error: 'No option matches. Options: ' + [...el.options].map(o => o.label.trim()).slice(0, 50).join(', ') };
    el.value = option.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { done: true };
  }
  const input = el instanceof HTMLInputElement, area = el instanceof HTMLTextAreaElement;
  if (input && ['file', 'checkbox', 'radio', 'button', 'submit', 'reset', 'image'].includes(el.type)) return { error: 'This ' + el.type + ' input does not accept text.' };
  if (!input && !area && !el.isContentEditable) return { error: 'This element does not accept text.' };
  if ((input || area) && (el.disabled || el.readOnly)) return { error: 'This field is disabled or read-only.' };
  if (input && ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'].includes(el.type)) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { done: true };
  }
  el.focus();
  if (replace) {
    if (input || area) el.select();
    else getSelection().selectAllChildren(el);
  }
  return { replaceEmpty: replace && !text };
}`

const DESCRIBE_ELEMENT = `function (max) {
  const el = this.nodeType === 1 ? this : this.parentElement;
  const unique = s => { try { return el.ownerDocument.querySelectorAll(s).length === 1 } catch { return false } };
  const parts = [];
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    let part = node.localName;
    const testId = node.getAttribute('data-testid');
    if (node.id) part = '#' + CSS.escape(node.id);
    else if (testId) part = '[data-testid=' + JSON.stringify(testId) + ']';
    else if (node.parentElement) {
      const same = [...node.parentElement.children].filter(c => c.localName === node.localName);
      if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
    }
    parts.unshift(part);
    if (unique(parts.join(' > '))) break;
  }
  const computed = getComputedStyle(el), styles = {};
  for (const p of ['display', 'position', 'width', 'height', 'margin', 'padding', 'border', 'border-radius', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height', 'text-align', 'gap', 'flex-direction', 'justify-content', 'align-items', 'grid-template-columns', 'overflow', 'opacity', 'z-index'])
    styles[p] = computed.getPropertyValue(p);
  const copy = el.cloneNode(true);
  for (const field of [copy, ...copy.querySelectorAll('input')])
    if (field.localName === 'input' && ['password', 'hidden'].includes(field.type)) field.setAttribute('value', '');
  const html = copy.outerHTML;
  return { selector: parts.join(' > '), styles, html: html.length > max ? html.slice(0, max) + '<!-- truncated -->' : html };
}`

const HIGHLIGHT = {
  showInfo: true,
  contentColor: { r: 59, g: 130, b: 246, a: 0.25 },
  paddingColor: { r: 34, g: 197, b: 94, a: 0.2 },
  borderColor: { r: 59, g: 130, b: 246, a: 0.9 },
  marginColor: { r: 249, g: 115, b: 22, a: 0.15 },
}

export interface Screenshot {
  /** PNG, base64, in device pixels. */
  data: string
  /** Size in CSS pixels. */
  width: number
  height: number
}

/** One page driven over the DevTools protocol. Attached by main only. */
export class CdpPage {
  private readonly console = new Ring<LogEntry>()
  private readonly network = new Ring<NetworkError>()
  private readonly requests = new Map<string, { method: string; url: string }>()
  private refs = new Map<string, number>()
  private refByNode = new Map<number, string>()
  private labels = new Map<string, string>()
  private refCount = 0
  private mainFrameId = ''
  private mainContext: { id: number; uniqueId: string; origin: string } | null = null
  private isolatedContext: number | null = null
  private cancelPicking: (() => void) | null = null
  private ready: Promise<void> | null = null

  constructor(private readonly debug: DebuggerLike, private readonly input: PageInput) {}

  /** Agent pages also log console output and block file choosers; the picker needs neither. */
  attach(options: { agent: boolean }): Promise<void> {
    this.ready ??= this.start(options).catch((error) => {
      this.ready = null
      throw error
    })
    return this.ready
  }

  private async start({ agent }: { agent: boolean }): Promise<void> {
    if (!this.debug.isAttached()) this.debug.attach('1.3')
    this.debug.on('message', this.onMessage)
    this.debug.on('detach', this.onDetach)
    await this.send('Page.enable')
    const tree = await this.send('Page.getFrameTree')
    this.mainFrameId = tree.frameTree.frame.id
    await this.send('Runtime.enable')
    await this.send('DOM.enable')
    if (!agent) return
    // The page must behave as focused while the user's focus stays elsewhere.
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await this.send('Log.enable')
    await this.send('Network.enable')
    // A click on a file input would otherwise open a native picker for the user.
    await this.send('Page.setInterceptFileChooserDialog', { enabled: true })
  }

  detach(): void {
    this.cancelPicking?.()
    if (this.debug.isAttached()) this.debug.detach()
    this.onDetach()
  }

  private readonly onDetach = (): void => {
    this.debug.off('message', this.onMessage)
    this.debug.off('detach', this.onDetach)
    this.ready = null
    this.cancelPicking?.()
  }

  private async send(method: string, params: Record<string, unknown> = {}, timeoutMs = COMMAND_TIMEOUT_MS): Promise<any> {
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        this.debug.sendCommand(method, params),
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`The page did not respond to ${method} in ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  private readonly onMessage = (_event: unknown, method: string, params: any): void => {
    switch (method) {
      case 'Page.frameNavigated':
        if (params.frame.parentId) return
        this.mainFrameId = params.frame.id
        // Node ids belong to the old document. Numbers keep counting up, so an
        // old ref fails instead of naming a different element.
        this.refs.clear()
        this.refByNode.clear()
        this.labels.clear()
        this.isolatedContext = null
        return
      case 'Runtime.executionContextsCleared':
        this.mainContext = null
        this.isolatedContext = null
        return
      case 'Runtime.executionContextCreated': {
        const { id, uniqueId, origin, auxData } = params.context
        if (auxData?.isDefault && auxData.frameId === this.mainFrameId) this.mainContext = { id, uniqueId, origin }
        return
      }
      case 'Runtime.executionContextDestroyed':
        if (this.mainContext?.id === params.executionContextId) this.mainContext = null
        if (this.isolatedContext === params.executionContextId) this.isolatedContext = null
        return
      case 'Runtime.consoleAPICalled': {
        const frame = params.stackTrace?.callFrames?.[0]
        this.console.add({
          level: params.type === 'warning' ? 'warn' : params.type,
          text: clip((params.args ?? []).map(describeRemote).join(' '), MAX_ENTRY_CHARS),
          location: frame ? `${frame.url}:${frame.lineNumber + 1}` : null,
        })
        return
      }
      case 'Runtime.exceptionThrown': {
        const details = params.exceptionDetails
        this.console.add({
          level: 'error',
          text: clip(details.exception?.description ?? details.text ?? 'Uncaught exception', MAX_ENTRY_CHARS),
          location: details.url ? `${details.url}:${details.lineNumber + 1}` : null,
        })
        return
      }
      case 'Log.entryAdded':
        this.console.add({
          level: params.entry.level === 'warning' ? 'warn' : params.entry.level,
          text: clip(params.entry.text, MAX_ENTRY_CHARS),
          location: params.entry.url ?? null,
        })
        return
      case 'Network.requestWillBeSent':
        this.requests.set(params.requestId, { method: params.request.method, url: clip(params.request.url, 500) })
        if (this.requests.size > 2_000) this.requests.delete(this.requests.keys().next().value!)
        return
      case 'Network.responseReceived':
        if (params.response.status >= 400) {
          this.network.add({
            method: this.requests.get(params.requestId)?.method ?? 'GET',
            url: clip(params.response.url, 500),
            status: params.response.status,
            error: params.response.statusText || null,
          })
        }
        return
      case 'Network.loadingFinished':
        this.requests.delete(params.requestId)
        return
      case 'Network.loadingFailed': {
        const request = this.requests.get(params.requestId)
        this.requests.delete(params.requestId)
        if (params.canceled || !request) return
        this.network.add({ ...request, status: null, error: params.blockedReason ? `${params.errorText} (${params.blockedReason})` : params.errorText })
      }
    }
  }

  consoleSince(seq: number): { entries: LogEntry[]; next: number } {
    return this.console.since(seq)
  }

  networkErrorsSince(seq: number): { entries: NetworkError[]; next: number } {
    return this.network.since(seq)
  }

  async snapshot(): Promise<string> {
    const { frameTree } = await this.send('Page.getFrameTree')
    const sections: string[] = []
    const visit = async (tree: any, main: boolean): Promise<void> => {
      // Frames from another site run in another process and are not readable here.
      const result = await this.send('Accessibility.getFullAXTree', { frameId: tree.frame.id }).catch(() => null)
      const body = result ? formatSnapshot(result.nodes, (id, label) => this.refFor(id, label)) : ''
      if (main) sections.push(body)
      else sections.push(`\n[frame ${clip(tree.frame.url, 200)}]\n${body || '(content not available)'}`)
      for (const child of tree.childFrames ?? []) await visit(child, false)
    }
    await visit(frameTree, true)
    const text = sections.join('\n').trim()
    return text.length > MAX_SNAPSHOT_CHARS ? `${text.slice(0, MAX_SNAPSHOT_CHARS)}\n[snapshot truncated]` : text || '(empty page)'
  }

  private refFor(backendNodeId: number, label: string): string {
    const existing = this.refByNode.get(backendNodeId)
    if (existing) {
      this.labels.set(existing, label)
      return existing
    }
    const ref = `e${++this.refCount}`
    this.refByNode.set(backendNodeId, ref)
    this.refs.set(ref, backendNodeId)
    this.labels.set(ref, label)
    return ref
  }

  /** What a ref pointed at in the last snapshot, for showing the user. */
  describeRef(ref: string): string {
    return this.labels.get(ref) ?? ref
  }

  private node(ref: string): number {
    const id = this.refs.get(ref)
    if (id === undefined) throw new Error(`Unknown element ref "${ref}". The page may have changed; call browser_snapshot for current refs.`)
    return id
  }

  private async box(backendNodeId: number): Promise<{ x: number; y: number; width: number; height: number }> {
    await this.send('DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {
      throw new Error('The element is no longer on the page or is not visible. Call browser_snapshot again.')
    })
    const { quads } = await this.send('DOM.getContentQuads', { backendNodeId })
    const quad = (quads as number[][]).find((q) => q.length === 8)
    if (!quad) throw new Error('The element has no visible area.')
    const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!]
    const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!]
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
  }

  // Keys pressed during a click are dropped, so an agent's own must wait for it.
  private acting: Promise<unknown> = Promise.resolve()
  private inTurn(run: () => Promise<void>): Promise<void> {
    const turn = this.acting.then(run)
    this.acting = turn.catch(() => {})
    return turn
  }

  click(ref: string): Promise<void> {
    return this.inTurn(() => this.clickNow(ref))
  }

  type(ref: string, text: string, options: { append?: boolean } = {}): Promise<void> {
    return this.inTurn(() => this.typeNow(ref, text, options))
  }

  press(key: string): Promise<void> {
    return this.inTurn(() => this.pressNow(key))
  }

  private async clickNow(ref: string): Promise<void> {
    const box = await this.box(this.node(ref))
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
    await this.input.click(async () => {
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1 })
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1 })
    })
  }

  private async typeNow(ref: string, text: string, options: { append?: boolean }): Promise<void> {
    const backendNodeId = this.node(ref)
    await this.box(backendNodeId)
    const state = await this.callOn(backendNodeId, PREPARE_TYPING, [text, !options.append])
    if (state.error) throw new Error(state.error)
    if (state.done) return
    if (state.replaceEmpty) await this.pressNow('Backspace')
    else await this.input.insertText(text)
  }

  private async pressNow(key: string): Promise<void> {
    const press = parseKey(key)
    // Has no key code to press.
    if (press.text && /[^\x20-\x7e\r]/.test(press.text)) return this.input.insertText(press.text)
    const modifiers = (['alt', 'control', 'meta', 'shift'] as const).filter((_, bit) => press.modifiers & (1 << bit))
    const keyCode = INPUT_KEY_NAMES[press.key] ?? press.key
    this.input.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    if (press.text) this.input.sendInputEvent({ type: 'char', keyCode: press.text, modifiers })
    if (press.selectAll) await this.send('Runtime.evaluate', { expression: `document.execCommand('selectAll')`, contextId: await this.isolated() })
    this.input.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }

  async screenshot(ref?: string): Promise<Screenshot> {
    return this.capture(ref === undefined ? null : this.node(ref))
  }

  private async capture(backendNodeId: number | null): Promise<Screenshot> {
    const box = backendNodeId === null ? null : await this.box(backendNodeId)
    const { cssVisualViewport: view } = await this.send('Page.getLayoutMetrics')
    const area = box ?? { x: 0, y: 0, width: view.clientWidth, height: view.clientHeight }
    // Cropped to what is on screen, so a huge element can't produce a huge image.
    const x = Math.max(0, area.x)
    const y = Math.max(0, area.y)
    const width = Math.min(view.clientWidth, area.x + area.width) - x
    const height = Math.min(view.clientHeight, area.y + area.height) - y
    if (width < 1 || height < 1) throw new Error('The element has no visible area.')
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      ...(box ? { clip: { x: x + view.pageX, y: y + view.pageY, width, height, scale: 1 } } : {}),
    })
    return { data, width: Math.round(width), height: Math.round(height) }
  }

  async waitFor(target: { text?: string; selector?: string }, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    const expression = target.selector !== undefined
      ? `!!document.querySelector(${JSON.stringify(target.selector)})`
      : `!!document.body && document.body.innerText.includes(${JSON.stringify(target.text ?? '')})`
    const deadline = Date.now() + timeoutMs
    for (;;) {
      if (signal?.aborted) throw new Error('Canceled.')
      const result = await this.evaluateIsolated(expression)
      if (result === true) return true
      if (Date.now() >= deadline) return false
      await new Promise((resolve) => setTimeout(resolve, Math.min(200, Math.max(1, deadline - Date.now()))))
    }
  }

  private async isolated(): Promise<number> {
    if (this.isolatedContext !== null) return this.isolatedContext
    const { executionContextId } = await this.send('Page.createIsolatedWorld', { frameId: this.mainFrameId, worldName: 'agentkeeper' })
    this.isolatedContext = executionContextId
    return executionContextId
  }

  private async evaluateIsolated(expression: string): Promise<unknown> {
    let response: any
    try {
      response = await this.send('Runtime.evaluate', { expression, contextId: await this.isolated(), returnByValue: true })
    } catch {
      // The page is between documents; the caller polls again.
      this.isolatedContext = null
      return undefined
    }
    if (response.exceptionDetails) throw new Error(oneLine(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text))
    return response.result.value
  }

  private async callOn(backendNodeId: number, functionDeclaration: string, args: unknown[]): Promise<any> {
    // The isolated world shares the DOM but not the page's patched globals.
    // A node in a child frame can't enter it and uses its own world.
    const resolved = await this.send('DOM.resolveNode', { backendNodeId, executionContextId: await this.isolated() })
      .catch(() => this.send('DOM.resolveNode', { backendNodeId }))
    const { objectId } = resolved.object
    try {
      const response = await this.send('Runtime.callFunctionOn', { objectId, functionDeclaration, arguments: args.map((value) => ({ value })), returnByValue: true })
      if (response.exceptionDetails) throw new Error(oneLine(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text))
      return response.result.value
    } finally {
      void this.send('Runtime.releaseObject', { objectId }).catch(() => {})
    }
  }

  /** Identifies the current document, so an approval can be tied to it. */
  document(): { id: string; origin: string } {
    if (!this.mainContext) throw new Error('The page is still loading. Try again.')
    return { id: this.mainContext.uniqueId, origin: this.mainContext.origin }
  }

  /** Runs script in the page. Callers must have approval for this document's id. */
  async evaluate(expression: string, documentId: string): Promise<string> {
    if (this.mainContext?.uniqueId !== documentId) throw new Error('The page navigated before the script was approved, so it was not run.')
    const response = await this.send('Runtime.evaluate', {
      expression,
      uniqueContextId: documentId,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
      timeout: EVAL_TIMEOUT_MS,
    }, EVAL_TIMEOUT_MS + 1_000)
    if (response.exceptionDetails) throw new Error(clip(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text, MAX_ENTRY_CHARS))
    const { value, description, type } = response.result
    return clip(value === undefined ? description ?? type : JSON.stringify(value, null, 2) ?? String(value), MAX_EVAL_CHARS)
  }

  /** Lets the user point at an element. Resolves with null when canceled. */
  async pick(): Promise<Omit<PickedElement, 'url'> | null> {
    this.cancelPicking?.()
    await this.send('Overlay.enable')
    const picked = new Promise<number | null>((resolve) => {
      const finish = (id: number | null) => {
        this.debug.off('message', listener)
        this.cancelPicking = null
        resolve(id)
      }
      const listener = (_event: unknown, method: string, params: any) => {
        if (method === 'Overlay.inspectNodeRequested') finish(params.backendNodeId)
        else if (method === 'Overlay.inspectModeCanceled') finish(null)
      }
      this.debug.on('message', listener)
      this.cancelPicking = () => finish(null)
    })
    let backendNodeId: number | null
    try {
      await this.send('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig: HIGHLIGHT })
      backendNodeId = await picked
    } finally {
      this.cancelPick()
      if (this.debug.isAttached()) {
        await this.send('Overlay.setInspectMode', { mode: 'none', highlightConfig: HIGHLIGHT }).catch(() => {})
        await this.send('Overlay.disable').catch(() => {})
      }
    }
    if (backendNodeId === null) return null
    const details = await this.callOn(backendNodeId, DESCRIBE_ELEMENT, [MAX_HTML_CHARS])
    const ax = await this.send('Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false }).catch(() => null)
    const node = ax?.nodes?.[0] as AxNode | undefined
    const shot = await this.capture(backendNodeId).catch(() => null)
    return {
      selector: details.selector,
      role: oneLine(node?.role?.value, 60),
      name: oneLine(node?.name?.value, 200),
      outerHTML: details.html,
      styles: details.styles,
      screenshot: shot?.data ?? null,
    }
  }

  cancelPick(): void {
    this.cancelPicking?.()
  }
}

function describeRemote(value: any): string {
  if (value.type === 'string') return value.value
  if ('value' in value) return JSON.stringify(value.value)
  if (value.unserializableValue) return value.unserializableValue
  const preview = value.preview
  if (preview?.properties && value.subtype !== 'error') {
    const items = preview.properties.map((p: any) => (preview.subtype === 'array' ? p.value : `${p.name}: ${p.value}`)).join(', ')
    return preview.subtype === 'array' ? `[${items}]` : `{${items}${preview.overflow ? ', …' : ''}}`
  }
  return value.description ?? value.type
}
