import { createHash } from 'node:crypto'
import { normalizeShortcuts } from '../shared/shortcuts'
import { normalizeVoice } from '../shared/voice-settings'
import { normalizeBrowserSettings, DEFAULT_BROWSER_SETTINGS } from '../shared/browser'
import { ENVIRONMENT_ID } from '../shared/environments'
import { isRuntimeInstanceId } from './runtime/instance-id'
import { isEffortId, type AppSettings, type SavedRuntimeConnection, type SshConnectionInput } from '../shared/ipc-contract'
import { isRuntimeId, LOCAL_RUNTIME_ID } from '../shared/runtime-identity'
import { normalizeMutes } from '../shared/notifications'
import { DEFAULT_LOCALE, MATCH_SYSTEM_FORMAT, isValidFormatTag } from '../shared/i18n/locales'
import { isUiLocale } from '../shared/i18n/messages'
import { DEFAULT_SESSION_LANGUAGE, isSessionLanguageSetting } from '../shared/session-language'
import { DEFAULT_ENDPOINTS, normalizeRemoteEndpoint } from './remote/endpoint-settings'
import { CODE_FONT_SIZE, DEFAULT_THEMES, UI_FONT_SIZE, clampFontSize, normalizeThemeSettings } from '../shared/theme'

export const DEFAULTS: AppSettings = {
  runtimeConnections: [],
  shortcuts: {},
  voice: normalizeVoice(),
  browser: DEFAULT_BROWSER_SETTINGS,
  locale: DEFAULT_LOCALE,
  localeChosen: false,
  regionalFormat: MATCH_SYSTEM_FORMAT,
  defaultSessionLanguage: DEFAULT_SESSION_LANGUAGE,
  pluginDeveloperMode: false,
  defaultModel: 'default',
  defaultEffort: 'medium',
  defaultUseWorktree: false,
  autoOpenDiff: true,
  keepRuntimeRunning: false,
  keepComputerAwake: false,
  keepRunningOffered: false,
  composerPredictionsEnabled: false,
  sessionOrchestrationEnabled: false,
  midTurnDelivery: 'queue' as const,
  taskCleanupTrigger: 'ask' as const,
  sessionExpiryEnabled: false,
  sessionExpiryDays: 14,
  usageRetentionDays: 90,
  usagePendingPruneAfter: null,
  theme: 'dark',
  themes: DEFAULT_THEMES,
  uiFontSize: UI_FONT_SIZE.default,
  codeFontSize: CODE_FONT_SIZE.default,
  translucentSidebar: false,
  pointerCursors: true,
  notifications: 'all',
  notificationAttentionOnly: false,
  notificationSound: 'chime',
  notificationBadge: true,
  notificationMutes: { projects: [], runtimes: [] },
  mcpServers: [],
  harnessId: 'claude-code',
  harnessBins: {},
  harnessConfig: {},
  customModels: {},
  mobileServer: DEFAULT_ENDPOINTS.mobile,
  mcpEndpoint: DEFAULT_ENDPOINTS.mcp,
  gitSwitchWithoutSoftReject: false,
  lastUsedModels: {},
  harnessUpdateChecks: true,
}

const MID_TURN_DELIVERY_VALUES: AppSettings['midTurnDelivery'][] = ['queue', 'steer']
const THEME_VALUES: AppSettings['theme'][] = ['system', 'light', 'dark']
const NOTIFICATIONS_VALUES: AppSettings['notifications'][] = ['all', 'notification-only', 'sound-only', 'toast', 'disabled']
const NOTIFICATION_SOUND_VALUES: AppSettings['notificationSound'][] = ['chime', 'bell', 'ping', 'ding', 'pulse']

// user@host, a Host alias, or ssh://user@host:port; never something ssh would read as an option.
const SSH_TARGET = /^(?!-)[A-Za-z0-9._@:%/\[\]-]{1,255}$/
function validTarget(value: string): boolean {
  if (!value.startsWith('https://')) return !/^https?:/i.test(value) && SSH_TARGET.test(value)
  const url = URL.parse(value)
  return url?.origin === value
}
const PROFILE = /^[a-z0-9][a-z0-9_-]{0,31}$/

