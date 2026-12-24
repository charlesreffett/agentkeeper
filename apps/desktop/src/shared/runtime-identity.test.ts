import { describe, expect, it } from 'vitest'
import { displayPath, isRuntimeId, isRuntimeRef, parseRef, rawOf, runtimeOf, runtimeRef, RuntimeRefError, scopeProject, scopeRef } from './runtime-identity'

const SERVER = 'rt-abcd1234'

describe('runtime refs', () => {
  it('keeps the same raw id on two runtimes apart', () => {
    expect(runtimeRef('local', 'session-1')).not.toBe(runtimeRef(SERVER, 'session-1'))
    expect(parseRef(runtimeRef(SERVER, '/srv/app~old'))).toEqual({ runtimeId: SERVER, raw: '/srv/app~old' })
  })

  it('refuses raw values instead of assuming the local runtime', () => {
    expect(() => runtimeOf('session-1')).toThrow(RuntimeRefError)
    expect(() => rawOf('~/project')).toThrow(RuntimeRefError)
    expect(() => parseRef('rt-short~x')).toThrow(RuntimeRefError)
    expect(isRuntimeRef('/home/local~backup')).toBe(false)
  })

  it('refuses to qualify twice or with something that is not a runtime id', () => {
    expect(() => runtimeRef('local', runtimeRef(SERVER, 'a'))).toThrow(RuntimeRefError)
    expect(() => runtimeRef('server', 'a')).toThrow(RuntimeRefError)
    expect(isRuntimeId('rt-ABCD1234')).toBe(false)
  })

  it('names the runtime of a scope without a project', () => {
    const general = scopeRef(SERVER, null)
    expect(runtimeOf(general)).toBe(SERVER)
    expect(scopeProject(general)).toBeNull()
    const project = runtimeRef(SERVER, '/srv/app')
    expect(scopeProject(scopeRef(SERVER, project))).toBe(project)
    expect(() => scopeRef('local', project)).toThrow(RuntimeRefError)
  })

  it('shows paths without the runtime', () => {
    expect(displayPath(runtimeRef(SERVER, '/srv/app'))).toBe('/srv/app')
    expect(displayPath('/srv/app')).toBe('/srv/app')
  })
})
