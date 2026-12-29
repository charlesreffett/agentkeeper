import type { MessageKey } from '@shared/i18n/messages'

export type SettingsSectionGroup = 'Settings' | 'Integrations' | 'System'

export interface SettingsSection {
  path: string
  labelKey: MessageKey
  icon: string
  group: SettingsSectionGroup
}

export const settingsSections: readonly SettingsSection[] = [
  { path: '/settings/general', labelKey: 'settings.sections.general', icon: 'Settings2', group: 'Settings' },
  { path: '/settings/models', labelKey: 'settings.sections.models', icon: 'Bot', group: 'Settings' },
  { path: '/settings/appearance', labelKey: 'settings.sections.appearance', icon: 'Palette', group: 'Settings' },
  { path: '/settings/plugins', labelKey: 'settings.sections.plugins', icon: 'Puzzle', group: 'Settings' },
  { path: '/settings/shortcuts', labelKey: 'settings.sections.shortcuts', icon: 'Keyboard', group: 'Settings' },
  { path: '/settings/voice', labelKey: 'settings.sections.voice', icon: 'Radio', group: 'Settings' },
  { path: '/settings/links', labelKey: 'settings.sections.links', icon: 'Globe', group: 'Settings' },
  { path: '/settings/policy', labelKey: 'settings.sections.policy', icon: 'ShieldCheck', group: 'Settings' },
  { path: '/settings/actions', labelKey: 'settings.sections.projectActions', icon: 'Wrench', group: 'Settings' },
  { path: '/settings/environments', labelKey: 'settings.sections.environments', icon: 'ServerIcon', group: 'Settings' },
  { path: '/settings/worktrees', labelKey: 'settings.sections.worktrees', icon: 'GitBranch', group: 'Settings' },
  { path: '/settings/remote', labelKey: 'settings.sections.remote', icon: 'Radio', group: 'Settings' },
  { path: '/settings/mcp', labelKey: 'settings.sections.mcp', icon: 'Plug', group: 'Integrations' },
  { path: '/settings/updates', labelKey: 'settings.sections.updates', icon: 'Download', group: 'System' },
  { path: '/settings/data', labelKey: 'settings.sections.data', icon: 'RotateCcw', group: 'System' },
]

// i18n-ignore: group ids; labels come from settings.groups
export const settingsGroups: readonly SettingsSectionGroup[] = ['Settings', 'Integrations', 'System']
