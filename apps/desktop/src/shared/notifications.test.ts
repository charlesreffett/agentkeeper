import { describe, expect, it } from 'vitest'
import { isMuted, isNotificationReason, normalizeMutes, withMute } from './notifications'

const HERE = 'local~/w/app'
const THERE = 'rt-aaaaaaaa~/w/app'
const session = (projectPath: string | null, runtimeId = 'local') => ({ localId: `${runtimeId}~s`, projectPath })

describe('notification mutes', () => {
  it('mutes a project on one machine, not the same path on another', () => {
    const mutes = { projects: [HERE], runtimes: [] }
    expect(isMuted(mutes, session(HERE))).toBe(true)
    expect(isMuted(mutes, session(THERE, 'rt-aaaaaaaa'))).toBe(false)
    expect(isMuted(mutes, session('local~/w/app2'))).toBe(false)
    expect(isMuted(mutes, session(null))).toBe(false)
  })

  it('mutes everything on a machine, with or without a project', () => {
    const mutes = { projects: [], runtimes: ['rt-aaaaaaaa'] }
    expect(isMuted(mutes, session(THERE, 'rt-aaaaaaaa'))).toBe(true)
    expect(isMuted(mutes, session(null, 'rt-aaaaaaaa'))).toBe(true)
    expect(isMuted(mutes, session(HERE))).toBe(false)
  })

  it('adds a mute once and removes only that one', () => {
    const once = withMute(withMute({ projects: [THERE], runtimes: [] }, 'projects', HERE, true), 'projects', HERE, true)
    expect(once.projects).toEqual([THERE, HERE])
    expect(withMute(once, 'projects', HERE, false)).toEqual({ projects: [THERE], runtimes: [] })
  })

  it('repairs damaged settings', () => {
    expect(normalizeMutes(undefined)).toEqual({ projects: [], runtimes: [] })
    expect(normalizeMutes({ projects: [HERE, HERE, '/w/app', 'local~', 3], runtimes: ['local', 'server', null] }))
      .toEqual({ projects: [HERE], runtimes: ['local'] })
  })
})

it('accepts only known reasons', () => {
  expect(isNotificationReason('approval')).toBe(true)
  for (const value of ['constructor', '', undefined, 1]) expect(isNotificationReason(value)).toBe(false)
})
