import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { accessCeiling, assertAccess, isApprovableEdit, isBroadWorkspace, modeAccess, sessionAccessLevel, setRuntimeDataFolder, withAccessCeiling } from './access-ceiling'

let root: string
let project: string

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-access-'))
  project = path.join(root, 'project')
  fs.mkdirSync(path.join(project, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'data'))
  fs.mkdirSync(path.join(root, 'outside'))
  fs.symlinkSync(path.join(root, 'outside'), path.join(project, 'link'))
  fs.symlinkSync(path.join(root, 'nowhere'), path.join(project, 'dangling'))
  setRuntimeDataFolder(path.join(root, 'data'))
})
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('modeAccess', () => {
  it('treats every mode it does not know as full access', () => {
    expect(modeAccess('claude-code', 'plan')).toBe('read')
    expect(modeAccess('claude-code', 'manual')).toBe('ask')
    expect(modeAccess('claude-code', 'acceptEdits')).toBe('edit')
    expect(modeAccess('codex', 'read-only')).toBe('read')
    for (const [harness, mode] of [
      ['claude-code', 'auto'], ['claude-code', 'bypassPermissions'], ['claude-code', null], ['claude-code', 'toString'],
      ['codex', 'danger-full-access'], ['codex', 'manual'], ['grok', 'plan'], ['opencode', undefined],
    ] as const) expect(modeAccess(harness, mode)).toBe('full')
  })

  it('counts unattended edits as full access where files control the account', () => {
    expect(sessionAccessLevel('claude-code', 'acceptEdits', project)).toBe('edit')
    for (const workspace of [null, os.homedir(), path.dirname(os.homedir()), '/', path.join(root, 'data'), root, path.join(os.homedir(), '.claude')]) {
      expect(isBroadWorkspace(workspace)).toBe(true)
      expect(sessionAccessLevel('claude-code', 'acceptEdits', workspace)).toBe('full')
    }
  })
})

describe('ceilings', () => {
  it('only ever get lower when nested, and follow the work they start', async () => {
    expect(accessCeiling()).toBeNull()
    await withAccessCeiling('ask', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      expect(accessCeiling()).toBe('ask')
      withAccessCeiling('full', () => expect(accessCeiling()).toBe('ask'))
      withAccessCeiling('read', () => expect(() => assertAccess('ask')).toThrow(expect.objectContaining({ status: 403 })))
      expect(() => assertAccess('ask')).not.toThrow()
    })
    expect(() => assertAccess('full')).not.toThrow()
  })
})

describe('isApprovableEdit', () => {
  const at = (...parts: string[]) => path.join(project, ...parts)

  it('allows ordinary files in the workspace, including new ones', () => {
    expect(isApprovableEdit(project, [at('src', 'a.ts'), at('new', 'deep', 'b.ts')])).toBe(true)
  })

  it('refuses anything else', () => {
    const refused = [
      [], undefined, ['src/a.ts'], [project], [path.join(root, 'outside', 'x')], [`${project}/src/../../outside/x`],
      [at('link', 'x')], [at('link', 'new', 'x')], [at('dangling')], [at('.git', 'hooks', 'pre-commit')], [at('.GIT', 'config')],
      [at('.agentkeeper', 'project.json')], [at('pkg', '.claude', 'settings.json')], [at('.mcp.json')], ['~/.zshrc'], [` ${at('src', 'a.ts')}`],
      [at('src', 'a.ts'), '/etc/hosts'],
    ]
    for (const files of refused) expect([files, isApprovableEdit(project, files)]).toEqual([files, false])
    expect(isApprovableEdit(null, [at('src', 'a.ts')])).toBe(false)
    expect(isApprovableEdit(root, [at('src', 'a.ts')])).toBe(false)
  })
})
