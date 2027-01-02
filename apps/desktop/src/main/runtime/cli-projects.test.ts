import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { IPC_CHANNELS, PROJECT_LIMIT, type RecentProject } from '../../shared/ipc-contract'
import { findProject, formatProjects, projectCommand, type ProjectHost } from './cli-projects'

const project = (folder: string, name = path.basename(folder), lastOpenedAt = 1): RecentProject => ({ path: folder, name, remotes: [], lastOpenedAt })
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

function setup(projects: RecentProject[], options: { answer?: string; plans?: Record<string, number>; workflows?: Record<string, number> } = {}) {
  const changes: string[] = []
  let text = ''
  const host: ProjectHost = {
    cwd: '/src/web',
    ask: options.answer === undefined ? null : async () => options.answer!,
    out: (line) => { text += line },
    call: (async (channel: string, target: string) => {
      switch (channel) {
        case IPC_CHANNELS.projectsList: return projects
        case IPC_CHANNELS.projectsCheckFolder: return target.includes('missing') ? { ok: false, path: target, error: 'does not exist' } : { ok: true, path: target }
        case IPC_CHANNELS.plansList: return Array.from({ length: options.plans?.[target] ?? 0 })
        case IPC_CHANNELS.workflowsInspect: return { approvals: Array.from({ length: options.workflows?.[target] ?? 0 }) }
        case IPC_CHANNELS.projectsClone: {
          const { url, parentDir } = target as unknown as { url: string; parentDir: string }
          changes.push(`clone ${url} ${parentDir}`)
          return project(path.join(parentDir, 'api'))
        }
        case IPC_CHANNELS.projectsAdd: changes.push(`add ${target}`); return project(target)
        case IPC_CHANNELS.projectsRemove: changes.push(`remove ${target}`); return undefined
        default: throw new Error(channel)
      }
    }) as ProjectHost['call'],
  }
  const run = (command: string[], flags: string[] = []) => projectCommand({
    command: ['project', ...command],
    flags: new Map(flags.map((flag) => { const [name, value] = flag.split('='); return [name!, value ?? true] })),
  }, host)
  return { changes, text: () => text, run }
}

describe('project add', () => {
  it('adds the current folder, or one relative to it', async () => {
    const t = setup([])
    await t.run(['add'])
    await t.run(['add', '../api'])
    expect(t.changes).toEqual(['add /src/web', 'add /src/api'])
  })

  it('leaves a project alone that is already there, and refuses a missing folder', async () => {
    const t = setup([project('/src/web', 'Website')])
    await t.run(['add'])
    expect(t.text()).toBe('already added Website  /src/web\n')
    await expect(t.run(['add', '/missing'])).rejects.toThrow('does not exist')
    await expect(t.run(['add', '/a', '/b'])).rejects.toThrow('one project')
    expect(t.changes).toEqual([])
  })

  it('does not push another project off a full list without consent', async () => {
    const full = Array.from({ length: PROJECT_LIMIT }, (_, i) => project(`/p${i}`, `p${i}`, i))
    const options = { workflows: { '/p0': 1 }, plans: { '/p1': 2 } }
    // p0 is the oldest, but its workflows keep it, so the list has room for one more.
    await setup(full, options).run(['add'])
    const t = setup([...full, project('/p20', 'p20', 20)], options)
    await expect(t.run(['add'])).rejects.toThrow('--yes')
    expect(t.text()).toContain('pushes out /p1 and its 2 plans.')
    expect(t.changes).toEqual([])
    await t.run(['add'], ['yes'])
    expect(t.changes).toEqual(['add /src/web'])
  })
})

describe('project add with an address', () => {
  it('clones here, or into the folder that was named', async () => {
    const t = setup([])
    await t.run(['add', 'git@github.com:team/api.git'])
    await t.run(['add', 'https://github.com/team/api'], ['into=../code'])
    expect(t.changes).toEqual(['clone git@github.com:team/api.git /src/web', 'clone https://github.com/team/api /src/code'])
    expect(t.text()).toContain('cloning into /src/web/api\nadded api')
  })

  it('does not clone again, or treat a folder as an address', async () => {
    const t = setup([project('/src/web/api')])
    await t.run(['add', 'git@github.com:team/api.git'])
    expect(t.text()).toContain('already added')
    await expect(t.run(['add', '../api'], ['into=/code'])).rejects.toThrow('address of a Git')
    await expect(t.run(['add', 'git@h:team/api.git'], ['into'])).rejects.toThrow('needs a folder')
    await expect(t.run(['remove', 'api'], ['into=/x'])).rejects.toThrow('project add')
    expect(t.changes).toEqual([])
  })
})

describe('project remove', () => {
  it('finds a project by folder or by a name that fits only one', async () => {
    const list = [project('/a/api'), project('/b/api'), project('/c/web')]
    expect(findProject(list, '../a/api', '/b').path).toBe('/a/api')
    expect(findProject(list, 'web', '/').path).toBe('/c/web')
    expect(() => findProject(list, 'api', '/')).toThrow('/a/api, /b/api')
    expect(() => findProject(list, 'nope', '/')).toThrow('no project matches')
  })

  it('follows a link to the folder that was added', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-proj-'))); dirs.push(dir)
    fs.mkdirSync(path.join(dir, 'real'))
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'))
    expect(findProject([project(path.join(dir, 'real'))], 'link', dir).name).toBe('real')
  })

  it('asks only when plans or automatic workflows would be deleted', async () => {
    const plain = setup([project('/src/web')])
    await plain.run(['remove', '.'])
    expect(plain.changes).toEqual(['remove /src/web'])
    const options = { plans: { '/src/web': 1 }, workflows: { '/src/web': 2 } }
    const script = setup([project('/src/web')], options)
    await expect(script.run(['remove', 'web'])).rejects.toThrow('--yes')
    expect(script.text()).toContain('1 plan and 2 automatic workflows')
    const declined = setup([project('/src/web')], { ...options, answer: '' })
    await expect(declined.run(['remove', 'web'])).rejects.toThrow('nothing was changed')
    expect([...script.changes, ...declined.changes]).toEqual([])
    const agreed = setup([project('/src/web')], { ...options, answer: 'y' })
    await agreed.run(['remove', 'web'])
    expect(agreed.changes).toEqual(['remove /src/web'])
    await expect(agreed.run(['remove'])).rejects.toThrow('needs a folder')
  })
})

it('lists names without control characters', () => {
  expect(formatProjects([project('/a', 'x\u001b[2Jy')])).toBe('x[2Jy  /a\n')
  expect(formatProjects([])).toContain('project add')
})
