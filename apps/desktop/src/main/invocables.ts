import path from 'node:path'
import { isGeneralProject, type Invocable } from '../shared/ipc-contract'
import type { HarnessAdapter } from '@agentkeeper/core'
import { listCommands, resolveCommand } from './commands'
import { listSkills } from './skills'
import { getHarness } from './harness/index'

type Entry = Invocable & (
  | { mode: 'expand'; body: string }
  | { mode: 'skill'; skillFile: string; sigilName: string }
)

const SIGIL_SAFE = /^[A-Za-z0-9][A-Za-z0-9:_-]*$/
const LEADING_INVOCATION = /^\/(\S+)(?:[ \t]+|(?=\n)|$)([\s\S]*)$/

/** Commands outrank skills because AgentKeeper expands them before the
 *  harness sees the prompt; project outranks global, and plugins come last. */
async function collect(project: string | null, harness: HarnessAdapter): Promise<Entry[]> {
  const owner = isGeneralProject(project) ? '' : project
  const [commands, skills, plugins] = await Promise.all([
    listCommands(project).catch(() => []),
    listSkills(owner).catch(() => []),
    harness.listPluginInvocables?.().catch(() => []) ?? Promise.resolve([]),
  ])
  const entries = new Map<string, Entry>()
  const add = (entry: Entry) => { if (!entries.has(entry.name)) entries.set(entry.name, entry) }

  for (const id of new Set(commands.filter(c => c.scope !== 'plugin').map(c => c.id))) {
    let command
    try { command = resolveCommand(commands, id) } catch { continue /* ambiguous: user must disambiguate on the Commands page */ }
    if (!command) continue
    add({
      kind: 'command', name: id, description: command.name === id ? '' : command.name,
      source: command.scope as 'project' | 'global', mode: 'expand', body: command.body,
    })
  }

  const nativeOnly = harness.capabilities.skillInvocation !== 'none'
  for (const scope of ['project', 'global'] as const) {
    for (const skill of skills.filter(s => s.scope === scope && s.userInvocable)) {
      // A native invocation only works for skills the harness itself discovers.
      if (nativeOnly && !skill.harnessIds.includes(harness.id)) continue
      add({
        kind: 'skill', name: skill.id, description: skill.description, source: scope,
        ...(skill.argumentHint ? { argumentHint: skill.argumentHint } : {}),
        mode: 'skill', skillFile: path.join(skill.path, 'SKILL.md'),
        sigilName: SIGIL_SAFE.test(skill.name) ? skill.name : skill.id,
      })
    }
  }

  for (const plugin of plugins) {
    add({
      kind: plugin.kind, name: plugin.name, description: plugin.description, source: 'plugin',
      pluginName: plugin.pluginName, ...(plugin.argumentHint ? { argumentHint: plugin.argumentHint } : {}),
      mode: 'skill', skillFile: plugin.path, sigilName: plugin.name,
    })
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export async function listInvocables(project: string | null, harnessId: string): Promise<Invocable[]> {
  return (await collect(project, getHarness(harnessId))).map(({ kind, name, description, argumentHint, source, pluginName }) => ({
    kind, name, description, source,
    ...(argumentHint ? { argumentHint } : {}),
    ...(pluginName ? { pluginName } : {}),
  }))
}

/** Rewrites a prompt that opens with `/name args` into what the session's
 *  harness understands. Anything else passes through untouched. */
export async function prepareInput(project: string | null, harnessId: string, text: string): Promise<string> {
  const match = text.trimStart().match(LEADING_INVOCATION)
  if (!match) return text
  const harness = getHarness(harnessId)
  const name = match[1]!
  const args = match[2]!.trim()
  const entry = (await collect(project, harness)).find(e => e.name === name)
  if (!entry) return text
  if (entry.mode === 'expand') return entry.body.replace(/\$ARGUMENTS/g, args).trim()
  switch (harness.capabilities.skillInvocation) {
    case 'slash':
      return text.trimStart()
    case 'sigil':
      return args ? `$${entry.sigilName} ${args}` : `$${entry.sigilName}`
    case 'none':
      return [
        `Use the "${entry.name}" skill. Read its instructions at ${entry.skillFile} and follow them.`,
        ...(args ? ['', `Arguments: ${args}`] : []),
      ].join('\n')
  }
}
