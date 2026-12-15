import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { app, dialog, session, systemPreferences, WebContentsView, type BrowserWindow, type WebContents } from 'electron'
import type { BrowserAgentAction, BrowserBounds, BrowserFindResult, BrowserShortcut, BrowserTab, BrowserTabOwner, BrowserTabsChanged } from '../shared/browser'
import { excludeFromBroadcasts } from './app-web-contents'
import { isAllowedBrowserNavigation, isAllowedBrowserRequest } from './navigation-policy'
import { RENDERER_SECURITY_WEB_PREFERENCES } from './renderer-security-policy'
import { t } from './translate'

const MAX_TABS = { user: 20, agent: 8 } as const
const AGENT_VIEWPORT = { width: 1280, height: 800 }
const ZOOM = { min: 0.25, max: 4, step: 1.1 }
const CHANGE_DELAY_MS = 40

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
  view: WebContentsView
  contents: WebContents
  url: string
  error: string | null
  lastAction: BrowserAgentAction | null
  grants: Map<string, boolean>
  prompting: boolean
}

export interface BrowserHostEvents {
  changed(event: BrowserTabsChanged): void
  found(event: BrowserFindResult): void
  shortcut(event: BrowserShortcut): void
}

export interface CreateTabOptions {
  sessionLocalId: string
  owner: BrowserTabOwner
  projectPath: string | null
  url?: string
  activate?: boolean
}

