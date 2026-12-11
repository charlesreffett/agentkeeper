import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

function runRestricted(source: string, extraArgs: string[] = []): string {
  try {
    return execFileSync(process.execPath, ['--permission', ...extraArgs, '--eval', source], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    return String((error as { stderr?: string }).stderr ?? error)
  }
}

describe('Node plugin runtime boundary', () => {
  it('denies subprocess creation without nativeProcess', () => {
    const output = runRestricted("require('node:child_process').execFileSync(process.execPath, ['--version'])")
    expect(output).toContain('ERR_ACCESS_DENIED')
    expect(output).toContain('ChildProcess')
  })

  // The permission model only restricts network access from Node 25. Electron
  // and the CI runtime ship Node 24, where this is not enforceable.
  const enforcesNetwork = Number(process.versions.node.split('.')[0]) >= 25

  it.runIf(enforcesNetwork)('denies raw network clients without network permission', () => {
    const output = runRestricted("require('node:net').connect(9, 'example.com')")
    expect(output).toContain('ERR_ACCESS_DENIED')
    expect(output).toContain('getaddrinfo')
  })

  it('permits subprocess creation only when explicitly granted', () => {
    const output = runRestricted(
      "console.log(require('node:child_process').execFileSync(process.execPath, ['--version'], { encoding: 'utf8' }).trim())",
      ['--allow-child-process'],
    )
    expect(output).toMatch(/^v\d+/)
  })
})
