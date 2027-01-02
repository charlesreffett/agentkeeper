import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { getDb, getRawSqlite, initDb } from './db'
import { plans, workflowAutomation } from './db/schema'
import { recentProjectsStore } from './store'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-store-'))
beforeAll(() => initDb(dir, 'test'))
afterAll(() => {
  getRawSqlite().close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const add = (name: string, lastOpenedAt: number) => recentProjectsStore.add({ path: path.join(dir, name), name, remotes: [], lastOpenedAt })
const automated = () => getDb().select().from(workflowAutomation).all().map(({ workflowId }) => workflowId)

const plan = (id: string, name: string) => getDb().insert(plans).values({ id, projectId: path.join(dir, name), title: id, createdAt: 1, updatedAt: 1 }).run()
const planned = () => getDb().select().from(plans).all().map(({ id, projectId }) => [id, path.basename(projectId)])

it('never drops a project, or its plans, to make room for others', () => {
  add('scheduled', 1)
  add('old', 2)
  plan('kept', 'old')
  getDb().insert(workflowAutomation).values({ projectPath: path.join(dir, 'scheduled'), workflowId: 'nightly', state: '{}' }).run()
  for (let index = 0; index < 40; index++) add(`p${index}`, 10 + index)
  expect(recentProjectsStore.list()).toHaveLength(42)
  expect(planned()).toEqual([['kept', 'old']])
})

it('keeps plans when a project moves to another folder', () => {
  recentProjectsStore.update(path.join(dir, 'old'), { path: path.join(dir, 'new'), name: 'New', remotes: [], lastOpenedAt: 0 })
  expect(planned()).toEqual([['kept', 'new']])
  const names = recentProjectsStore.list().map(({ name }) => name)
  expect([names[1], names.includes('old')]).toEqual(['New', false])
  fs.mkdirSync(path.join(dir, 'new'))
  recentProjectsStore.rename(path.join(dir, 'new'), 'newer', true)
  expect(planned()).toEqual([['kept', 'newer']])
  recentProjectsStore.remove(path.join(dir, 'newer'))
  expect(planned()).toEqual([])
})

it('keeps automatic workflows when a project gets another name, but not another folder', () => {
  const scheduled = path.join(dir, 'scheduled')
  fs.mkdirSync(scheduled)
  recentProjectsStore.rename(scheduled, 'Renamed', false)
  recentProjectsStore.update(scheduled, { path: scheduled, name: 'Edited', remotes: [], lastOpenedAt: 0 })
  expect(recentProjectsStore.list().find((project) => project.path === scheduled)).toMatchObject({ name: 'Edited', lastOpenedAt: 1 })
  expect(automated()).toEqual(['nightly'])
  recentProjectsStore.rename(scheduled, 'moved', true)
  expect(automated()).toEqual([])
})
