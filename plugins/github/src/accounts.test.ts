import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginContext } from '@agentkeeper/sdk'
import { defaultSettings, matchingAccount, resolveCredential, validateSettings } from './accounts.js'
import { configureGitHubApi, listIssues, getPRDiff } from './github-cli.js'

function context(settings = defaultSettings, tokens: Record<string, string> = {}): PluginContext {
  return { storage: { get: async () => settings }, secrets: { get: async (key: string) => tokens[key] } } as unknown as PluginContext
}

test('repository overrides owner and default, ignoring case', () => {
  const rules = { '*': 'default', ACME: 'work', 'acme/special': 'personal' }
  assert.equal(matchingAccount(rules, 'Acme/SPECIAL'), 'personal')
  assert.equal(matchingAccount(rules, 'acme/other'), 'work')
  assert.equal(matchingAccount(rules, 'other/repo'), 'default')
  assert.throws(() => validateSettings({ mode: 'tokens', rules: { 'bad/path/extra': 'alice' } }))
})

test('mapped missing tokens fail without falling back; legacy token remains usable', async () => {
  const ctx = context({ mode: 'tokens', rules: { acme: 'alice' } }, { accessToken: 'legacy' })
  await assert.rejects(resolveCredential(ctx, 'acme/repo'), /alice/)
  assert.equal(await resolveCredential(ctx, 'other/repo'), 'legacy')
})

test('ghx resolves the explicit repository and uses the same wrapper for credentials', async () => {
  const ctx = context({ mode: 'ghx', rules: {} })
  const calls: unknown[] = []
  ctx.process = { execFile: async (file, args) => { calls.push([file, args]); return { stdout: args?.[0] === 'account' ? '{"account":"alice"}' : 'secret\n', stderr: '' } } }
  assert.equal(await resolveCredential(ctx, 'acme/repo'), 'secret')
  assert.deepEqual(calls, [['gh', ['account', 'which', '--for', 'acme/repo', '--json']], ['gh', ['auth', 'token', '--hostname', 'github.com', '--user', 'alice']]])
})

test('concurrent API calls and diffs retain their target credentials', async () => {
  const calls: string[] = []
  configureGitHubApi(async (url, init) => {
    calls.push(`${url} ${new Headers(init?.headers).get('authorization')}`)
    return String(url).includes('/issues') ? Response.json([]) : new Response('diff')
  }, undefined, async repo => { await new Promise(resolve => setTimeout(resolve, repo.startsWith('work') ? 5 : 0)); return repo.startsWith('work') ? 'work-token' : 'personal-token' })
  await Promise.all([listIssues('work/repo'), listIssues('personal/repo'), getPRDiff('work/repo', 1)])
  assert.equal(calls.length, 3)
  assert.ok(calls.every(call => call.endsWith(call.includes('/work/') ? 'Bearer work-token' : 'Bearer personal-token')))
})

test('ghx errors do not fall back to the legacy token and the queue recovers', async () => {
  const ctx = context({ mode: 'ghx', rules: {} }, { accessToken: 'legacy' })
  ctx.process = { execFile: async () => { throw new Error('missing wrapper') } }
  await assert.rejects(resolveCredential(ctx, 'work/repo'), /missing wrapper/)
  ctx.process = { execFile: async () => ({ stdout: '{"account":"invalid/name"}', stderr: '' }) }
  await assert.rejects(resolveCredential(ctx, 'work/repo'), /resolve a GitHub account/)
})

test('inherited property names do not override routing defaults', () => {
  assert.equal(matchingAccount({}, 'constructor/repo'), undefined)
  assert.equal(matchingAccount({ '*': 'alice' }, 'constructor/repo'), 'alice')
  assert.equal(matchingAccount({ '*': 'alice' }, 'toString/repo'), 'alice')
})
