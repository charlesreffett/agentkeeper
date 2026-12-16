import type { RailShortcut } from './rail-shortcuts'

export type BrowserTabOwner = 'user' | 'agent'

export interface BrowserTab {
  id: string
  sessionLocalId: string
  owner: BrowserTabOwner
  /** `persist:…` partitions are kept on disk; agent partitions are in memory. */
  partition: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  zoom: number
  error: string | null
  /** Last thing the agent did here; null on user tabs. */
  lastAction: BrowserAgentAction | null
}

export interface BrowserAgentAction {
  tool: string
  detail: string
  at: number
}

export interface BrowserTabsChanged {
  sessionLocalId: string
  tabs: BrowserTab[]
  /** Tab to bring forward, when the change opened one. */
  activate?: string
}

/** A page the renderer mounts as a <webview>, and keeps mounted while listed. */
export interface BrowserPage {
  tabId: string
  owner: BrowserTabOwner
  /** Carries the one-time token main checks before letting the page attach. */
  src: string
}

/** Sent before and after an agent clicks in a page. */
export interface BrowserAgentClick {
  tabId: string
  clicking: boolean
}

export interface BrowserFindResult {
  tabId: string
  active: number
  matches: number
}

/** A keyboard shortcut pressed while a page had focus, for the panel to handle. */
export interface BrowserShortcut {
  tabId: string
  action: 'find' | 'address' | RailShortcut
}

export const BROWSER_COMMANDS = ['back', 'forward', 'reload', 'stop', 'devtools', 'zoomIn', 'zoomOut', 'zoomReset', 'focus'] as const
export type BrowserCommand = (typeof BROWSER_COMMANDS)[number]

export interface PickedElement {
  url: string
  selector: string
  role: string
  name: string
  outerHTML: string
  styles: Record<string, string>
  /** PNG, base64. */
  screenshot: string | null
}

export const LINK_CATEGORIES = ['local', 'devAction', 'docs', 'other'] as const
export type LinkCategory = (typeof LINK_CATEGORIES)[number]
export const LINK_TARGETS = ['in-app', 'external', 'ask'] as const
export type LinkTarget = (typeof LINK_TARGETS)[number]
export type LinkRules = Record<LinkCategory, LinkTarget>

export interface BrowserSettings {
  links: LinkRules
  /** Give project agents the browser_* tools. Read when a session's agent starts. */
  agentTools: boolean
}

export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  links: { local: 'in-app', devAction: 'in-app', docs: 'external', other: 'external' },
  agentTools: true,
}

export function normalizeBrowserSettings(value: unknown): BrowserSettings {
  const raw = (value ?? {}) as { links?: Partial<Record<LinkCategory, unknown>>; agentTools?: unknown }
  const links = { ...DEFAULT_BROWSER_SETTINGS.links }
  for (const category of LINK_CATEGORIES) {
    const target = raw.links?.[category]
    if (LINK_TARGETS.includes(target as LinkTarget)) links[category] = target as LinkTarget
  }
  return { links, agentTools: raw.agentTools !== false }
}

export interface OpenLinkInput {
  url: string
  /** The modifier key was held: use the other destination. */
  invert: boolean
  /** False when no session is open to hold an in-app tab. */
  inAppAvailable: boolean
}

export type ConnectionKind = 'secure' | 'local' | 'insecure'

/** For the address bar's indicator; navigation-policy.ts makes the security decisions. */
export function connectionKind(value: string): ConnectionKind | null {
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol === 'https:') return 'secure'
  if (url.protocol !== 'http:') return null
  const host = url.hostname
  if (host.startsWith('[')) return /^\[(::1\]|f[cd]|fe[89ab])/.test(host) ? 'local' : 'insecure'
  return !host.includes('.') || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254)(\.\d{1,3}){2,3}$|\.(local|localhost|lan|internal)$/.test(host) ? 'local' : 'insecure'
}
