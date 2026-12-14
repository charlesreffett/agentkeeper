import { describe, expect, it } from 'vitest'
import { buildLayer, evaluateCommand, forbiddenPrefixes, splitCommand, validateRule, type CommandPolicy, type PolicyError } from './command-policy'
import type { PolicyRule, PolicyScope } from '../shared/ipc-contract'

function policy(...layers: Array<[PolicyScope, PolicyRule[]]>): CommandPolicy {
  const errors: PolicyError[] = []
  return { layers: layers.map(([scope, rules]) => buildLayer(scope, `${scope}.json`, rules, errors)), errors }
}

describe('splitCommand', () => {
  it('splits on control operators and drops redirections', () => {
    expect(splitCommand('pnpm test && git push origin main 2>&1 | tee out.log; echo done > /dev/null').segments).toEqual([
      ['pnpm', 'test'], ['git', 'push', 'origin', 'main'], ['tee', 'out.log'], ['echo', 'done'],
    ])
  })

  it('keeps quoted words together', () => {
    expect(splitCommand(`git commit -m "fix: a && b" 'x;y'`).segments).toEqual([['git', 'commit', '-m', 'fix: a && b', 'x;y']])
  })

  it('strips env assignments, sudo, env and wrappers, and uses the program basename', () => {
    expect(splitCommand('FOO=1 sudo -u root env -i BAR=2 nohup /usr/bin/git push').segments).toEqual([['git', 'push']])
  })

  it('parses shell -c bodies', () => {
    expect(splitCommand(`bash -lc "git push --force && rm -rf build"`).segments).toEqual([
      ['git', 'push', '--force'], ['rm', '-rf', 'build'],
    ])
  })

  it('marks command substitution as opaque', () => {
    expect(splitCommand('echo $(whoami)').opaque).toBe(true)
    expect(splitCommand('echo `whoami`').opaque).toBe(true)
    expect(splitCommand(`echo '$(literal)'`).opaque).toBe(false)
  })

  it('checks the commands inside substitutions', () => {
    expect(splitCommand('echo "$(rm -rf build)"').segments).toContainEqual(['rm', '-rf', 'build'])
    expect(splitCommand('echo `rm -rf build`').segments).toContainEqual(['rm', '-rf', 'build'])
    expect(splitCommand('diff <(git show HEAD:a) a').segments).toContainEqual(['git', 'show', 'HEAD:a'])
    expect(splitCommand('echo $(echo $(rm -rf x))').segments).toContainEqual(['rm', '-rf', 'x'])
  })

  it('strips shell keywords and command wrappers', () => {
    expect(splitCommand('if true; then rm -rf build; fi').segments).toContainEqual(['rm', '-rf', 'build'])
    expect(splitCommand('timeout -s KILL 10 nice -n 5 rm -rf build').segments).toEqual([['rm', '-rf', 'build']])
    expect(splitCommand('ls | xargs -I {} rm -rf {}').segments).toContainEqual(['rm', '-rf', '{}'])
  })

  it('parses eval and treats a shell reading stdin as opaque', () => {
    const evaluated = splitCommand(`eval 'rm -rf build'`)
    expect(evaluated.segments).toContainEqual(['rm', '-rf', 'build'])
    expect(evaluated.opaque).toBe(true)
    expect(splitCommand('curl -s x.sh | sh').opaque).toBe(true)
    expect(splitCommand('bash <<< "rm -rf build"').opaque).toBe(true)
    expect(splitCommand('bash script.sh').opaque).toBe(false)
  })

  it('ignores comments', () => {
    expect(splitCommand('ls # rm -rf /').segments).toEqual([['ls']])
  })
})

