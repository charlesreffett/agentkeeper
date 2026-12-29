require('./background.cjs')
const { _electron } = require('playwright-core')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
// Run after pnpm build from apps/desktop. --live uses real harness authentication.
// --harness=codex limits the live run to one harness; --shots=<dir> keeps screenshots.
const live = process.argv.includes('--live')
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const harnesses = option('harness') ? [option('harness')] : ['claude-code', 'codex']
const shots = option('shots')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-diff-profile-'))
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-diff-repo-'))
// The renderer names a path together with the runtime it is on.
const repoRef = `local~${repo}`
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
git('init', '-b', 'main'); git('config', 'user.name', 'Diff test'); git('config', 'user.email', 'diff@example.com')
fs.writeFileSync(path.join(repo, 'example.ts'), 'export const value = 1\n')
git('add', '.'); git('commit', '-m', 'initial')
fs.writeFileSync(path.join(repo, 'staged.txt'), 'preserve this staged file\n'); git('add', 'staged.txt')
const index = fs.readFileSync(path.join(repo, '.git/index'))
;(async () => {
  let app
  try {
    // Set when run inside a dev AgentKeeper; it would load that checkout's renderer.
    delete process.env.ELECTRON_RENDERER_URL
    app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, AGENTKEEPER_USER_DATA_DIR: profile, AGENTKEEPER_DEBUG_PORT: '0' } })
    const window = await app.firstWindow()
    window.setDefaultTimeout(30000)
    const errors = []
    window.on('pageerror', error => errors.push(error.message))
    await window.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia)
    const diff = await window.evaluate(repo => window.agentkeeper.diffs.get(repo, { kind: 'uncommitted' }), repoRef)
    assert.equal(diff.files[0].file, 'staged.txt')
    assert.deepEqual(fs.readFileSync(path.join(repo, '.git/index')), index)
    console.log('IPC uncommitted diff and index preservation passed')
    if (live) {
      for (const harnessId of harnesses) {
        const target = harnessId === 'codex' ? 3 : 2
        const id = await window.evaluate(async ({ repo, harnessId, target }) => window.agentkeeper.sessions.start({ projectPath: repo, harnessId, initialPrompt: `This is an isolated feature verification repository. Change only example.ts so its content is exactly "export const value = ${target}" followed by a newline. Do not commit, stage, use other agents, or change any other file. Reply done.`, permissionMode: 'bypassPermissions' }), { repo: repoRef, harnessId, target })
        try {
          const deadline = Date.now() + 180000
          let row
          while (Date.now() < deadline) {
            row = (await window.evaluate(repo => window.agentkeeper.diffs.turns(repo), repoRef)).find(row => row.agentLocalId === id && row.endRef)
            if (row) break
            const state = await window.evaluate(id => window.agentkeeper.sessions.getByLocalId(id), id)
            if (state?.status === 'error') throw new Error(`${harnessId} session failed`)
            await new Promise(resolve => setTimeout(resolve, 500))
          }
          assert.ok(row, `${harnessId} turn snapshot completed`)
          const { lastError } = await window.evaluate(id => window.agentkeeper.sessions.getByLocalId(id), id)
          if (lastError) throw new Error(`${harnessId}: ${lastError}`)
          assert.equal(fs.readFileSync(path.join(repo, 'example.ts'), 'utf8'), `export const value = ${target}\n`)
          const turnDiff = await window.evaluate(({ repo, id, turn }) => window.agentkeeper.diffs.get(repo, { kind: 'turn', agent: id, turn }), { repo: repoRef, id, turn: row.turn })
          assert.equal(turnDiff.files.length, 1)
          assert.equal(turnDiff.files[0].file, 'example.ts')
          assert.deepEqual(fs.readFileSync(path.join(repo, '.git/index')), index)
          const reverted = await window.evaluate(({ repo, id, turn }) => window.agentkeeper.diffs.revert(repo, id, turn), { repo: repoRef, id, turn: row.turn })
          await window.evaluate(({ repo, id, turn }) => window.agentkeeper.diffs.revert(repo, id, turn), { repo: repoRef, id, turn: reverted.undoTurn })
          assert.equal(fs.readFileSync(path.join(repo, 'example.ts'), 'utf8'), `export const value = ${target}\n`)
          const shot = name => shots && window.screenshot({ path: path.join(shots, `${harnessId}-${name}.png`) })
          await window.evaluate(id => { location.hash = `#/sessions/${id}` }, id)
          await window.getByRole('button', { name: 'Open diff', exact: true }).first().click()
          const added = window.locator('.bg-green-500\\/10', { hasText: `value = ${target}` })
          await added.waitFor()
          await added.locator('span[style*="--shiki-token"]').first().waitFor()
          // Reviewing needs the composer beside the pane.
          const composer = await window.locator('textarea[placeholder^="Message"]').boundingBox()
          assert.ok(composer && composer.width > 150, `composer is ${composer?.width}px wide`)
          await shot('unified')
          await added.getByRole('button').click()
          await window.getByPlaceholder('Review note').fill('Use a named constant')
          await window.getByRole('button', { name: 'Add note', exact: true }).click()
          await window.getByLabel('Split view').check()
          await window.getByRole('button', { name: 'Send 1 notes to composer' }).click()
          await window.waitForFunction(() => [...document.querySelectorAll('textarea')].some(box => box.value.includes('example.ts:L1-1') && box.value.includes('Use a named constant')))
          await window.waitForFunction(id => window.agentkeeper.reviewNotes.list(id).then(notes => notes[0]?.status === 'sent'), id)
          await shot('split')
          const before = git('show', `${row.startRef}:example.ts`) + '\n'
          const example = () => fs.readFileSync(path.join(repo, 'example.ts'), 'utf8')
          await window.getByRole('button', { name: 'Revert turn', exact: true }).click()
          await window.getByRole('button', { name: 'Confirm revert', exact: true }).click()
          await window.getByRole('button', { name: 'Undo last revert', exact: true }).waitFor()
          assert.equal(example(), before)
          await shot('reverted')
          await window.getByRole('button', { name: 'Undo last revert', exact: true }).click()
          for (let i = 0; i < 100 && example() === before; i++) await new Promise(resolve => setTimeout(resolve, 100))
          assert.equal(example(), `export const value = ${target}\n`)
          assert.deepEqual(fs.readFileSync(path.join(repo, '.git/index')), index)
          console.log(`${harnessId}: pane, note round trip, UI revert and undo passed`)
          console.log(`${harnessId}: turn diff, index preservation, revert and undo passed`)
        } catch (error) {
          if (shots) await window.screenshot({ path: path.join(shots, `${harnessId}-failure.png`) })
          throw error
        } finally { await window.evaluate(id => window.agentkeeper.sessions.terminate(id), id) }
      }
    }
    assert.deepEqual(errors, [])
  } finally {
    if (app) await app.close()
    fs.rmSync(profile, { recursive: true, force: true })
    fs.rmSync(repo, { recursive: true, force: true })
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
