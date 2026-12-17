import { t } from '@/i18n'

/** Harnesses report effort levels as open-ended ids, so an unknown one falls
 *  back to its own name. */
export function effortLabel(level: string): string {
  switch (level) {
    case 'low': return t('sessions.effort.levels.low')
    case 'medium': return t('sessions.effort.levels.medium')
    case 'high': return t('sessions.effort.levels.high')
    case 'xhigh': return t('sessions.effort.levels.xhigh')
    case 'max': return t('sessions.effort.levels.max')
    default: return level.charAt(0).toUpperCase() + level.slice(1)
  }
}