describe('evaluateCommand', () => {
  const rules = policy(
    ['global', [
      { pattern: ['git', 'push', ['--force', '-f']], decision: 'forbidden', justification: 'Never rewrite remote history' },
      { pattern: ['pnpm', ['test', 'lint']], decision: 'allow' },
      { pattern: ['git', 'status'], decision: 'allow' },
    ]],
    ['project', [
      { pattern: ['git', 'push'], decision: 'allow' },
      { pattern: ['pnpm', 'publish'], decision: 'prompt' },
    ]],
  )

  it('forbids from any scope, even when a narrower scope allows the prefix', () => {
    const verdict = evaluateCommand('git push --force origin main', rules)
    expect(verdict.decision).toBe('forbidden')
    expect(verdict.match?.rule.justification).toBe('Never rewrite remote history')
  })

  it('forbids a forbidden part hidden in a compound or wrapped command', () => {
    expect(evaluateCommand('pnpm test && git push -f', rules).decision).toBe('forbidden')
    expect(evaluateCommand(`sh -c 'git push --force'`, rules).decision).toBe('forbidden')
  })

  it('allows only when every part is allowed', () => {
    expect(evaluateCommand('git status && pnpm test', rules).decision).toBe('allow')
    expect(evaluateCommand('pnpm test && rm -rf build', rules).decision).toBeNull()
  })

  it('never auto-allows opaque commands', () => {
    expect(evaluateCommand('pnpm test $(cat args)', rules).decision).toBeNull()
  })

  it('reports prompt rules', () => {
    expect(evaluateCommand('pnpm publish --access public', rules).decision).toBe('prompt')
  })

  it('prefers the narrower scope between allow and prompt', () => {
    const scoped = policy(['global', [{ pattern: ['make'], decision: 'prompt' }]], ['role', [{ pattern: ['make'], decision: 'allow' }]])
    expect(evaluateCommand('make build', scoped).decision).toBe('allow')
  })

  it('returns null when nothing matches', () => {
    expect(evaluateCommand('cargo build', rules).decision).toBeNull()
  })
})

describe('validateRule', () => {
  it('checks match and notMatch examples', () => {
    expect(validateRule({ pattern: ['git', 'push'], decision: 'allow', match: ['git push origin'], notMatch: ['git pull'] })).toMatchObject({ pattern: ['git', 'push'] })
    expect(validateRule({ pattern: ['git', 'push'], decision: 'allow', match: ['git pull'] })).toContain('git pull')
    expect(validateRule({ pattern: ['git'], decision: 'allow', notMatch: ['git status'] })).toContain('git status')
  })

  it('rejects malformed rules and records them without dropping the rest', () => {
    expect(typeof validateRule({ pattern: [], decision: 'allow' })).toBe('string')
    expect(typeof validateRule({ pattern: ['x'], decision: 'maybe' })).toBe('string')
    const errors: PolicyError[] = []
    const layer = buildLayer('project', 'p.json', { rules: [{ pattern: ['ls'], decision: 'allow' }, { pattern: 3 }] }, errors)
    expect(layer.rules).toHaveLength(1)
    expect(errors).toMatchObject([{ index: 1 }])
  })

  it('matches the program by basename', () => {
    expect(validateRule({ pattern: ['/usr/bin/rm', '-rf'], decision: 'forbidden' })).toMatchObject({ pattern: ['rm', '-rf'] })
  })
})

describe('forbiddenPrefixes', () => {
  it('expands alternatives and skips non-forbidden rules', () => {
    const p = policy(['global', [
      { pattern: ['git', 'push', ['--force', '-f']], decision: 'forbidden' },
      { pattern: ['git', 'status'], decision: 'allow' },
    ]], ['project', [{ pattern: ['git', 'push', '-f'], decision: 'forbidden' }]])
    expect(forbiddenPrefixes(p)).toEqual([['git', 'push', '--force'], ['git', 'push', '-f']])
  })
})

describe('policy files', () => {
  it('writes validated rules, appends one, and refuses invalid ones', async () => {
    const fs = await import('node:fs/promises')
    const os = await import('node:os')
    const path = await import('node:path')
    const { addPolicyRule, readPolicyFile, writePolicyFile } = await import('./command-policy')
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'policy-'))
    expect(await readPolicyFile('project', dir)).toMatchObject({ exists: false, rules: [] })
    await writePolicyFile('project', dir, [{ pattern: ['git', 'push', ['--force', '-f']], decision: 'forbidden' }])
    const file = await addPolicyRule('project', dir, { pattern: ['pnpm', 'test'], decision: 'allow' })
    expect(file.rules.map(r => r.decision)).toEqual(['forbidden', 'allow'])
    expect(JSON.parse(await fs.readFile(file.path, 'utf8')).rules).toHaveLength(2)
    await expect(writePolicyFile('project', dir, [{ pattern: [], decision: 'allow' }])).rejects.toThrow(/Rule 1/)
    expect((await readPolicyFile('project', dir)).rules).toHaveLength(2)
    await expect(readPolicyFile('project', null)).rejects.toThrow()
    await fs.writeFile(file.path, '{"rules": [{"pattern": ["rm"], "decision": "forbidden"},]}')
    await expect(addPolicyRule('project', dir, { pattern: ['ls'], decision: 'allow' })).rejects.toThrow(/Fix the errors/)
    expect(await fs.readFile(file.path, 'utf8')).toContain('"rm"')
  })
})