/** Null when the target could become an ssh option or its environment is damaged; other unsafe parts are dropped. */
export function normalizeSshConnection(value: unknown): SshConnectionInput | null {
  const raw = value as Partial<SshConnectionInput> | null | undefined
  if (typeof raw?.target !== 'string' || !validTarget(raw.target.trim())) return null
  const out: SshConnectionInput = { target: raw.target.trim() }
  if (raw.alternateTargets !== undefined) {
    if (raw.environment !== undefined || !Array.isArray(raw.alternateTargets)) return null
    const targets = new Set<string>()
    for (const target of raw.alternateTargets) {
      if (typeof target !== 'string' || !validTarget(target.trim())) return null
      if (target.trim() !== out.target) targets.add(target.trim())
    }
    if (targets.size) out.alternateTargets = [...targets]
  }
  if (raw.managedInstall === true && !raw.environment && !raw.remoteCommand) out.managedInstall = true
  if (typeof raw.profile === 'string' && PROFILE.test(raw.profile)) out.profile = raw.profile
  if (typeof raw.remoteCommand === 'string' && /^[A-Za-z0-9._/~-]{1,512}$/.test(raw.remoteCommand.trim())) out.remoteCommand = raw.remoteCommand.trim()
  if (typeof raw.name === 'string' && raw.name.trim()) out.name = raw.name.trim().slice(0, 60)
  if (raw.environment !== undefined) {
    if (!SSH_TARGET.test(out.target)) return null
    const { id, identity, managedBy } = raw.environment ?? {}
    // Without its environment the target would fall back to the user's known_hosts and keys.
    if (typeof id !== 'string' || !ENVIRONMENT_ID.test(id) || (identity !== 'agentkeeper' && identity !== 'user') || !isRuntimeId(managedBy)) return null
    out.environment = { id, identity, managedBy }
  }
  return out
}

/** The same connection gets the same id when it is removed and added again, so its tabs and drafts are found. */
export function runtimeIdFor(connection: SshConnectionInput, taken: ReadonlySet<string> = new Set()): string {
  const { environment } = connection
  // An environment's address can change, and later belong to another machine, which must not get its cookies.
  const identity = environment
    ? ['', 'environment', environment.managedBy, environment.id]
    : [connection.target, connection.profile ?? '', connection.remoteCommand ?? '']
  for (let salt = 0; ; salt++) {
    const key = [...identity, ...(salt ? [salt] : [])].join('\0')
    const id = `rt-${createHash('sha256').update(key).digest('hex').slice(0, 8)}`
    if (!taken.has(id)) return id
  }
}

export function normalizeRuntimeConnections(value: unknown, legacy?: unknown): SavedRuntimeConnection[] {
  if (!Array.isArray(value)) {
    // Before several runtimes could be used at once there was one `runtimeConnection`.
    const previous = (legacy as { kind?: unknown } | null | undefined)?.kind === 'ssh' ? normalizeSshConnection(legacy) : null
    return previous && !previous.target.startsWith('https://') ? [{ id: runtimeIdFor(previous), ...previous, enabled: true }] : []
  }
  const seen = new Set<string>()
  return value.flatMap((entry: Partial<SavedRuntimeConnection> | null) => {
    const connection = normalizeSshConnection(entry)
    if (!connection || !isRuntimeId(entry?.id) || entry.id === LOCAL_RUNTIME_ID || seen.has(entry.id)) return []
    if (entry.instanceId !== undefined && !isRuntimeInstanceId(entry.instanceId)) return []
    if (!entry.instanceId && connection.target.startsWith('https://')) return []
    if (!entry.instanceId) delete connection.alternateTargets
    seen.add(entry.id)
    const enabled = entry.enabled !== false
    const paused = !enabled && connection.environment && (entry.paused === 'stopping' || entry.paused === 'suspended') ? entry.paused : undefined
    return [{ id: entry.id, ...connection, ...(entry.instanceId ? { instanceId: entry.instanceId } : {}), enabled, ...(paused ? { paused } : {}) }]
  })
}

