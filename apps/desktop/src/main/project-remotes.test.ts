import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { detectProjectRemotes, withoutCredentials } from './store'

let dir: string
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('project remotes', () => {
  it('records remotes on any host, without the credentials in their URLs', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-remotes-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args])
    git('init', '-q')
    git('remote', 'add', 'origin', 'https://bot:secret@git.example.com/team/sub/app.git')
    git('remote', 'add', 'mirror', 'https://github.com/team/app.git')
    expect(await detectProjectRemotes(dir)).toEqual([
      { name: 'mirror', url: 'https://github.com/team/app.git', provider: 'github', repository: 'team/app' },
      { name: 'origin', url: 'https://git.example.com/team/sub/app.git' },
    ])
    expect(withoutCredentials('git@github.com:team/app.git')).toBe('git@github.com:team/app.git')
  })
})
