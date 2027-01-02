import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { previewPackage } from './skill-package-preview'
import { installSkill, listSkills, removeSkills } from './skills'

let root: string
let source: string
let project: string
async function add(file: string, body = '---\nname: demo\ndescription: Example\n---') {
  const target = path.join(source, file)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, body, { mode: 0o755 })
}
const preview = () => previewPackage(project, source, 'project')

describe('source inspection and native package installation', () => {
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ak-review-'))
    source = path.join(root, 'source')
    project = path.join(root, 'project')
    await fs.mkdir(project)
  })
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

  it('leaves standalone skills and plain collections on the standalone review path', async () => {
    await add('skills/first/SKILL.md')
    expect(await preview()).toBeNull()
    await add('skills/second/SKILL.md')
    await add('package.json', '{"name":"ordinary-collection"}')
    expect(await preview()).toBeNull()
    await add('.claude-plugin/plugin.json', '{"name":"tools","version":"1.2.0"}')
    const plan = await preview()
    expect(plan?.name).toBe('tools')
    expect(plan?.providers[0]?.skills).toHaveLength(2)
  })

  it('preserves reviewed bytes, executable modes and separate provider variants', async () => {
    await add('.agents/skills/demo/SKILL.md')
    await add('.agents/skills/demo/scripts/run', 'original')
    await add('.codex/agents/helper.toml', 'description = "Record design"')
    await add('.claude/skills/demo/SKILL.md', 'Claude instructions')
    await add('.claude/settings.json', '{"hooks":{"Stop":[{}]}}')
    await add('.opencode/skills/demo/SKILL.md')
    await add('.opencode/commands/start.md')
    const plan = (await preview())!
    expect(plan.providers.map(p => p.id)).toEqual(['codex', 'claude', 'opencode'])
    expect(plan.providers[0]?.agents[0]?.description).toBe('Record design')
    expect(await fs.readdir(project)).toEqual([])
    await add('.agents/skills/demo/scripts/run', 'changed')
    const options = { approved: true, token: plan.token, providers: plan.providers.map(p => p.id), hooks: false }
    expect(plan.providers[0]?.findings.some(f => f.path.endsWith('/scripts/run'))).toBe(true)
    await expect(installSkill(project, source, 'project', undefined, { ...options, approved: false })).rejects.toThrow()
    await expect(installSkill(project, 'different', 'project', undefined, options)).rejects.toThrow()
    await installSkill(project, source, 'project', undefined, options)
    const script = path.join(project, '.agents/skills/demo/scripts/run')
    expect(await fs.readFile(script, 'utf8')).toBe('original')
    expect((await fs.stat(script)).mode & 0o111).toBeTruthy()
    await expect(fs.stat(path.join(project, '.claude/settings.json'))).rejects.toThrow()
    expect(await fs.readFile(path.join(project, '.claude/skills/demo/SKILL.md'), 'utf8')).toBe('Claude instructions')
    const copies = (await listSkills(project)).filter(s => s.scope === 'project')
    expect(copies).toHaveLength(3)
    expect(copies.every(s => !s.conflict && s.providerPackage && s.namespace === source)).toBe(true)
    expect((await removeSkills(project, copies)).removed).toHaveLength(0)
    expect((await preview())?.providers.every(p => p.conflict)).toBe(true)
  })

  it('includes bundled hook scripts and rebases plugin paths only when enabled', async () => {
    await add('skills/demo/SKILL.md')
    await add('.claude-plugin/plugin.json', '{"name":"tools"}')
    await add('hooks/hooks.json', '{"hooks":{"SessionStart":[{"command":"${CLAUDE_PLUGIN_ROOT}/hooks/start"}]}}')
    await add('hooks/start', 'script')
    const plan = (await preview())!
    expect(plan.providers[0]?.hook?.files).toHaveLength(1)
    await installSkill(project, source, 'project', undefined, { approved: true, token: plan.token, providers: ['claude'], hooks: true })
    expect(await fs.readFile(path.join(project, '.claude/hooks/start'), 'utf8')).toBe('script')
    expect(await fs.readFile(path.join(project, '.claude/settings.json'), 'utf8')).toContain('${CLAUDE_PROJECT_DIR}/.claude/hooks/start')
  })

  it('rejects a destination symlink introduced after review', async () => {
    await add('.claude/skills/demo/SKILL.md')
    await add('.claude/commands/demo.md')
    const plan = (await preview())!
    await fs.symlink(source, path.join(project, '.claude'), 'dir')
    await expect(installSkill(project, source, 'project', undefined, { approved: true, token: plan.token, providers: ['claude'], hooks: false })).rejects.toThrow()
    expect(await fs.readdir(source)).toEqual(['.claude'])
  })

  it('merges only explicitly selected hooks without importing unrelated settings', async () => {
    await add('.claude/skills/demo/SKILL.md')
    await add('.claude/settings.json', '{"hooks":{"Stop":[{"matcher":"new"}]},"other":"ignore"}')
    const settings = path.join(project, '.claude/settings.json')
    await fs.mkdir(path.dirname(settings))
    await fs.writeFile(settings, '{"hooks":{"Stop":[{}]},"keep":true}')
    const plan = (await preview())!
    expect(plan.providers[0]?.hook?.events).toEqual(['Stop'])
    await installSkill(project, source, 'project', undefined, { approved: true, token: plan.token, providers: ['claude'], hooks: true })
    expect(JSON.parse(await fs.readFile(settings, 'utf8'))).toEqual({ keep: true, hooks: { Stop: [{}, { matcher: 'new' }] } })
  })
})
