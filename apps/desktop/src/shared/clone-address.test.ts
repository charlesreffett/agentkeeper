import { expect, it } from 'vitest'
import { cloneFolderName, isCloneUrl, isSameRepository } from './repository-identity'
import { looksSecret } from './secret-files'

it('accepts only addresses another machine can reach', () => {
  for (const url of ['https://github.com/a/b.git', 'git@github.com:a/b.git', 'work:a/b', 'ssh://git@host:2222/a/b']) expect(isCloneUrl(url), url).toBe(true)
  for (const url of ['', '/srv/b', 'file:///srv/b', 'git://host/a', 'ext::sh -c id', 'ssh://-oProxyCommand=x/a', '-oProxyCommand=x:a', 'https://host/a b']) expect(isCloneUrl(url), url).toBe(false)
})

it('names the folder like git does, and never outside the parent', () => {
  expect(['https://h/a/b.git', 'git@h:b.git', 'git@h:a/b/'].map(cloneFolderName)).toEqual(['b', 'b', 'b'])
  expect(['git@h:a/..', 'git@h:a/.git', 'https://h/'].map(cloneFolderName)).toEqual([null, null, null])
})

it('knows the same repository through an ssh alias', () => {
  const project = { remotes: [{ name: 'origin', url: 'git@work:team/app.git', provider: 'github', repository: 'team/app' }] }
  for (const url of ['git@work:team/app', 'https://github.com/team/app']) expect(isSameRepository(url, project), url).toBe(true)
  expect(isSameRepository('https://github.com/team/other', project)).toBe(false)
})

it('guesses secrets from names, not templates', () => {
  for (const path of ['.env', 'a/.env.local', 'id_ed25519', 'certs/site.pem', 'aws-credentials', 'config/secrets.yml']) expect(looksSecret(path), path).toBe(true)
  for (const path of ['.env.example', 'src/environment.ts', 'keyboard.ts', 'README.md']) expect(looksSecret(path), path).toBe(false)
})
