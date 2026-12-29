import { LOCAL_RUNTIME_ID, rawOf, runtimeOf, scopeRef, type RuntimeId } from '../shared/runtime-identity'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { app, dialog, session, systemPreferences, type BrowserWindow, type WebContents, type WebPreferences } from 'electron'
import type { BrowserAgentAction, BrowserAgentClick, BrowserFindResult, BrowserPage, BrowserShortcut, BrowserTab, BrowserTabOwner, BrowserTabsChanged } from '../shared/browser'
import { loopbackPort } from '../shared/browser'
import { inBackground } from './background-mode'
import { excludeFromBroadcasts } from './app-web-contents'
import { isAllowedBrowserNavigation, isAllowedBrowserRequest } from './navigation-policy'
import type { RuntimePorts } from './runtime-ports'
import { RENDERER_SECURITY_WEB_PREFERENCES } from './renderer-security-policy'
import { matchRailShortcut } from '../shared/rail-shortcuts'
import { t } from './translate'

const MAX_TABS = { user: 20, agent: 8 } as const
const ZOOM = { min: 0.25, max: 4, step: 1.1 }
const CHANGE_DELAY_MS = 40
const FOCUS_RETURN_MS = 100
const ATTACH_TIMEOUT_MS = 10_000
export const PAGE_SRC_PREFIX = 'about:blank#'

// Camera is left out: the app ships no camera usage string, and macOS kills a
// process that asks without one.
const PROMPTABLE = {
  media: 'microphone',
  'clipboard-read': 'clipboardRead',
  'clipboard-sanitized-write': 'clipboardWrite',
  notifications: 'notifications',
} as const

interface Tab {
  id: string
  sessionLocalId: string
  owner: BrowserTabOwner
  partition: string
  projectPath: string | null
  /** Where `localhost` leads; null when that is this computer. */
  runtime: RuntimePorts | null
  /** Null until the renderer mounts the page, and again after it reloads. */
  contents: WebContents | null
  /** Lets exactly one <webview> attach; replaced when that guest goes away. */
  token: string
  /** Loaded once the page attaches. */
  pending: string | null
  /** The guest's first real page must not be able to go back to the blank one. */
  fresh: boolean
  clicking: boolean
  url: string
  error: string | null
  lastAction: BrowserAgentAction | null
  grants: Map<string, boolean>
  prompting: boolean
}

export interface BrowserHostEvents {
  changed(event: BrowserTabsChanged): void
  pages(pages: BrowserPage[]): void
  found(event: BrowserFindResult): void
  shortcut(event: BrowserShortcut): void
  /** Resolves once the renderer has noted where the user's focus is. */
  agentClick(event: BrowserAgentClick): Promise<void>
}

export interface CreateTabOptions {
  sessionLocalId: string
  owner: BrowserTabOwner
  projectPath: string | null
  /** The remote runtime the session runs on; omitted for the local one. */
  runtime?: RuntimePorts | null
  url?: string
  activate?: boolean
  /** Set when a page asked for the tab, not the user or an agent. */
  fromPage?: boolean
}

/** Cookies and logins of one project, or of a machine's sessions without one, on one machine. */
export function userPartition(projectPath: string | null, runtimeId: RuntimeId): string {
  const project = rawOf(scopeRef(runtimeId, projectPath)) || 'general'
  // Projects of this computer keep the partition, and so the logins, they always had.
  const hash = createHash('sha256').update(runtimeId === LOCAL_RUNTIME_ID ? project : `${runtimeId}\n${project}`).digest('hex').slice(0, 16)
  return `persist:ak-browser-${hash}`
}

function originOf(url: string): string | null {
  try {
    const { origin } = new URL(url)
    return origin === 'null' ? null : origin
  } catch {
    return null
  }
}