export function userPartition(projectPath: string | null): string {
  const hash = createHash('sha256').update(projectPath ?? 'general').digest('hex').slice(0, 16)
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
  private readonly changeTimers = new Map<string, NodeJS.Timeout>()
  private shown: { tabId: string; bounds: BrowserBounds } | null = null

  constructor(private readonly events: BrowserHostEvents) {}

  /** Tabs live in one window; they close with it. */
  attachWindow(win: BrowserWindow): void {
    this.window = win
    win.once('closed', () => {
      if (this.window !== win) return
      this.window = null
      for (const tab of [...this.tabs.values()]) this.destroy(tab)
    })
    win.on('resize', () => {
      for (const tab of this.tabs.values()) if (tab.owner === 'agent' && tab.id !== this.shown?.tabId) this.park(tab)
    })
    // A reloaded renderer has no panel on screen until it reports bounds again.
    win.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.show(null)
    })
  }

  create(options: CreateTabOptions): BrowserTab {
    const win = this.window
    if (!win) throw new Error(t('errors.browser.noWindow'))
    if (options.url !== undefined && !isAllowedBrowserNavigation(options.url)) throw new Error(t('errors.browser.blocked', { url: options.url }))
    const siblings = this.tabsOf(options.sessionLocalId).filter((tab) => tab.owner === options.owner)
    if (siblings.length >= MAX_TABS[options.owner]) throw new Error(t('errors.browser.tooManyTabs', { count: MAX_TABS[options.owner] }))

    const agent = options.owner === 'agent'
    const partition = agent ? this.agentPartition(options.sessionLocalId) : userPartition(options.projectPath)
    this.configure(partition)
    const view = new WebContentsView({
      webPreferences: {
        ...RENDERER_SECURITY_WEB_PREFERENCES,
        partition,
        navigateOnDragDrop: false,
        spellcheck: false,
        safeDialogs: true,
        disableDialogs: agent,
        // Agents work in tabs nobody is looking at.
        backgroundThrottling: !agent,
      },
    })
    const tab: Tab = {
      id: randomUUID(),
      sessionLocalId: options.sessionLocalId,
      owner: options.owner,
      partition,
      projectPath: options.projectPath,
      view,
      contents: view.webContents,
      url: '',
      error: null,
      lastAction: null,
      grants: new Map(),
      prompting: false,
    }
    excludeFromBroadcasts(tab.contents)
    this.tabs.set(tab.id, tab)
    this.byContents.set(tab.contents.id, tab)
    this.wire(tab)
    win.contentView.addChildView(view)
    view.setBackgroundColor('#ffffff')
    this.park(tab)
    if (options.url !== undefined) this.load(tab, options.url)
    this.changed(tab.sessionLocalId, options.activate === false ? undefined : tab.id)
    return this.describe(tab)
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
    return this.require(tabId).contents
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
    if (!isAllowedBrowserNavigation(url)) throw new Error(t('errors.browser.blocked', { url }))
    this.load(tab, url)
  }

  back(tabId: string): void {
    const { contents } = this.require(tabId)
    if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
  }

  forward(tabId: string): void {
    const { contents } = this.require(tabId)
    if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
  }

  reload(tabId: string): void {
    const tab = this.require(tabId)
    // After a failed load there is no committed page to reload.
    if (tab.error && isAllowedBrowserNavigation(tab.url)) this.load(tab, tab.url)
    else tab.contents.reload()
  }

  stop(tabId: string): void {
    this.require(tabId).contents.stop()
  }

  setZoom(tabId: string, step: 1 | -1 | 0): void {
    const tab = this.require(tabId)
    const current = tab.contents.getZoomFactor()
    const next = step === 0 ? 1 : step > 0 ? current * ZOOM.step : current / ZOOM.step
    tab.contents.setZoomFactor(Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(next * 100) / 100)))
    this.changed(tab.sessionLocalId)
  }

  find(tabId: string, text: string, options: { forward?: boolean; next?: boolean } = {}): void {
    const { contents } = this.require(tabId)
    if (!text) contents.stopFindInPage('clearSelection')
    else contents.findInPage(text.slice(0, 500), { forward: options.forward !== false, findNext: options.next !== true })
  }

  toggleDevTools(tabId: string): void {
    const tab = this.require(tabId)
    if (tab.owner !== 'user') throw new Error(t('errors.browser.agentDevTools'))
    if (tab.contents.isDevToolsOpened()) tab.contents.closeDevTools()
    else tab.contents.openDevTools({ mode: 'detach' })
  }

  /** Shows one tab at the rectangle the renderer reserved for it, or none. */
  show(next: { tabId: string; bounds: BrowserBounds } | null): void {
    const previous = this.shown && this.tabs.get(this.shown.tabId)
    this.shown = next && this.tabs.has(next.tabId) ? next : null
    if (previous && previous.id !== this.shown?.tabId) this.park(previous)
    if (!this.shown || !this.window) return
    const tab = this.tabs.get(this.shown.tabId)!
    const bounds = this.toWindow(this.shown.bounds)
    if (!bounds) {
      this.shown = null
      this.park(tab)
      return
    }
    tab.view.setBounds(bounds)
    tab.view.setVisible(true)
    // Parked agent tabs sit in the same stack; keep the visible one on top.
    this.window.contentView.addChildView(tab.view)
  }

  focus(tabId: string): void {
    this.require(tabId).contents.focus()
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
    const { contents } = tab
    const alive = !contents.isDestroyed()
    return {
      id: tab.id,
      sessionLocalId: tab.sessionLocalId,
      owner: tab.owner,
      partition: tab.partition,
      url: tab.url,
      title: alive ? contents.getTitle().slice(0, 200) : '',
      loading: alive && contents.isLoadingMainFrame(),
      canGoBack: alive && contents.navigationHistory.canGoBack(),
      canGoForward: alive && contents.navigationHistory.canGoForward(),
      zoom: alive ? contents.getZoomFactor() : 1,
      error: tab.error,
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

  private toWindow(bounds: BrowserBounds): BrowserBounds | null {
    const win = this.window!
    // The renderer measures in CSS pixels; the window's zoom scales them.
    const zoom = win.webContents.getZoomFactor()
    const [width, height] = win.getContentSize() as [number, number]
    const left = Math.max(0, Math.round(bounds.x * zoom))
    const top = Math.max(0, Math.round(bounds.y * zoom))
    const right = Math.min(width, Math.round((bounds.x + bounds.width) * zoom))
    const bottom = Math.min(height, Math.round((bounds.y + bounds.height) * zoom))
    if (![left, top, right, bottom].every(Number.isFinite) || right - left < 1 || bottom - top < 1) return null
    return { x: left, y: top, width: right - left, height: bottom - top }
  }

  // A view Chromium considers hidden has no size, takes no clicks, and paints no
  // frames. Agents need all three, so one pixel of a parked tab stays inside the
  // window's corner. That also holds while the window is minimized or covered.
  private park(tab: Tab): void {
    if (tab.owner === 'user' || !this.window || this.window.isDestroyed()) {
      tab.view.setVisible(false)
      return
    }
    const [width, height] = this.window.getContentSize() as [number, number]
    tab.view.setBounds({ x: width - 1, y: height - 1, ...AGENT_VIEWPORT })
    tab.view.setVisible(true)
  }

  private load(tab: Tab, url: string): void {
    tab.error = null
    // Until a page commits, the bar shows what was asked for; afterwards a
    // pending load must not relabel the page still on screen.
    if (!tab.contents.getURL()) tab.url = url
    // Failures surface through did-fail-load.
    void tab.contents.loadURL(url).catch(() => {})
    this.changed(tab.sessionLocalId)
  }

  private destroy(tab: Tab): void {
    this.tabs.delete(tab.id)
    this.byContents.delete(tab.contents.id)
    if (this.shown?.tabId === tab.id) this.shown = null
    if (this.window && !this.window.isDestroyed()) this.window.contentView.removeChildView(tab.view)
    if (!tab.contents.isDestroyed()) tab.contents.close()
    if (tab.owner === 'agent' && !this.tabsOf(tab.sessionLocalId).some((other) => other.owner === 'agent')) {
      this.agentPartitions.delete(tab.sessionLocalId)
      this.configured.delete(tab.partition)
      void session.fromPartition(tab.partition).clearStorageData().catch(() => {})
    }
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

  private wire(tab: Tab): void {
    const { contents } = tab
    const refresh = () => this.changed(tab.sessionLocalId)
    const block = (event: { preventDefault(): void }, url: string, mainFrame: boolean) => {
      if (isAllowedBrowserNavigation(url, { frame: !mainFrame })) return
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
      if (url !== 'about:blank' && isAllowedBrowserNavigation(url) && this.tabs.has(tab.id)) {
        // Created after the handler returns; a view can't be made inside it.
        setImmediate(() => {
          try {
            this.create({ sessionLocalId: tab.sessionLocalId, owner: tab.owner, projectPath: tab.projectPath, url, activate: disposition !== 'background-tab' })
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
      refresh()
    })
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
    contents.on('destroyed', () => { if (this.tabs.has(tab.id)) this.destroy(tab) })
    contents.on('found-in-page', (_event, result) => {
      this.events.found({ tabId: tab.id, active: result.activeMatchOrdinal, matches: result.matches })
    })

    if (tab.owner === 'agent') {
      // Keys the agent sends must never trigger Quit or Close Window.
      contents.setIgnoreMenuShortcuts(true)
      return
    }
    contents.on('zoom-changed', (_event, direction) => this.setZoom(tab.id, direction === 'in' ? 1 : -1))
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.alt || !(process.platform === 'darwin' ? input.meta : input.control)) return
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

  private configure(partition: string): void {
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
      callback({ cancel: !devTools && !isAllowedBrowserRequest(details.url) })
    })
  }

  private async askPermission(tab: Tab, permission: string, requestingUrl: string): Promise<boolean> {
    const origin = originOf(requestingUrl)
    const kind = PROMPTABLE[permission as keyof typeof PROMPTABLE]
    if (tab.owner !== 'user' || !kind || !origin || !this.window || origin !== originOf(tab.contents.getURL())) return false
    const key = `${origin} ${permission}`
    const known = tab.grants.get(key)
    if (known !== undefined) return known
    // One question at a time, and only about the page the user is looking at.
    if (tab.prompting || this.shown?.tabId !== tab.id) return false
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
      return granted && !tab.contents.isDestroyed() && originOf(tab.contents.getURL()) === origin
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
