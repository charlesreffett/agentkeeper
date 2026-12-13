import { t } from '../translate'

/** Display name for a plan-limit window, from its length and optional scope. */
export function limitWindowLabel(windowMinutes: number | null, scope?: string): string {
  if (scope) return t('harness.limits.weeklyScoped', { scope })
  if (windowMinutes === null) return t('harness.limits.usageLimit')
  if (windowMinutes === 300) return t('harness.limits.fiveHour')
  if (windowMinutes === 10080) return t('harness.limits.weekly')
  return windowMinutes % 1440 === 0
    ? t('harness.limits.days', {}, windowMinutes / 1440)
    : t('harness.limits.hours', {}, Math.round(windowMinutes / 60))
}

/** "Harness exited with code 1" or "… with signal SIGTERM". */
export function harnessExitText(code: number | null, signal: string | null): string {
  return signal ? t('harness.exit.signal', { signal }) : t('harness.exit.code', { code: String(code) })
}
