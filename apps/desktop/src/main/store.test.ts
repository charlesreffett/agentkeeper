import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { getDb, getRawSqlite, initDb } from './db'
import { workflowAutomation } from './db/schema'
import { recentProjectsStore } from './store'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-store-'))
beforeAll(() => initDb(dir, 'test'))
afterAll(() => {
  getRawSqlite().close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const add = (name: string, lastOpenedAt: number) => recentProjectsStore.add({ path: path.join(dir, name), name, remotes: [], lastOpenedAt })
const automated = () => getDb().select().from(workflowAutomation).all().map(({ workflowId }) => workflowId)

it('keeps a project with automatic workflows, however long ago it was opened', () => {
  add('scheduled', 1)
  add('old', 2)
  getDb().insert(workflowAutomation).values({ projectPath: path.join(dir, 'scheduled'), workflowId: 'nightly', state: '{}' }).run()
  for (let index = 0; index < 20; index++) add(`p${index}`, 10 + index)
  const names = recentProjectsStore.list().map(({ name }) => name)
  expect(names).toContain('scheduled')
  expect(names).not.toContain('old')
  expect(names).toHaveLength(21)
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
