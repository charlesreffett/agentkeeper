import { expect, it } from 'vitest'
import type { RemoteTarget } from '../shared/remote-assignment'
import { chooseWorker, repositoryId } from './worker-placement'

const repo = (url: string) => repositoryId({ remotes: [{ name: 'origin', url }] })
const repository = repo('git@example.test:me/app.git')
const target = (linkId: string, activeWorkers: number): RemoteTarget => ({
  linkId, activeWorkers, policy: { shared: false, delegate: false }, sourceId: 'local',
  peer: { host: linkId, owner: 'alice', peerId: linkId, profile: 'default' },
  harnesses: [{ id: 'codex', models: ['model'] }],
  projects: [{ name: 'other', id: linkId + '-project', repositoryId: repository }],
})

it('matches by repository across transports and balances a batch against existing load', () => {
  expect(repository).toBe(repo('https://example.test/me/app'))
  const targets = [target('a', 1), target('b', 0)]
  const reserved = new Map<string, number>()
  const choose = () => chooseWorker(targets, reserved, repository, 'codex')?.linkId
  expect([choose(), choose(), choose()]).toEqual(['b', 'a', 'b'])
})

it('does not guess at unknown, ambiguous or unauthorized destinations', () => {
  const t = target('a', 0)
  const pick = (id?: string, model?: string, delegate?: boolean) => chooseWorker([t], new Map(), id, 'codex', model, delegate)
  expect(pick()).toBeUndefined()
  expect(pick(repo('https://other.test/me/app'))).toBeUndefined()
  expect(pick(repository, 'unavailable')).toBeUndefined()
  expect(pick(repository, 'model', true)).toBeUndefined()
  t.projects.push({ ...t.projects[0]!, id: 'second' })
  expect(pick(repository)).toBeUndefined()
})
