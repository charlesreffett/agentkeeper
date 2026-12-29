// Run after building the desktop app with node scripts/pr-feedback-e2e.cjs.
require('./background.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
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
    const button = name => page.getByRole('button', { name })
    await button(/^Inbox/).waitFor()
    const repo = path.join(profile, 'project')
    fs.mkdirSync(repo)
    require('node:child_process').execFileSync('git', ['init', '-q', '-b', 'fix', repo])
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await app.evaluate(({ ipcMain }, projectPath) => {
      const remotes = [{ provider: 'fixture', repository: 'test/demo' }]
      const pr = { repo: 'test/demo', number: 14, title: 'Fixture PR', headBranch: 'fix', baseBranch: 'main', headSha: 'abc', url: '' }
      const handlers = {
        'projects:list': () => [{ path: projectPath, name: 'Demo', remotes }],
        'plugins:list': () => [{ id: 'fixture', pullRequestProvider: true }],
        'plugins:invoke': (_, runtimeId, provider, command) => {
          if (runtimeId !== 'local') throw Error('Unexpected machine')
          if (provider !== 'fixture') throw Error('Unexpected provider')
          if (command === 'fixture.pullRequestProvider.list') return [pr]
          if (command === 'fixture.pullRequestProvider.logs') return 'fixture log'
          if (command === 'fixture.pullRequestProvider.get') return {
            ...pr, checks: [{ id: 'ci', name: 'Build', state: 'fail' }],
            threads: [{ id: 'thread', path: 'foo.ts', line: 8, resolved: false, outdated: false, comments: [{ author: 'reviewer', body: 'Fix this' }] }],
          }
          throw Error('Unexpected command')
        },
      }
      for (const [channel, handler] of Object.entries(handlers)) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, handler)
      }
    }, `local~${repo}`)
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
    await button('Link a pull request').click()
    await button(/Fixture PR/).click()
    await button('Load log').click()
    await page.getByText('fixture log').waitFor()
    const switchBranch = name => require('node:child_process').execFileSync('git', ['-C', repo, 'symbolic-ref', 'HEAD', 'refs/heads/' + name])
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
    assert.deepEqual(errors, [])
    console.log('PR selection, logs, drafts, Inbox and unlink passed')
  } finally {
    await app?.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
