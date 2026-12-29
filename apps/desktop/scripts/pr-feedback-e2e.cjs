// Run after building the desktop app with node scripts/pr-feedback-e2e.cjs.
require('./background.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { _electron } = require('playwright-core')

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-pr-feedback-'))
  const env = { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' }
  delete env.ELECTRON_RENDERER_URL
  let app
  try {
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ harnessUpdateChecks: false, locale: 'en' }))
    app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env })
    const page = await app.firstWindow({ timeout: 20000 })
    page.setDefaultTimeout(8000)
    // Set AGENTKEEPER_E2E_SHOTS to a folder to look at the panel.
    const shot = name => process.env.AGENTKEEPER_E2E_SHOTS && page.screenshot({ path: path.join(process.env.AGENTKEEPER_E2E_SHOTS, `pr-${name}.png`) })
    const button = name => page.getByRole('button', { name })
    await button(/^Inbox/).waitFor()
    const repo = path.join(profile, 'project')
    fs.mkdirSync(repo)
    const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    execFileSync('git', ['init', '-q', '-b', 'fix', repo])
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await app.evaluate(({ ipcMain }, projectPath) => {
      const remotes = [{ provider: 'fixture', repository: 'test/demo' }]
      // Changed by the creation steps below.
      const state = globalThis.fixture = { remotes, plugin: { id: 'fixture', name: 'Fixture', enabled: true, status: 'active', pullRequestProvider: true, pullRequestCreate: true }, created: [], failCreate: false, failSuggest: true }
      const pr = { repo: 'test/demo', number: 14, title: 'Fixture PR', headBranch: 'fix', baseBranch: 'main', headSha: 'abc', url: '' }
      const handlers = {
        'projects:list': () => [{ path: projectPath, name: 'Demo', remotes: state.remotes }],
        'plugins:list': () => state.plugin ? [state.plugin] : [],
        'git:suggestPullRequest': () => {
          if (state.failSuggest) throw Error('Fixture agent is not available')
          return { title: 'Suggested title', body: 'Suggested body' }
        },
        'plugins:invoke': (_, runtimeId, provider, command, args) => {
          if (runtimeId !== 'local') throw Error('Unexpected machine')
          if (provider !== 'fixture') throw Error('Unexpected provider')
          if (command === 'fixture.pullRequestProvider.list') return [pr]
          if (command === 'fixture.pullRequestProvider.logs') return 'fixture log'
          if (command === 'fixture.pullRequestProvider.get') return {
            ...pr, checks: [{ id: 'ci', name: 'Build', state: 'fail' }],
            threads: [{ id: 'thread', path: 'foo.ts', line: 8, resolved: false, outdated: false, comments: [{ author: 'reviewer', body: 'Fix this' }] }],
          }
          if (command === 'fixture.pullRequestProvider.create') {
            state.created.push(args)
            if (state.failCreate) throw Error('Fixture create failed')
            return { ...pr, title: args.title, headBranch: args.headBranch }
          }
          throw Error('Unexpected command')
        },
      }
      for (const [channel, handler] of Object.entries(handlers)) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, handler)
      }
    }, `local~${repo}`)
    const openSession = async () => {
      await page.reload()
      await button(/^Inbox/).waitFor()
      const id = await page.evaluate(projectPath => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions')
        const id = store.createOrFocusDraft({ runtimeId: 'local', projectPath, defaultHarnessId: 'claude-code', defaultModel: 'sonnet', defaultUseWorktree: false })
        location.hash = '#/sessions/' + id
        return id
      }, `local~${repo}`)
      await page.waitForFunction(id => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('sessions').currentSession?.localId === id, id)
      await page.evaluate(id => {
        const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
        Object.assign(stores.get('sessions').sessions[id], { isDraft: false, status: 'idle', title: 'Review task' })
        stores.get('rightPanel').reveal('git', id)
      }, id)
    }
    await openSession()
    await button('Link a pull request').click()
    await button(/Fixture PR/).click()
    await button('Load log').click()
    await page.getByText('fixture log').waitFor()
    const switchBranch = name => execFileSync('git', ['-C', repo, 'symbolic-ref', 'HEAD', 'refs/heads/' + name])
    switchBranch('unrelated')
    await button('Fix failed checks').click()
    await page.getByText(/Switch to fix before drafting/).waitFor()
    switchBranch('fix')
    await button('Fix failed checks').click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(input => input.value.includes('fixture log')))
    await button(/Address review comments/).click()
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(input => input.value.includes('fixture log') && input.value.includes('Fix this')))
    await button(/^Inbox.*1/).click()
    await page.getByRole('dialog').getByText(/Fixture PR/).click()
    await button('Unlink pull request').click()
    await button('Link a pull request').waitFor()

    // Creation: Git and the push are real, against a bare repository beside the project.
    const fixture = change => app.evaluate((_, change) => { Object.assign(globalThis.fixture, change); return globalThis.fixture.created }, change)
    const origin = path.join(profile, 'origin.git')
    const pushed = branch => execFileSync('git', ['-C', origin, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + branch], { encoding: 'utf8' }).trim()
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    switchBranch('main')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    git('remote', 'add', 'origin', origin)
    git('push', '-q', '-u', 'origin', 'main')
    const openForm = async () => {
      await openSession()
      await button('Create pull request').click()
    }
    const plugin = await app.evaluate(() => globalThis.fixture.plugin)
    await fixture({ plugin: { ...plugin, pullRequestCreate: false } })
    await openForm()
    await page.getByText('Update the Fixture plugin on This computer to create pull requests.').waitFor()
    await fixture({ plugin: null, remotes: [{ provider: 'github', repository: 'test/demo' }] })
    await openForm()
    await page.getByText('Install the GitHub plugin on This computer to create pull requests.').waitFor()
    await shot('install')
    await fixture({ plugin, remotes: [{ provider: 'fixture', repository: 'test/demo' }] })
    await openForm()
    await page.getByText('main is the default branch. Switch to another branch').waitFor()
    git('switch', '-q', '--detach')
    await openForm()
    await page.getByText('No branch is checked out (detached HEAD)').waitFor()

    git('switch', '-q', '-c', 'feat/create')
    fs.writeFileSync(path.join(repo, 'work.txt'), 'work')
    git('add', 'work.txt')
    git('commit', '-q', '-m', 'add work')
    fs.writeFileSync(path.join(repo, 'left.txt'), 'left')
    await openForm()
    const form = page.getByRole('form', { name: 'Create pull request' })
    const title = form.getByLabel('Title')
    const body = form.getByLabel('Description', { exact: true })
    await form.getByText('1 uncommitted file will not be part').waitFor()
    assert.equal(await form.getByLabel('Base branch').inputValue(), 'main')
    await title.fill('My title')
    await button('Suggest title and description').click()
    await form.getByRole('alert').getByText('Fixture agent is not available').waitFor()
    assert.equal(await title.inputValue(), 'My title')
    await fixture({ failSuggest: false })
    await button('Suggest title and description').click()
    await form.getByText('Your own text was kept').waitFor()
    assert.deepEqual([await title.inputValue(), await body.inputValue()], ['My title', 'Suggested body'])
    await title.press('Enter')
    assert.equal(pushed('feat/create'), '')

    // A hook refuses the push, then the provider refuses the pull request, then both work.
    const hook = path.join(origin, 'hooks', 'pre-receive')
    fs.writeFileSync(hook, '#!/bin/sh\necho "fixture refuses this push" >&2\nexit 1\n', { mode: 0o755 })
    await form.getByLabel('Create as draft').check()
    await shot('form')
    await button('Push and create draft').click()
    await form.getByRole('alert').getByText('fixture refuses this push').waitFor()
    assert.equal(pushed('feat/create'), '')
    assert.deepEqual(await fixture({ failCreate: true }), [])
    fs.rmSync(hook)
    await button('Push and create draft').click()
    await form.getByRole('alert').getByText('Fixture create failed', { exact: true }).waitFor()
    await shot('failed')
    assert.equal(pushed('feat/create'), git('rev-parse', 'HEAD'))
    assert.deepEqual([await title.inputValue(), await body.inputValue()], ['My title', 'Suggested body'])
    await fixture({ failCreate: false })
    await button('Push and create draft').click()
    await page.getByText('test/demo #14').waitFor()
    const created = await fixture({})
    assert.equal(created.length, 2)
    assert.deepEqual(created[1], { repo: 'test/demo', headBranch: 'feat/create', baseBranch: 'main', title: 'My title', body: 'Suggested body', draft: true })
    await shot('linked')
    assert.deepEqual(errors, [])
    console.log('PR selection, logs, drafts, Inbox, unlink and creation passed')
  } finally {
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
