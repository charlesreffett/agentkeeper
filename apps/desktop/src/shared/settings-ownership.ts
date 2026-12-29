import type { AppSettings } from './ipc-contract'

export type SettingsOwner = 'runtime' | 'client'

/**
 * Who writes each setting. Runtime settings live in the runtime's
 * settings.json and change only through `settings.update`; client settings
 * live in the desktop's client-settings.json. A remote runtime therefore
 * never sees this machine's theme, and this machine never writes the
 * runtime's harness configuration behind its back.
 */
export const SETTINGS_OWNERS = {
  runtimeConnections: 'client',
  browser: 'client',
  shortcuts: 'client',
  voice: 'client',
  locale: 'client',
  localeChosen: 'client',
  regionalFormat: 'client',
  pluginDeveloperMode: 'client',
  theme: 'client',
  themes: 'client',
  uiFontSize: 'client',
  codeFontSize: 'client',
  translucentSidebar: 'client',
  pointerCursors: 'client',
  notifications: 'client',
  notificationAttentionOnly: 'client',
  notificationSound: 'client',
  notificationBadge: 'client',
  notificationMutes: 'client',
  autoOpenDiff: 'client',
  keepRuntimeRunning: 'client',
  keepComputerAwake: 'client',
  keepRunningOffered: 'client',
  midTurnDelivery: 'client',
  mobileServer: 'runtime',
  mcpEndpoint: 'runtime',
  defaultSessionLanguage: 'runtime',
  defaultModel: 'runtime',
  defaultEffort: 'runtime',
  defaultUseWorktree: 'runtime',
  composerPredictionsEnabled: 'runtime',
  sessionOrchestrationEnabled: 'runtime',
  taskCleanupTrigger: 'runtime',
  sessionExpiryEnabled: 'runtime',
  sessionExpiryDays: 'runtime',
  usageRetentionDays: 'runtime',
  usagePendingPruneAfter: 'runtime',
  mcpServers: 'runtime',
  harnessId: 'runtime',
  harnessBins: 'runtime',
  harnessConfig: 'runtime',
  customModels: 'runtime',
  gitSwitchWithoutSoftReject: 'runtime',
  harnessUpdateChecks: 'runtime',
  lastUsedModels: 'runtime',
} as const satisfies Record<keyof AppSettings, SettingsOwner>

type Owners = typeof SETTINGS_OWNERS
export type RuntimeSettingKey = { [K in keyof Owners]: Owners[K] extends 'runtime' ? K : never }[keyof Owners]
export type ClientSettingKey = { [K in keyof Owners]: Owners[K] extends 'client' ? K : never }[keyof Owners]
export type RuntimeSettings = Pick<AppSettings, RuntimeSettingKey>
export type ClientSettings = Pick<AppSettings, ClientSettingKey>

export const RUNTIME_SETTING_KEYS = (Object.keys(SETTINGS_OWNERS) as Array<keyof Owners>).filter((key): key is RuntimeSettingKey => SETTINGS_OWNERS[key] === 'runtime')
export const CLIENT_SETTING_KEYS = (Object.keys(SETTINGS_OWNERS) as Array<keyof Owners>).filter((key): key is ClientSettingKey => SETTINGS_OWNERS[key] === 'client')

export function pickSettings<K extends keyof AppSettings>(source: Partial<AppSettings>, keys: readonly K[]): Partial<Pick<AppSettings, K>> {
  const out: Partial<Pick<AppSettings, K>> = {}
  for (const key of keys) if (Object.hasOwn(source, key) && source[key] !== undefined) out[key] = source[key]
  return out
}

export function splitSettingsPatch(patch: Partial<AppSettings>): { runtime: Partial<RuntimeSettings>; client: Partial<ClientSettings> } {
  return { runtime: pickSettings(patch, RUNTIME_SETTING_KEYS), client: pickSettings(patch, CLIENT_SETTING_KEYS) }
}

/** Result of reading or updating runtime settings. */
export interface RuntimeSettingsState {
  revision: number
  settings: RuntimeSettings
}

export interface RuntimeSettingsUpdate {
  patch: Partial<RuntimeSettings>
  /** The revision the patch was made against; a stale one is a conflict. Omit to apply regardless. */
  baseRevision?: number
}

/** Runtime methods for settings, outside the IPC channel list. */
export const RUNTIME_SETTINGS_METHODS = {
  get: 'settings.get',
  update: 'settings.update',
} as const
