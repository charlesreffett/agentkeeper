import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClaudeCodeHarnessAdapter } from './claude-code'

const temporary: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(temporary.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })))
})

async function write(file: string, content: string) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content)
}

describe('Claude plugin invocables', () => {
  it('lists enabled plugin skills and commands under the plugin namespace', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-claude-home-')); temporary.push(home)
    vi.stubEnv('HOME', home)
    const enabledRoot = path.join(home, 'cache', 'tools')
    const disabledRoot = path.join(home, 'cache', 'off')
    await write(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({
      plugins: { 'tools@market': [{ installPath: enabledRoot }], 'off@market': [{ installPath: disabledRoot }] },
    }))
    await write(path.join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'tools@market': true } }))
    await write(path.join(enabledRoot, 'skills', 'lint', 'SKILL.md'), '---\nname: lint\ndescription: Lint it\nargument-hint: [path]\n---\nBody')
    await write(path.join(enabledRoot, 'skills', 'hidden', 'SKILL.md'), '---\nname: hidden\nuser-invocable: false\n---\n')
    await write(path.join(enabledRoot, 'commands', 'ship.md'), '# Ship it\n$ARGUMENTS')
    await write(path.join(enabledRoot, 'commands', 'ignored.toml'), 'x = 1')
    await write(path.join(disabledRoot, 'skills', 'nope', 'SKILL.md'), '---\nname: nope\n---\n')

    const items = await new ClaudeCodeHarnessAdapter().listPluginInvocables()
    expect(items.map(i => `${i.kind}:${i.name}`)).toEqual(['skill:tools:lint', 'command:tools:ship'])
    expect(items[0]).toMatchObject({ pluginName: 'tools', argumentHint: '[path]' })
    expect(items[1]).toMatchObject({ description: 'Ship it' })
  })
})
