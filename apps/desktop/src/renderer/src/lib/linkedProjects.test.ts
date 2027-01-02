import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectRemote, RecentProject } from '@shared/ipc-contract'
import { BALANCE_DRAFTS, draftCopy, groupProjects, preferredCopy, projectCopies, projectLinkKey, rememberedRunOn, rememberRunOn, remoteKey } from './linkedProjects'

const project = (path: string, url?: string, remote: Partial<ProjectRemote> = {}): RecentProject => ({
  path, name: path.split('/').at(-1)!, lastOpenedAt: 0, remotes: url ? [{ name: 'origin', url, ...remote }] : [],
})

const local = project('local~/w/app', 'git@git.example:team/app.git')
const alpha = project('rt-aaaaaaaa~/home/a/app', 'https://git.example/team/app')
const beta = project('rt-bbbbbbbb~/home/b/app', 'ssh://git@git.example/Team/App.git')
const other = project('rt-bbbbbbbb~/home/b/other', 'git@git.example:team/other.git')

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } })
})

describe('remote keys', () => {
  it('names one repository the same for every way to write its URL', () => {
    for (const url of ['git@host.example:a/b.git', 'ssh://git@host.example:22/a/b', 'https://host.example/a/b.git/', 'https://user:secret@host.example/A/B']) {
      expect(remoteKey(url)).toBe('host.example/a/b')
    }
  })

  it('keeps other ports apart and ignores remotes no other machine could share', () => {
    expect(remoteKey('ssh://git@host.example:2222/a/b')).toBe('host.example:2222/a/b')
    for (const url of ['/srv/git/a.git', 'file:///srv/git/a.git', '../a', '']) expect(remoteKey(url)).toBeNull()
  })

  it('uses the resolved provider when an SSH alias hides the host', () => {
    const aliased = project('local~/w/x', 'git@work:me/x.git', { provider: 'github', repository: 'me/x' })
    const plain = project('rt-aaaaaaaa~/x', 'https://github.com/me/x', { provider: 'github', repository: 'me/x' })
    expect(projectLinkKey(aliased)).toBe(projectLinkKey(plain))
  })
})

describe('linked projects', () => {
  it('groups the copies on different machines and leaves the rest alone', () => {
    const plain = project('local~/w/notes')
    expect(groupProjects([local, other, alpha, plain, beta]).map(({ members }) => members)).toEqual([[local, alpha, beta], [other], [plain]])
  })

  it('does not guess between two clones on one machine', () => {
    const second = project('local~/w/app-2', 'git@git.example:team/app.git')
    expect(groupProjects([local, second, alpha])).toHaveLength(3)
    expect(projectCopies(local, [local, second, alpha])).toEqual([local, alpha])
  })

  it('does not link the same path without a shared remote', () => {
    const one = project('rt-aaaaaaaa~/srv/app')
    const two = project('rt-bbbbbbbb~/srv/app')
    expect(projectCopies(one, [one, two])).toEqual([one])
    expect(groupProjects([one, two])).toHaveLength(2)
  })
})

describe('where a new session runs', () => {
  const all = [local, alpha, beta, other]

  it('returns to the machine used last for any copy of the project', () => {
    expect(preferredCopy(local, all, () => true)).toBe(local)
    rememberRunOn(alpha, 'rt-bbbbbbbb')
    expect(preferredCopy(local, all, () => true)).toBe(beta)
    expect(preferredCopy(other, all, () => true)).toBe(other)
    expect(rememberedRunOn(null)).toBeNull()
  })

  it('takes a copy that is reachable when the remembered machine is down', () => {
    rememberRunOn(local, 'rt-bbbbbbbb')
    expect(preferredCopy(local, all, (id) => id !== 'rt-bbbbbbbb')).toBe(local)
    expect(preferredCopy(beta, all, (id) => id === 'rt-aaaaaaaa')).toBe(alpha)
  })

  it('remembers the machine of sessions without a project on its own', () => {
    rememberRunOn(null, 'rt-aaaaaaaa')
    expect(rememberedRunOn(null)).toBe('rt-aaaaaaaa')
    expect(rememberedRunOn(local)).toBeNull()
  })
})

it('balances only when enabled and never places a draft on an offline runtime', () => {
  const sessions = [{ localId: 'local~chat', status: 'running' }]
  const pick = (online: boolean) => draftCopy(local, [local, alpha], id => id === 'local' || online, sessions)
  expect(pick(true)).toBe(local)
  localStorage.setItem(BALANCE_DRAFTS, 'true')
  expect(pick(true)).toBe(alpha)
  expect(pick(false)).toBe(local)
})
