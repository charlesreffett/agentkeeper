import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { InternalError } from './translate'

const github = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w.-]+)(?:\/(.+?))?)?\/?$/i

// Resolve an npm install command as metadata. Never execute commands from the input.
async function repository(input: string) {
  const npm = /^npx\s+((?:@[\w.-]+\/)?[\w.-]+)\s+install$/.exec(input)
  if (!npm) return input
  const result = await fetch('https://registry.npmjs.org/' + encodeURIComponent(npm[1]!) + '/latest', { signal: AbortSignal.timeout(15000) })
  if (!result.ok) throw new InternalError('Unknown npm package')
  const info = await result.json() as { repository?: string | { url?: string; directory?: string } }
  const repo = info.repository
  const url = (typeof repo === 'string' ? repo : repo?.url)?.replace(/^git\+/, '').replace(/^github:/, '')
  if (!url || !github.test(url)) throw new InternalError('Missing GitHub repository')
  return typeof repo === 'object' && repo.directory ? url + '/tree/HEAD/' + repo.directory : url
}

export async function inspectSource<T>(input: string, cwd: string, inspect: (root: string, source: string) => Promise<T>): Promise<T | null> {
  const request = input.trim().replace(/^npx\s+(?:--yes\s+|-y\s+)?skills\s+add\s+/i, '')
  if (/(?:^|\s)(?:--skill|-s)\s/.test(request)) return null
  const source = await repository(request.replace(/\s+(?:-g|--global|--yes|-y)(?=\s|$)/g, ''))
  const local = path.resolve(cwd, source)
  if (!source.includes('://') && (await fs.stat(local).catch(() => null))?.isDirectory()) {
    return inspect(await fs.realpath(local), local)
  }
  const match = github.exec(source)
  if (!match || !/^[\w-]/.test(match[1]!) || /^\.{1,2}$/.test(match[2]!)) return null
  const [, owner, repo, ref, subdir] = match
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ak-package-'))
  try {
    const url = 'https://github.com/' + owner + '/' + repo + '.git'
    // Do not inherit host credentials, config, filters, templates or hooks.
    const git = (args: string[]) => promisify(execFile)('git', ['-c', 'core.hooksPath=' + path.join(temp, '.git', 'disabled-hooks'), ...args], {
      cwd: temp, timeout: 60000, env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: temp,
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(temp, '.git', 'empty-config'),
        GIT_ALLOW_PROTOCOL: 'https', GIT_TERMINAL_PROMPT: '0', GIT_TEMPLATE_DIR: '',
      },
    })
    await git(['init', '-q'])
    await git(['fetch', '-q', '--depth=1', '--no-tags', '--', url, ref || 'HEAD'])
    await git(['checkout', '-q', '--detach', 'FETCH_HEAD'])
    let root = temp
    for (const part of subdir?.split('/') ?? []) {
      if (!/^[\w.-]+$/.test(part) || /^\.{1,2}$/.test(part)) throw new InternalError('Invalid repository path')
      root = path.join(root, part)
      if (!(await fs.lstat(root)).isDirectory()) throw new InternalError('Invalid package directory')
    }
    return await inspect(root, source)
  } finally {
    await fs.rm(temp, { force: true, recursive: true })
  }
}