export class BrowserHost {
  private window: BrowserWindow | null = null
  private readonly tabs = new Map<string, Tab>()
  private readonly byContents = new Map<number, Tab>()
  private readonly agentPartitions = new Map<string, string>()
  private readonly configured = new Set<string>()
  /** Settles once a remote runtime's partition sends all its traffic through that runtime's gateway. */
  private readonly proxied = new Map<string, Promise<void>>()
  /** Remote partitions whose requests must not go out yet: sent directly, `localhost` would be this computer. */
  private readonly unproxied = new Set<string>()
  private readonly changeTimers = new Map<string, NodeJS.Timeout>()
  /** Zoom per profile and site, as in a browser. */
  private readonly zooms = new Map<string, number>()
  private readonly waiting = new Set<() => void>()
  private shown = new Set<string>()

  constructor(private readonly events: BrowserHostEvents) {}

  /** Tabs live in one window; they close with it. */
  attachWindow(win: BrowserWindow): void {
    this.window = win
    win.once('closed', () => {
      if (this.window !== win) return
      this.window = null
      for (const tab of [...this.tabs.values()]) this.destroy(tab)
    })
    // Electron creates the guest between these two events, synchronously.
    let approved: Tab | null = null
    win.webContents.on('will-attach-webview', (event, preferences, params) => {
      approved = this.approve(preferences, params)
      if (!approved) event.preventDefault()
    })
    win.webContents.on('did-attach-webview', (_event, contents) => {
      const tab = approved
      approved = null
      if (tab) this.attach(tab, contents)
      else contents.close()
    })
    // A reloaded renderer has no panel on screen until it says so again.
    win.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.show(null)
    })
  }

  create(options: CreateTabOptions): BrowserTab {
    if (!this.window) throw new Error(t('errors.browser.noWindow'))
    const runtime = options.runtime ?? null
    const runtimeId = runtimeOf(options.sessionLocalId)
    // `localhost` in a tab must be the machine its session runs on.
    if ((runtime?.id ?? LOCAL_RUNTIME_ID) !== runtimeId) throw new Error(`Tab of ${options.sessionLocalId} was given the ports of ${runtime?.id ?? LOCAL_RUNTIME_ID}`) // i18n-ignore: programming error
    if (options.url !== undefined && !isAllowedBrowserNavigation(options.url, { remote: !!runtime })) throw new Error(t('errors.browser.blocked', { url: options.url }))
    const siblings = this.tabsOf(options.sessionLocalId).filter((tab) => tab.owner === options.owner)
    if (siblings.length >= MAX_TABS[options.owner]) throw new Error(t('errors.browser.tooManyTabs', { count: MAX_TABS[options.owner] }))

    const agent = options.owner === 'agent'
    const partition = agent ? this.agentPartition(options.sessionLocalId) : userPartition(options.projectPath, runtimeId)
    this.configure(partition, !!runtime)
    if (runtime) this.proxy(partition, runtime)
    const tab: Tab = {
      id: randomUUID(),
      sessionLocalId: options.sessionLocalId,
      owner: options.owner,
      partition,
      projectPath: options.projectPath,
      runtime,
      contents: null,
      token: randomUUID(),
      pending: null,
      fresh: true,
      clicking: false,
      url: '',
      error: null,
      lastAction: null,
      grants: new Map(),
      prompting: false,
    }
    this.tabs.set(tab.id, tab)
    this.events.pages(this.pages())
    if (options.url !== undefined) this.load(tab, options.url, !options.fromPage)
    this.changed(tab.sessionLocalId, options.activate === false ? undefined : tab.id)
    return this.describe(tab)
  }

  /** Every page the renderer must keep mounted, across all sessions. */
  pages(): BrowserPage[] {
    return [...this.tabs.values()].map((tab) => ({ tabId: tab.id, owner: tab.owner, src: PAGE_SRC_PREFIX + tab.token }))
  }

  /** The tab's page, once the renderer has mounted it. */
  async ready(tabId: string): Promise<WebContents> {
    const deadline = Date.now() + ATTACH_TIMEOUT_MS
    for (;;) {
      const { contents } = this.require(tabId)
      if (contents) return contents
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(t('errors.browser.noWindow'))
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); this.waiting.delete(done); resolve() }
        const timer = setTimeout(done, left)
        this.waiting.add(done)
      })
    }
  }

  list(sessionLocalId: string): BrowserTab[] {
    return this.tabsOf(sessionLocalId).map((tab) => this.describe(tab))
  }

  get(tabId: string): BrowserTab {
    return this.describe(this.require(tabId))
  }

  /** Looks a tab up for an agent: only agent tabs of the caller's own session exist for it. */
  agentTab(sessionLocalId: string, tabId?: string): BrowserTab {
    const own = this.tabsOf(sessionLocalId).filter((tab) => tab.owner === 'agent')
    const tab = tabId
      ? own.find((candidate) => candidate.id === tabId)
      : own.sort((a, b) => (b.lastAction?.at ?? 0) - (a.lastAction?.at ?? 0))[0]
    // Model-facing. Says nothing about whether the id exists elsewhere.
    if (!tab) throw new Error(tabId ? 'No such browser tab in this session.' : 'No browser tab is open. Call browser_open first.') // i18n-ignore: model-facing
    return this.describe(tab)
  }

  contents(tabId: string): WebContents {
    const { contents } = this.require(tabId)
    if (!contents) throw new Error(t('errors.browser.noWindow'))
    return contents
  }

  close(tabId: string): void {
    const tab = this.tabs.get(tabId)
    if (tab) this.destroy(tab)
  }

  closeSession(sessionLocalId: string, owner?: BrowserTabOwner): void {
    for (const tab of this.tabsOf(sessionLocalId)) if (!owner || tab.owner === owner) this.destroy(tab)
  }

  navigate(tabId: string, url: string): void {
    const tab = this.require(tabId)
    if (!isAllowedBrowserNavigation(url, { remote: !!tab.runtime })) throw new Error(t('errors.browser.blocked', { url }))
    this.load(tab, url, true)
  }

  /** The user lets this tab's pages use one more port of the runtime's machine. */
  allowPort(tabId: string, port: number): void {
    const tab = this.require(tabId)
    if (!tab.runtime?.blockedPorts(tab.partition).includes(port)) return
    tab.runtime.openPort(tab.partition, port)
    this.reload(tabId)
    this.changedPartition(tab.partition)
  }

  /** Tabs of a runtime whose connection was closed for good have nothing behind them. */
  closeRuntime(runtime: RuntimePorts): void {
    for (const tab of [...this.tabs.values()]) if (tab.runtime === runtime) this.destroy(tab)
    for (const partition of [...this.proxied.keys()]) {
      if ([...this.tabs.values()].some((tab) => tab.partition === partition)) continue
      this.proxied.delete(partition)
      this.unproxied.add(partition)
    }
  }

  changedPartition(partition: string): void {
    for (const id of new Set([...this.tabs.values()].filter((tab) => tab.partition === partition).map((tab) => tab.sessionLocalId))) this.changed(id)
  }

  back(tabId: string): void {
    const contents = this.contents(tabId)
    if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
  }

  forward(tabId: string): void {
    const contents = this.contents(tabId)
    if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
  }

  reload(tabId: string): void {
    const tab = this.require(tabId)
    // After a failed load there is no committed page to reload.
    if (tab.error && isAllowedBrowserNavigation(tab.url, { remote: !!tab.runtime })) this.load(tab, tab.url)
    else tab.contents?.reload()
  }

  stop(tabId: string): void {
    this.contents(tabId).stop()
  }

  setZoom(tabId: string, step: 1 | -1 | 0): void {
    const tab = this.require(tabId)
    const current = this.zoomOf(tab)
    const next = step === 0 ? 1 : step > 0 ? current * ZOOM.step : current / ZOOM.step
    this.zooms.set(this.zoomKey(tab), Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(next * 100) / 100)))
    this.applyZoom()
    this.changed(tab.sessionLocalId)
  }

  /** A guest takes on AgentKeeper's own zoom when that changes or the guest navigates. */
  applyZoom(): void {
    for (const tab of this.tabs.values()) {
      if (tab.contents && !tab.contents.isDestroyed() && tab.contents.getZoomFactor() !== this.zoomOf(tab)) tab.contents.setZoomFactor(this.zoomOf(tab))
    }
  }

  private zoomKey(tab: Tab): string {
    return `${tab.partition} ${originOf(tab.url)}`
  }

  private zoomOf(tab: Tab): number {
    return this.zooms.get(this.zoomKey(tab)) ?? 1
  }

  find(tabId: string, text: string, options: { forward?: boolean; next?: boolean } = {}): void {
    const contents = this.contents(tabId)
    if (!text) contents.stopFindInPage('clearSelection')
    else contents.findInPage(text.slice(0, 500), { forward: options.forward !== false, findNext: options.next !== true })
  }

  toggleDevTools(tabId: string): void {
    const tab = this.require(tabId)
    if (tab.owner !== 'user') throw new Error(t('errors.browser.agentDevTools'))
    const contents = this.contents(tabId)
    if (contents.isDevToolsOpened()) contents.closeDevTools()
    else contents.openDevTools({ mode: 'detach', activate: !inBackground })
  }

  /** Records which page the panel is showing. Layout itself is the renderer's. */
  show(tabId: string | string[] | null): void {
    this.shown = new Set((Array.isArray(tabId) ? tabId : tabId ? [tabId] : []).filter(id => this.tabs.has(id)))
  }

  focus(tabId: string): void {
    this.contents(tabId).focus()
  }

  /** The renderer returns focus after the click. What the user types in between is dropped, not sent to the page. */
  async agentClick(tabId: string, run: () => Promise<void>): Promise<void> {
    const tab = this.require(tabId)
    tab.clicking = true
    try {
      await this.events.agentClick({ tabId, clicking: true })
      await run()
    } finally {
      await this.events.agentClick({ tabId, clicking: false })
      await new Promise((resolve) => setTimeout(resolve, FOCUS_RETURN_MS))
      tab.clicking = false
    }
  }

  recordAction(tabId: string, tool: string, detail: string): void {
    const tab = this.tabs.get(tabId)
    if (!tab) return
    tab.lastAction = { tool, detail: detail.slice(0, 200), at: Date.now() }
    this.changed(tab.sessionLocalId)
  }

  private tabsOf(sessionLocalId: string): Tab[] {
    return [...this.tabs.values()].filter((tab) => tab.sessionLocalId === sessionLocalId)
  }

  private require(tabId: string): Tab {
    const tab = this.tabs.get(tabId)
    if (!tab) throw new Error(t('errors.browser.tabNotFound'))
    return tab
  }

  private describe(tab: Tab): BrowserTab {
    const contents = tab.contents?.isDestroyed() ? null : tab.contents
    return {
      id: tab.id,
      sessionLocalId: tab.sessionLocalId,
      owner: tab.owner,
      partition: tab.partition,
      url: tab.url,
      title: contents?.getTitle().slice(0, 200) ?? '',
      loading: contents ? contents.isLoadingMainFrame() : tab.pending !== null,
      canGoBack: !!contents?.navigationHistory.canGoBack(),
      canGoForward: !!contents?.navigationHistory.canGoForward(),
      zoom: this.zoomOf(tab),
      error: tab.error,
      machine: tab.runtime?.label ?? null,
      blockedPorts: tab.runtime?.blockedPorts(tab.partition) ?? [],
      lastAction: tab.lastAction,
    }
  }

  // A page can change its title or URL in a tight loop, so events are batched.
  private changed(sessionLocalId: string, activate?: string): void {
    if (activate) {
      clearTimeout(this.changeTimers.get(sessionLocalId))
      this.changeTimers.delete(sessionLocalId)
      this.events.changed({ sessionLocalId, tabs: this.list(sessionLocalId), activate })
      return
    }
    if (this.changeTimers.has(sessionLocalId)) return
    this.changeTimers.set(sessionLocalId, setTimeout(() => {
      this.changeTimers.delete(sessionLocalId)
      this.events.changed({ sessionLocalId, tabs: this.list(sessionLocalId) })
    }, CHANGE_DELAY_MS))
  }

  /** `chosen`: the user or an agent asked for this address, which opens its port. */
  private load(tab: Tab, url: string, chosen = false): void {
    const port = tab.runtime && chosen ? loopbackPort(url) : null
    if (port !== null) tab.runtime!.openPort(tab.partition, port)
    tab.error = null
    // Until a page commits, the bar shows what was asked for; afterwards a
    // pending load must not relabel the page still on screen.
    if (!tab.contents || tab.fresh) tab.url = url
    if (tab.contents) {
      const { contents } = tab
      const go = () => {
        // Failures surface through did-fail-load.
        if (!contents.isDestroyed()) void contents.loadURL(url).catch(() => {})
      }
      const proxied = this.proxied.get(tab.partition)
      if (!proxied) go()
      else {
        void proxied.then(go, (error: unknown) => {
          tab.error = error instanceof Error ? error.message : String(error)
          this.changed(tab.sessionLocalId)
        })
      }
    } else {
      tab.pending = url
    }
    this.changed(tab.sessionLocalId)
  }

  private destroy(tab: Tab): void {
    this.tabs.delete(tab.id)
    this.shown.delete(tab.id)
    if (tab.contents && !tab.contents.isDestroyed()) tab.contents.close()
    this.events.pages(this.pages())
    this.release()
    if (tab.runtime && ![...this.tabs.values()].some((other) => other.partition === tab.partition)) tab.runtime.release(tab.partition, tab.owner === 'agent')
    if (tab.owner === 'agent' && !this.tabsOf(tab.sessionLocalId).some((other) => other.owner === 'agent')) {
      this.agentPartitions.delete(tab.sessionLocalId)
      this.configured.delete(tab.partition)
      this.proxied.delete(tab.partition)
      void session.fromPartition(tab.partition).clearStorageData().catch(() => {})
    }
    this.changed(tab.sessionLocalId)
  }

  private release(): void {
    for (const done of [...this.waiting]) done()
  }

  /** Nothing the renderer put on the element counts; main sets every preference. */
  private approve(preferences: WebPreferences, params: Record<string, string>): Tab | null {
    const src = params['src'] ?? ''
    const tab = [...this.tabs.values()].find((candidate) => !candidate.contents && src === PAGE_SRC_PREFIX + candidate.token)
    if (!tab) return null
    const agent = tab.owner === 'agent'
    for (const key of Object.keys(preferences)) delete preferences[key as keyof WebPreferences]
    Object.assign(preferences, {
      ...RENDERER_SECURITY_WEB_PREFERENCES,
      partition: tab.partition,
      navigateOnDragDrop: false,
      spellcheck: false,
      safeDialogs: true,
      disableDialogs: agent,
      // Agents work in tabs nobody is looking at.
      backgroundThrottling: !agent,
    } satisfies WebPreferences)
    params['partition'] = tab.partition
    params['src'] = ''
    delete params['preload']
    return tab
  }

  private attach(tab: Tab, contents: WebContents): void {
    excludeFromBroadcasts(contents)
    tab.contents = contents
    tab.fresh = true
    this.byContents.set(contents.id, tab)
    // WebRTC would otherwise go around the proxy and could reach this computer.
    if (tab.runtime) contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    this.wire(tab, contents)
    const url = tab.pending
    tab.pending = null
    if (url !== null) this.load(tab, url)
    this.release()
  }

  // The guest dies with the renderer that embeds it. The tab stays, and loads
  // its address again when the next renderer mounts it.
  private detach(tab: Tab, contents: WebContents, contentsId: number): void {
    this.byContents.delete(contentsId)
    if (tab.contents !== contents) return
    tab.contents = null
    if (!this.tabs.has(tab.id)) return
    tab.token = randomUUID()
    tab.pending = isAllowedBrowserNavigation(tab.url, { remote: !!tab.runtime }) ? tab.url : null
    tab.grants.clear()
    this.events.pages(this.pages())
    this.changed(tab.sessionLocalId)
  }

  private agentPartition(sessionLocalId: string): string {
    const existing = this.agentPartitions.get(sessionLocalId)
    if (existing) return existing
    // Random, so a later run of the same session starts clean.
    const partition = `ak-agent-browser-${randomUUID()}`
    this.agentPartitions.set(sessionLocalId, partition)
    return partition
  }

  private wire(tab: Tab, contents: WebContents): void {
    const contentsId = contents.id
    const refresh = () => this.changed(tab.sessionLocalId)
    const block = (event: { preventDefault(): void }, url: string, mainFrame: boolean) => {
      if (isAllowedBrowserNavigation(url, { frame: !mainFrame, remote: !!tab.runtime })) return
      event.preventDefault()
      console.warn(`[browser] blocked navigation to ${url.slice(0, 200)}`)
    }
    contents.on('will-navigate', (event) => block(event, event.url, true))
    contents.on('will-frame-navigate', (event) => block(event, event.url, event.isMainFrame))
    contents.on('will-redirect', (event) => block(event, event.url, event.isMainFrame))
    contents.on('will-attach-webview', (event) => event.preventDefault())
    // Leaving a page is always allowed; `beforeunload` can't hold a tab open.
    contents.on('will-prevent-unload', (event) => event.preventDefault())
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (url !== 'about:blank' && isAllowedBrowserNavigation(url, { remote: !!tab.runtime }) && this.tabs.has(tab.id)) {
        // Created after the handler returns; a view can't be made inside it.
        setImmediate(() => {
          try {
            this.create({ sessionLocalId: tab.sessionLocalId, owner: tab.owner, projectPath: tab.projectPath, runtime: tab.runtime, url, fromPage: true, activate: disposition !== 'background-tab' })
          } catch (error) {
            console.warn('[browser] pop-up not opened:', error instanceof Error ? error.message : error)
          }
        })
      }
      return { action: 'deny' }
    })
    contents.on('select-client-certificate', (event, _url, _list, callback) => {
      event.preventDefault()
      // Without this Electron offers the first certificate in the user's store.
      ;(callback as () => void)()
    })

    contents.on('did-start-loading', refresh)
    contents.on('did-stop-loading', refresh)
    contents.on('page-title-updated', refresh)
    contents.on('did-navigate', (_event, url) => {
      tab.url = url
      tab.error = null
      if (tab.fresh && url !== 'about:blank') {
        tab.fresh = false
        contents.navigationHistory.clear()
      }
      // Electron passes the app's zoom on after this event.
      setImmediate(() => this.applyZoom())
      refresh()
    })
    contents.on('dom-ready', () => this.applyZoom())
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) tab.url = url
      refresh()
    })
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return
      tab.url = url || tab.url
      tab.error = description || String(code)
      refresh()
    })
    contents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit') return
      tab.error = t('errors.browser.crashed')
      refresh()
    })
    contents.once('destroyed', () => this.detach(tab, contents, contentsId))
    contents.on('found-in-page', (_event, result) => {
      this.events.found({ tabId: tab.id, active: result.activeMatchOrdinal, matches: result.matches })
    })

    if (tab.owner === 'agent') {
      // Keys the agent sends must never trigger Quit or Close Window.
      contents.setIgnoreMenuShortcuts(true)
      contents.on('before-input-event', (event) => { if (tab.clicking) event.preventDefault() })
      return
    }
    contents.on('zoom-changed', (_event, direction) => this.setZoom(tab.id, direction === 'in' ? 1 : -1))
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.alt || !(process.platform === 'darwin' ? input.meta : input.control)) return
      const rail = matchRailShortcut(input, process.platform === 'darwin')
      if (rail) {
        event.preventDefault()
        if (!input.isAutoRepeat) this.events.shortcut({ tabId: tab.id, action: rail })
        return
      }
      // Unhandled, these reach the app menu and reload or zoom AgentKeeper itself.
      const actions: Record<string, () => void> = {
        r: () => this.reload(tab.id),
        f: () => this.events.shortcut({ tabId: tab.id, action: 'find' }),
        l: () => this.events.shortcut({ tabId: tab.id, action: 'address' }),
        '[': () => this.back(tab.id),
        ']': () => this.forward(tab.id),
        '0': () => this.setZoom(tab.id, 0),
        '=': () => this.setZoom(tab.id, 1),
        '+': () => this.setZoom(tab.id, 1),
        '-': () => this.setZoom(tab.id, -1),
      }
      const action = actions[input.key.toLowerCase()]
      if (!action) return
      event.preventDefault()
      action()
    })
  }

  private proxy(partition: string, runtime: RuntimePorts): void {
    if (this.proxied.has(partition)) return
    this.unproxied.add(partition)
    const ses = session.fromPartition(partition)
    const proxied = runtime.proxyFor(partition).then(async (port) => {
      // `<-loopback>`: Chromium otherwise never proxies loopback addresses.
      await ses.setProxy({ proxyRules: `socks5://127.0.0.1:${port}`, proxyBypassRules: '<-loopback>' })
      await ses.closeAllConnections()
      if (this.proxied.get(partition) === proxied) this.unproxied.delete(partition)
    })
    proxied.catch((error: unknown) => console.error('[browser] preview proxy failed:', error))
    this.proxied.set(partition, proxied)
  }

  private configure(partition: string, remote: boolean): void {
    if (this.configured.has(partition)) return
    this.configured.add(partition)
    const ses = session.fromPartition(partition)
    // The default names this app and its version to every site.
    ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|AgentKeeper|agentkeeper|desktop)\/\S+/g, ''))
    ses.setPermissionCheckHandler((contents, permission, origin) => {
      const tab = contents && this.byContents.get(contents.id)
      return !!tab && tab.owner === 'user' && tab.grants.get(`${originOf(origin)} ${permission}`) === true
    })
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      const tab = this.byContents.get(contents.id)
      const types = 'mediaTypes' in details ? details.mediaTypes : undefined
      if (!tab || !details.isMainFrame || (permission === 'media' && (types?.length !== 1 || types[0] !== 'audio'))) return callback(false)
      void this.askPermission(tab, permission, details.requestingUrl).then(callback, () => callback(false))
    })
    ses.setDevicePermissionHandler(() => false)
    ses.setDisplayMediaRequestHandler(null)
    ses.on('will-download', (event, item, contents) => this.download(event, item, contents))
    ses.webRequest.onBeforeRequest((details, callback) => {
      // DevTools runs in the inspected page's session; only its own window may use the scheme.
      const devTools = details.url.startsWith('devtools://') && details.webContentsId !== undefined && !this.byContents.has(details.webContentsId)
      const network = /^(https?|wss?):/i.test(details.url)
      callback({ cancel: !devTools && ((network && this.unproxied.has(partition)) || !isAllowedBrowserRequest(details.url, { remote })) })
    })
  }

  private urlOf(tab: Tab): string {
    return tab.contents && !tab.contents.isDestroyed() ? tab.contents.getURL() : ''
  }

  private async askPermission(tab: Tab, permission: string, requestingUrl: string): Promise<boolean> {
    const origin = originOf(requestingUrl)
    const kind = PROMPTABLE[permission as keyof typeof PROMPTABLE]
    if (tab.owner !== 'user' || !kind || !origin || !this.window || origin !== originOf(this.urlOf(tab))) return false
    const key = `${origin} ${permission}`
    const known = tab.grants.get(key)
    if (known !== undefined) return known
    // One question at a time, and only about the page the user is looking at.
    if (tab.prompting || !this.shown.has(tab.id)) return false
    tab.prompting = true
    try {
      const { response } = await dialog.showMessageBox(this.window, {
        type: 'question',
        buttons: [t('native.dialog.browserPermission.deny'), t('native.dialog.browserPermission.allow')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: t('native.dialog.browserPermission.title'),
        message: t(`native.dialog.browserPermission.${kind}`, { origin }),
        detail: t('native.dialog.browserPermission.detail'),
      })
      const granted = response === 1
        && (permission !== 'media' || process.platform !== 'darwin' || await systemPreferences.askForMediaAccess('microphone'))
      tab.grants.set(key, granted)
      // The page may have navigated while the dialog was open.
      return granted && originOf(this.urlOf(tab)) === origin
    } finally {
      tab.prompting = false
    }
  }

  private download(event: { preventDefault(): void }, item: Electron.DownloadItem, contents: WebContents | undefined): void {
    const tab = contents && this.byContents.get(contents.id)
    if (!tab || tab.owner !== 'user') {
      event.preventDefault()
      return
    }
    // With no save path set, Electron asks where to put the file.
    item.setSaveDialogOptions({
      title: t('native.dialog.browserDownload.title'),
      defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename())),
    })
  }
}