/** Fills defaults and repairs stale or hand-edited values. */
export function normalizeSettings(parsed: Partial<AppSettings>, packaged: boolean): AppSettings {
  const merged = { ...DEFAULTS, ...parsed }
  const legacy = (parsed.voice as { pushToTalkShortcut?: unknown } | undefined)?.pushToTalkShortcut
  merged.shortcuts = normalizeShortcuts(parsed.shortcuts ?? (legacy === 'Control+Space' ? { pushToTalk: legacy } : {}), process.platform === 'darwin')
  merged.voice = normalizeVoice(parsed.voice)
  merged.browser = normalizeBrowserSettings(parsed.browser)
  // Developer mode is enabled only by the dedicated, native-confirmed setter.
  // Missing or malformed persisted values must never become truthy by coercion.
  merged.pluginDeveloperMode = parsed.pluginDeveloperMode === true
  // A catalog removed by a downgrade, or the pseudo-locale in a packaged
  // build, drops back to detection rather than pinning English.
  if (!isUiLocale(merged.locale, !packaged)) {
    merged.locale = DEFAULTS.locale
    merged.localeChosen = false
  }
  merged.localeChosen = merged.localeChosen === true
  if (typeof merged.regionalFormat !== 'string' || (merged.regionalFormat !== MATCH_SYSTEM_FORMAT && !isValidFormatTag(merged.regionalFormat))) {
    merged.regionalFormat = MATCH_SYSTEM_FORMAT
  }
  if (!isSessionLanguageSetting(merged.defaultSessionLanguage)) {
    merged.defaultSessionLanguage = DEFAULTS.defaultSessionLanguage
  }
  // Guard against stale / malformed data on disk (e.g. an older
  // settings.json written before `defaultEffort` existed, or a manual
  // edit). Fall back to the default for any invalid effort value.
  if (!isEffortId(merged.defaultEffort)) {
    merged.defaultEffort = DEFAULTS.defaultEffort
  }
  if (!MID_TURN_DELIVERY_VALUES.includes(merged.midTurnDelivery)) {
    merged.midTurnDelivery = DEFAULTS.midTurnDelivery
  }
  if (!(['ask', 'automatic', 'off'] as const).includes(merged.taskCleanupTrigger)) {
    merged.taskCleanupTrigger = DEFAULTS.taskCleanupTrigger
  }
  if (!THEME_VALUES.includes(merged.theme)) {
    merged.theme = DEFAULTS.theme
  }
  merged.themes = normalizeThemeSettings(parsed.themes)
  merged.uiFontSize = clampFontSize(merged.uiFontSize, UI_FONT_SIZE)
  merged.codeFontSize = clampFontSize(merged.codeFontSize, CODE_FONT_SIZE)
  merged.translucentSidebar = merged.translucentSidebar === true
  merged.pointerCursors = merged.pointerCursors !== false
  merged.autoOpenDiff = parsed.autoOpenDiff !== false
  merged.keepRuntimeRunning = parsed.keepRuntimeRunning === true
  merged.keepComputerAwake = parsed.keepComputerAwake === true
  merged.keepRunningOffered = parsed.keepRunningOffered === true
  merged.composerPredictionsEnabled = parsed.composerPredictionsEnabled === true
  merged.sessionOrchestrationEnabled = parsed.sessionOrchestrationEnabled === true
  merged.notificationAttentionOnly = parsed.notificationAttentionOnly === true
  merged.notificationBadge = parsed.notificationBadge !== false
  merged.notificationMutes = normalizeMutes(parsed.notificationMutes)
  merged.harnessUpdateChecks = parsed.harnessUpdateChecks !== false
  if (!NOTIFICATIONS_VALUES.includes(merged.notifications)) {
    merged.notifications = DEFAULTS.notifications
  }
  if (!NOTIFICATION_SOUND_VALUES.includes(merged.notificationSound)) {
    merged.notificationSound = DEFAULTS.notificationSound
  }
  if (merged.usageRetentionDays !== null && !(Number.isInteger(merged.usageRetentionDays) && merged.usageRetentionDays > 0)) {
    merged.usageRetentionDays = DEFAULTS.usageRetentionDays
  }
  if (merged.usagePendingPruneAfter !== null && typeof merged.usagePendingPruneAfter !== 'number') {
    merged.usagePendingPruneAfter = null
  }
  if (!Array.isArray(merged.mcpServers)) {
    merged.mcpServers = []
  }
  // Kept until startup moves it into the token store.
  const secretKey = parsed.mobileServer?.secretKey
  merged.mobileServer = { ...normalizeRemoteEndpoint('mobile', parsed.mobileServer), ...(secretKey ? { secretKey } : {}) }
  merged.mcpEndpoint = normalizeRemoteEndpoint('mcp', parsed.mcpEndpoint)
  merged.runtimeConnections = normalizeRuntimeConnections(parsed.runtimeConnections, (parsed as { runtimeConnection?: unknown }).runtimeConnection)
  return merged
}

// Untouched theme slots stay off disk so a future change to the default
// theme reaches users who never customized it.
export function themesForDisk(themes: AppSettings['themes']): Partial<AppSettings['themes']> {
  const out: Partial<AppSettings['themes']> = {}
  for (const variant of ['light', 'dark'] as const) {
    if (JSON.stringify(themes[variant]) !== JSON.stringify(DEFAULT_THEMES[variant])) out[variant] = themes[variant]
  }
  return out
}

