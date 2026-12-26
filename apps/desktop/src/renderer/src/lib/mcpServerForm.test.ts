import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { fromMcpForm, mcpFormError, toMcpForm } from './mcpServerForm'

describe('MCP server form', () => {
  it('stores a form edited through Vue as a plain entry that can cross IPC', () => {
    const form = ref(toMcpForm())
    Object.assign(form.value, { name: ' Blender MCP ', command: '/opt/homebrew/bin/uvx', cwd: ' ~/code ' })
    form.value.args.push('--from', 'two words', ' ')
    form.value.env.push({ key: 'KEY', value: 'a b' }, { key: '', value: '' })
    form.value.envPassthrough.push('TOKEN ', '')
    const entry = fromMcpForm('1', form.value)
    expect(structuredClone(entry)).toEqual({
      id: '1', name: 'Blender MCP', type: 'stdio', enabledByDefault: true, command: '/opt/homebrew/bin/uvx',
      args: ['--from', 'two words'], env: { KEY: 'a b' }, envPassthrough: ['TOKEN'], cwd: '~/code',
    })
    expect(fromMcpForm('1', toMcpForm(entry))).toEqual(entry)
  })

  it('keeps headers and drops command fields for a remote server', () => {
    const form = { ...toMcpForm(), name: 'docs', type: 'http' as const, command: 'left over', url: ' https://example.test/mcp ', headers: [{ key: 'Authorization', value: 'Bearer x' }] }
    expect(fromMcpForm('1', form)).toEqual({
      id: '1', name: 'docs', type: 'http', enabledByDefault: true, url: 'https://example.test/mcp', headers: { Authorization: 'Bearer x' },
    })
  })

  it('names the first missing field', () => {
    const form = toMcpForm()
    expect(mcpFormError(form)).toBe('nameRequired')
    form.name = 'a'
    expect(mcpFormError(form)).toBe('commandRequired')
    form.command = 'server'
    expect(mcpFormError(form)).toBeNull()
    form.env.push({ key: ' ', value: 'secret' })
    expect(mcpFormError(form)).toBe('keyRequired')
    form.type = 'sse'
    expect(mcpFormError(form)).toBe('urlRequired')
  })
})
