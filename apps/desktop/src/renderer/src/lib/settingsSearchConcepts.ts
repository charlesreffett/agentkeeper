import type { MessageKey } from '@shared/i18n/messages'

// Concepts connect user vocabulary and intent phrases to stable setting keys.
// Vocabulary lives in the locale catalogs, not in the matching algorithm.
export const settingsSearchConcepts: { termsKey: MessageKey; keys: string[] }[] = [
  { termsKey: 'settings.searchTerms.fontSize', keys: ['settings.appearance.textSize', 'settings.appearance.uiFontSize', 'settings.appearance.codeFontSize'] },
  { termsKey: 'settings.searchTerms.font', keys: ['settings.appearance.uiFont', 'settings.appearance.codeFont'] },
  { termsKey: 'settings.searchTerms.theme', keys: ['settings.appearance.theme', 'settings.appearance.colorScheme'] },
  { termsKey: 'settings.searchTerms.notifications', keys: ['settings.general.sessionNotifications', 'settings.general.notifications', 'settings.general.attentionOnly', 'settings.general.badge', 'settings.general.muted'] },
  { termsKey: 'settings.searchTerms.sound', keys: ['settings.general.sound', 'settings.general.sessionNotifications', 'settings.general.muted'] },
  { termsKey: 'settings.searchTerms.language', keys: ['settings.language.language', 'settings.language.sessionLanguage'] },
  { termsKey: 'settings.searchTerms.region', keys: ['settings.language.regionalFormat'] },
  { termsKey: 'settings.searchTerms.cleanup', keys: ['settings.general.autoDelete', 'settings.general.ageLimit', 'settings.retention.keep', 'settings.retention.title', 'settings.storage.title'] },
  { termsKey: 'settings.searchTerms.models', keys: ['settings.models.harnessAndModel', 'settings.models.available'] },
  { termsKey: 'settings.searchTerms.reasoning', keys: ['settings.models.defaultEffort'] },
  { termsKey: 'settings.searchTerms.worktree', keys: ['settings.general.useWorktree'] },
  { termsKey: 'settings.searchTerms.permissions', keys: ['settings.policy.globalTitle', 'settings.policy.projectTitle', 'projectActions.settings.trustTitle'] },
  { termsKey: 'settings.searchTerms.voice', keys: ['settings.voice.conversation'] },
  { termsKey: 'settings.searchTerms.remote', keys: ['settings.remote.mobileTitle', 'settings.remote.tokensTitle'] },
  { termsKey: 'settings.searchTerms.updates', keys: ['settings.updates.autoCheck', 'settings.updates.harnesses'] },
]
