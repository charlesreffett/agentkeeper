import { describe, expect, it } from 'vitest'
import type { PluginRecord, PluginRuntimeState } from '@shared/ipc-contract'
import { choosePluginMachine, machinesOf, mergePlugins, pluginWorkItemPath } from './pluginMachines'

const plugin = (id: string, runtimeState?: PluginRuntimeState, enabled = true, version = '1.0.0') => ({ id, enabled, version, runtimeState }) as PluginRecord
const A = 'rt-aaaaaaaa'
const B = 'rt-bbbbbbbb'

describe('plugins of several machines', () => {
  const lists = new Map([
    [A, [plugin('github', 'installed', true, '1.1.0'), plugin('mail'), plugin('jira', 'missing', false)]],
    ['local', [plugin('github', 'installed'), plugin('mail'), plugin('jira', 'installed', false)]],
    [B, [plugin('jira', 'unreachable'), plugin('mail'), plugin('twin', 'missing')]],
  ])

  it('finds the machines that run a plugin', () => {
    expect(machinesOf(lists, 'github')).toEqual([A, 'local'])
    expect(machinesOf(lists, 'jira')).toEqual([B])
    // Only the desktop runs it, although every machine lists it.
    expect(machinesOf(lists, 'mail')).toEqual(['local'])
    expect(machinesOf(lists, 'twin')).toEqual([])
  })

  it('lists each plugin once, with this computer\'s copy first', () => {
    expect(mergePlugins(lists).map(({ id, version }) => `${id} ${version}`)).toEqual(['github 1.0.0', 'mail 1.0.0', 'jira 1.0.0'])
  })

  it('never moves a link to another machine', () => {
    expect(choosePluginMachine(['local'], A, 'local')).toBe(A)
    expect(choosePluginMachine([A, 'local'], null, A)).toBe(A)
    expect(choosePluginMachine([A, 'local'], null, B)).toBe('local')
    expect(choosePluginMachine([B], null, undefined)).toBe(B)
    expect(pluginWorkItemPath(A, 'jira', 'AK/1')).toBe(`/plugin/jira/work-items/AK%2F1?machine=${A}`)
  })
})
