import {normalizeVoice} from "../shared/voice-settings"
import { runtimePaths, runtimeInfo } from './runtime/environment'
import { DEFAULT_BROWSER_SETTINGS, normalizeBrowserSettings } from '../shared/browser'
import fs from 'node:fs'
import path from 'node:path'
import {
  isEffortId,
  type AppSettings,
} from '../shared/ipc-contract'
import { DEFAULT_LOCALE, MATCH_SYSTEM_FORMAT, isValidFormatTag } from '../shared/i18n/locales'
import { isUiLocale } from '../shared/i18n/messages'
import { DEFAULT_SESSION_LANGUAGE, isSessionLanguageSetting } from '../shared/session-language'
import { DEFAULT_ENDPOINTS, normalizeRemoteEndpoint } from './remote/endpoint-settings'
import { CODE_FONT_SIZE, DEFAULT_THEMES, UI_FONT_SIZE, clampFontSize, normalizeThemeSettings } from '../shared/theme'

const DEFAULTS: AppSettings = {
 voice:normalizeVoice(),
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

function filePath() {
  return path.join(runtimePaths().userData, 'settings.json')
}

function read(): AppSettings {
  try {
    const raw = fs.readFileSync(filePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<AppSettings>
    const merged = { ...DEFAULTS, ...parsed }
 merged.voice=normalizeVoice(parsed.voice)
    merged.browser = normalizeBrowserSettings(parsed.browser)
    // Developer mode is enabled only by the dedicated, native-confirmed setter.
    // Missing or malformed persisted values must never become truthy by coercion.
    merged.pluginDeveloperMode = parsed.pluginDeveloperMode === true
    // A catalog removed by a downgrade, or the pseudo-locale in a packaged
    // build, drops back to detection rather than pinning English.
    if (!isUiLocale(merged.locale, !runtimeInfo().packaged)) {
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
    merged.composerPredictionsEnabled = parsed.composerPredictionsEnabled === true
    merged.sessionOrchestrationEnabled = parsed.sessionOrchestrationEnabled === true
    merged.notificationAttentionOnly = parsed.notificationAttentionOnly === true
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
    return merged
  } catch {
    return { ...DEFAULTS }
  }
}

// Untouched theme slots stay off disk so a future change to the default
// theme reaches users who never customized it.
function themesForDisk(themes: AppSettings['themes']): Partial<AppSettings['themes']> {
  const out: Partial<AppSettings['themes']> = {}
  for (const variant of ['light', 'dark'] as const) {
    if (JSON.stringify(themes[variant]) !== JSON.stringify(DEFAULT_THEMES[variant])) out[variant] = themes[variant]
  }
  return out
}

function write(data: AppSettings): void {
  const f = filePath()
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, JSON.stringify({ ...data, themes: themesForDisk(data.themes) }, null, 2))
}

export const settingsStore = {
  get(): AppSettings {
    return read()
  },
  set(partial: Partial<AppSettings>): AppSettings {
    const next = { ...read(), ...partial }
 next.voice=normalizeVoice(next.voice)
    next.browser = normalizeBrowserSettings(next.browser)
    if (partial.themes) next.themes = normalizeThemeSettings(partial.themes)
    next.uiFontSize = clampFontSize(next.uiFontSize, UI_FONT_SIZE)
    next.codeFontSize = clampFontSize(next.codeFontSize, CODE_FONT_SIZE)
    write(next)
    return next
  },
  setPluginDeveloperMode(enabled: boolean): AppSettings {
    return this.set({ pluginDeveloperMode: enabled === true })
  },
}
