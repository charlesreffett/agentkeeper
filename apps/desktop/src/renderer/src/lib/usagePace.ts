import type { HarnessLimitWindow } from '../../../shared/ipc-contract'
import { formatters, t } from '@/i18n'

export interface WindowPace {
  /** Utilization to display; 0 once the reported window has already reset. */
  used: number
  /** Share of the window elapsed, 0–1; null without a reset time or length. */
  elapsed: number | null
  status: 'reset' | 'over' | 'on' | 'unknown'
  /** Utilization at reset if the current rate holds. */
  projected: number | null
  /** When the limit is reached at the current rate, if before reset. */
  limitAt: number | null
  severity: 'normal' | 'warning' | 'critical'
}

// Projections from the first few minutes of a window are mostly noise.
const MIN_ELAPSED_FOR_PROJECTION = 0.1
const PACE_TOLERANCE = 0.05

export function paceOf(w: HarnessLimitWindow, now = Date.now()): WindowPace {
  if (w.resetsAt !== null && w.resetsAt <= now) {
    return { used: 0, elapsed: null, status: 'reset', projected: null, limitAt: null, severity: 'normal' }
  }
  const used = w.usedPercent
  if (w.resetsAt === null || !w.windowMinutes) {
    return { used, elapsed: null, status: 'unknown', projected: null, limitAt: null, severity: used >= 100 ? 'critical' : used >= 80 ? 'warning' : 'normal' }
  }
  const length = w.windowMinutes * 60_000
  const start = w.resetsAt - length
  const elapsed = Math.min(1, Math.max(0, (now - start) / length))
  const projected = elapsed >= MIN_ELAPSED_FOR_PROJECTION ? used / elapsed : null
  const status = used / 100 > elapsed + PACE_TOLERANCE ? 'over' : 'on'
  const limitAt = projected !== null && projected > 100 && used > 0 && used < 100
    ? start + ((now - start) * 100) / used
    : null
  const severity = used >= 100 ? 'critical' : used >= 80 || (status === 'over' && projected !== null && projected >= 100) ? 'warning' : 'normal'
  return { used, elapsed, status, projected, limitAt, severity }
}

export function formatClock(ms: number, now = Date.now()): string {
  const sameDay = new Date(now).toDateString() === new Date(ms).toDateString()
  return sameDay
    ? formatters.value.time(ms, { hour: 'numeric', minute: '2-digit' })
    : formatters.value.dateTime(ms, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

/** The window closest to blocking work, for the sidebar glance. */
export function tightestWindow(windows: HarnessLimitWindow[], now = Date.now()): { window: HarnessLimitWindow; pace: WindowPace } | null {
  let best: { window: HarnessLimitWindow; pace: WindowPace } | null = null
  for (const w of windows) {
    const pace = paceOf(w, now)
    if (!best || pace.used > best.pace.used) best = { window: w, pace }
  }
  return best
}

/** Compact window name for tight spaces: `5h`, `Week`, `Opus wk`. */
export function shortWindowLabel(w: HarnessLimitWindow): string {
  if (w.windowMinutes === 300) return formatters.value.duration({ hours: 5 })
  // Matches the English label the main process still sends; moves with 2h.
  const scoped = /^Weekly · (.+)$/.exec(w.label)
  if (scoped) return t('usage.window.scopedWeek', { scope: scoped[1]! })
  if (w.windowMinutes === 10080) return t('usage.window.week')
  return w.label
}
