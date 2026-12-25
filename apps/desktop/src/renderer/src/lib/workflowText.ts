import { formatters, t } from '@/i18n'
import type { WorkflowTrigger } from '@shared/workflow'

export function triggerText(trigger: WorkflowTrigger): string {
  if ('manual' in trigger) return t('projectActions.workflows.trigger.manual')
  if ('schedule' in trigger) {
    const schedule = t('projectActions.workflows.trigger.schedule', { schedule: trigger.schedule, timeZone: trigger.tz })
    return trigger.catchUp === 'runOnce' ? `${schedule} · ${t('projectActions.workflows.trigger.runOnce')}` : schedule
  }
  const event = t(trigger.event === 'pullRequest.merged' ? 'projectActions.workflows.trigger.pullRequestMerged' : 'projectActions.workflows.trigger.workItemChanged')
  const conditions = Object.entries(trigger.where ?? {}).map(([name, value]) => `${name} = ${value}`).join(', ')
  return conditions ? `${event}, ${t('projectActions.workflows.trigger.where', { conditions })}` : event
}

/** Why a run started. Provider values are shown as plain text only. */
export function runCauseText(trigger: Record<string, unknown>): string {
  if (typeof trigger['scheduledAt'] === 'string') {
    return t('projectActions.workflows.ranBy.schedule', { time: formatters.value.dateTime(Date.parse(trigger['scheduledAt'])) })
  }
  const payload = (trigger['payload'] ?? {}) as Record<string, unknown>
  if (trigger['event'] === 'pullRequest.merged') {
    return t('projectActions.workflows.ranBy.pullRequest', { repo: String(payload['repo']), number: String(payload['number']) })
  }
  if (trigger['event'] === 'workItem.statusChanged') {
    return t('projectActions.workflows.ranBy.workItem', { id: String(payload['workItemId']), status: String(payload['statusCategory']) })
  }
  return t('projectActions.workflows.ranBy.manual')
}

const STATUSES = ['queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled', 'skipped'] as const

export function workflowStatusText(status: string): string {
  const known = STATUSES.find((candidate) => candidate === status)
  return known ? t(`projectActions.workflows.status.${known}`) : status
}
