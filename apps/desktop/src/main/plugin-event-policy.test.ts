import { describe, expect, it } from 'vitest'
import { filterPluginSubscription, normalizePluginEmittedEvent } from './plugin-event-policy'

describe('plugin event policy', () => {
  it('forces health events into the emitting plugin namespace', () => {
    expect(normalizePluginEmittedEvent('jira', 'plugin.healthy', { pluginId: 'github' }))
      .toEqual({ event: 'plugin.healthy', payload: { pluginId: 'jira' } })
    expect(normalizePluginEmittedEvent('jira', 'plugin.unhealthy', {
      pluginId: 'github',
      reason: 'auth',
    })).toEqual({ event: 'plugin.unhealthy', payload: { pluginId: 'jira', reason: 'auth' } })
  })

  it('rejects arbitrary emitted events', () => {
    expect(() => normalizePluginEmittedEvent('jira', 'settings.changed', {})).toThrow(
      'Plugin event cannot be emitted',
    )
  })

  it('accepts only provider-owned cleanup triggers with bounded payloads', () => {
    const merged = { repo: 'acme/repo', number: 42, headBranch: 'feature', baseBranch: 'main', headSha: 'a'.repeat(40) }
    expect(normalizePluginEmittedEvent('github', 'pullRequest.merged', merged))
      .toEqual({ event: 'pullRequest.merged', payload: merged })
    expect(() => normalizePluginEmittedEvent('jira', 'pullRequest.merged', merged)).toThrow()
    expect(() => normalizePluginEmittedEvent('github', 'pullRequest.merged', { ...merged, number: -1 })).toThrow()
    expect(() => normalizePluginEmittedEvent('github', 'pullRequest.merged', { ...merged, headSha: '' })).toThrow()
    const done = { workItemId: 'ADE-5', statusCategory: 'done' }
    expect(normalizePluginEmittedEvent('jira', 'workItem.statusChanged', done))
      .toEqual({ event: 'workItem.statusChanged', payload: done })
    expect(() => normalizePluginEmittedEvent('github', 'workItem.statusChanged', done)).toThrow()
  })

  it.each(['checksFailed', 'checksPassed', 'reviewReceived', 'changesRequested', 'approved', 'opened', 'closed'])(
    'validates and strips extra fields from pullRequest.%s', suffix => {
      const event = `pullRequest.${suffix}`
      const payload = { repo: 'org/repo', number: 1, headBranch: 'a', baseBranch: 'b', headSha: 'a'.repeat(40) }
      expect(normalizePluginEmittedEvent('github', event, { ...payload, logs: 'private' })).toEqual({ event, payload })
      expect(() => normalizePluginEmittedEvent('other', event, payload)).toThrow()
      for (const invalid of [{ repo: 'org/..' }, { number: 1.5 }, { headSha: 'a'.repeat(41) }, { headBranch: '' }]) {
        expect(() => normalizePluginEmittedEvent('github', event, { ...payload, ...invalid })).toThrow()
      }
    },
  )

  it('names the review only in review events', () => {
    const payload = { repo: 'org/repo', number: 1, headBranch: 'a', baseBranch: 'b', headSha: 'a'.repeat(40) }
    const reviewed = { ...payload, reviewId: 'PRR_kwDO-_1=' }
    for (const event of ['pullRequest.reviewReceived', 'pullRequest.changesRequested']) {
      expect(normalizePluginEmittedEvent('github', event, reviewed).payload).toEqual(reviewed)
      for (const reviewId of ['', 7, null, 'a b', 'a'.repeat(300)]) expect(() => normalizePluginEmittedEvent('github', event, { ...payload, reviewId })).toThrow()
    }
    expect(normalizePluginEmittedEvent('github', 'pullRequest.checksFailed', reviewed).payload).toEqual(payload)
  })

  it('delivers settings changes only to their owning plugin', () => {
    const own = { pluginId: 'jira', config: { project: 'APP' } }
    expect(filterPluginSubscription('jira', 'settings.changed', own)).toBe(own)
    expect(filterPluginSubscription('github', 'settings.changed', own)).toBeUndefined()
  })

  it('rejects subscriptions to host and lifecycle events', () => {
    expect(() => filterPluginSubscription('jira', 'session.started', {})).toThrow(
      'Plugin event cannot be observed',
    )
  })
})

