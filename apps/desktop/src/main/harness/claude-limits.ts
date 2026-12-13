import type { SDKControlGetUsageResponse, SDKRateLimitInfo } from '@anthropic-ai/claude-agent-sdk'
import type { HarnessLimitSnapshot, HarnessLimitWindow } from '@agentkeeper/core'
import { t } from '../translate'
import { limitWindowLabel } from './limit-labels'

const WEEK_MINUTES = 7 * 24 * 60

// Model names are product names; `apps` is a word and is translated on read.
const WINDOWS: Record<string, { windowMinutes: number; scope?: string }> = {
  five_hour: { windowMinutes: 300 },
  seven_day: { windowMinutes: WEEK_MINUTES },
  seven_day_opus: { windowMinutes: WEEK_MINUTES, scope: 'Opus' },
  seven_day_sonnet: { windowMinutes: WEEK_MINUTES, scope: 'Sonnet' },
  seven_day_oauth_apps: { windowMinutes: WEEK_MINUTES, scope: 'apps' },
}

function windowScope(meta: { scope?: string }): string | undefined {
  return meta.scope === 'apps' ? t('harness.limits.apps') : meta.scope
}

export function claudeWindowLabel(id: string | undefined): string | null {
  const meta = id ? WINDOWS[id] : undefined
  return meta ? limitWindowLabel(meta.windowMinutes, windowScope(meta)) : null
}

function percent(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function isoMs(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function planLabel(subscription: string | null | undefined): string | null {
  if (!subscription) return null
  return subscription.charAt(0).toUpperCase() + subscription.slice(1)
}

/** `get_usage` is marked experimental in the SDK, so every field is read
 *  defensively and an unexpected shape degrades to "unavailable". */
export function claudeLimitsFromUsage(response: unknown, now = Date.now()): HarnessLimitSnapshot {
  const r = response as Partial<SDKControlGetUsageResponse> | null
  if (!r || typeof r !== 'object') {
    return { available: false, reason: t('harness.limits.claudeNotReported'), windows: [], capturedAt: now }
  }
  const plan = planLabel(r.subscription_type)
  if (!r.rate_limits_available || !r.rate_limits) {
    return {
      available: false,
      reason: r.subscription_type
        ? t('harness.limits.notAvailableForLogin')
        : t('harness.limits.subscriptionOnly'),
      plan,
      windows: [],
      capturedAt: now,
    }
  }

  const limits = r.rate_limits as Record<string, unknown>
  const windows: HarnessLimitWindow[] = []
  for (const [id, meta] of Object.entries(WINDOWS)) {
    const w = limits[id] as { utilization?: unknown; resets_at?: unknown } | null | undefined
    const used = percent(w?.utilization)
    if (used === null) continue
    const scope = windowScope(meta)
    windows.push({ id, label: limitWindowLabel(meta.windowMinutes, scope), ...(scope ? { scope } : {}), usedPercent: used, windowMinutes: meta.windowMinutes, resetsAt: isoMs(w?.resets_at) })
  }
  const scoped = Array.isArray(limits['model_scoped']) ? limits['model_scoped'] as Array<Record<string, unknown>> : []
  for (const w of scoped) {
    const used = percent(w['utilization'])
    const name = typeof w['display_name'] === 'string' ? w['display_name'] : null
    if (used === null || !name) continue
    windows.push({
      id: `model_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      label: limitWindowLabel(WEEK_MINUTES, name),
      scope: name,
      usedPercent: used,
      windowMinutes: WEEK_MINUTES,
      resetsAt: isoMs(w['resets_at']),
    })
  }
  const extra = limits['extra_usage'] as { is_enabled?: unknown; utilization?: unknown } | null | undefined
  const extraUsed = extra?.is_enabled === true ? percent(extra.utilization) : null
  if (extraUsed !== null) {
    windows.push({ id: 'extra_usage', label: t('harness.limits.extraUsage'), usedPercent: extraUsed, windowMinutes: null, resetsAt: null })
  }
  return { available: true, plan, windows, capturedAt: now }
}

/** Applies a streamed `rate_limit_event` to the last snapshot. Events carry
 *  one window at a time, so only that window changes. */
export function applyClaudeRateLimitEvent(snapshot: HarnessLimitSnapshot | null, info: SDKRateLimitInfo, now = Date.now()): HarnessLimitSnapshot | null {
  const id = info.rateLimitType
  const used = percent(info.utilization)
  // Overage buckets arrive unnamed; get_usage reports them properly on the next probe.
  if (!id || used === null || !(id in WINDOWS)) return snapshot
  const meta = WINDOWS[id]!
  const scope = windowScope(meta)
  const window: HarnessLimitWindow = {
    id,
    label: limitWindowLabel(meta.windowMinutes, scope),
    ...(scope ? { scope } : {}),
    // Stream utilization is a 0–1 fraction; get_usage reports 0–100.
    usedPercent: used * 100,
    windowMinutes: meta.windowMinutes,
    resetsAt: typeof info.resetsAt === 'number' ? info.resetsAt * 1000 : null,
  }
  const base: HarnessLimitSnapshot = snapshot ?? { available: true, plan: null, windows: [], capturedAt: now }
  const windows = base.windows.some((w) => w.id === id)
    ? base.windows.map((w) => (w.id === id ? window : w))
    : [...base.windows, window]
  return { ...base, available: true, reason: undefined, windows, capturedAt: now }
}
