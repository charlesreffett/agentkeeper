require('./background.cjs')
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
// Run after pnpm build from apps/desktop. Adds, edits, turns off, and removes an
// MCP server through Settings in the real app, reloading to check what was kept.
// --shots=<dir> keeps screenshots.
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8)
if (shots) fs.mkdirSync(shots, { recursive: true })
const root = path.resolve(__dirname, '..')
const userData = fs.realpathSync(fs.mkdtempSync('/tmp/ak-mcp-'))
const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
})
const pass = (name) => console.log(`PASS ${name}`)

async function main() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|npm_|AGENTKEEPER_)/.test(k)))
  const app = await _electron.launch({
    executablePath: require('electron'), timeout: 60_000, args: [root],
    env: { ...env, AGENTKEEPER_BACKGROUND: process.env.AGENTKEEPER_BACKGROUND, AGENTKEEPER_USER_DATA_DIR: userData, AGENTKEEPER_DEBUG_PORT: String(await freePort()), AGENTKEEPER_STUB_HARNESS: '1' },
  })
  let page
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(15_000)
    const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }) }
    const open = async () => {
      await page.waitForFunction(() => !!window.agentkeeper)
      await page.evaluate(() => { location.hash = '#/settings/mcp' })
      await page.reload()
      await page.getByRole('button', { name: '+ Add MCP server' }).waitFor()
    }
    const stored = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).mcpServers
    const form = page.getByTestId('mcp-form')
    const row = page.getByTestId('mcp-server')
    const addRow = async (button, ...values) => {
      await form.getByRole('button', { name: button, exact: true }).click()
      for (const [i, value] of values.entries()) {
        if (i) await page.keyboard.press('Tab')
        await page.keyboard.type(value)
      }
    }

    await open()
    await page.getByRole('button', { name: '+ Add MCP server' }).click()
    await form.getByRole('button', { name: 'Add server' }).click()
    await form.getByRole('alert').filter({ hasText: 'Name is required' }).waitFor()
    await form.getByLabel('Name', { exact: true }).fill('Blender MCP')
    await form.getByLabel('Command', { exact: true }).fill('/opt/homebrew/bin/uvx')
    const args = ['--from', 'git+https://projects.blender.org/lab/blender_mcp.git#subdirectory=mcp', 'blender-mcp']
    for (const arg of args) await addRow('Add argument', arg)
    await addRow('Add environment variable', 'BLENDER_PORT', '9876')
    await addRow('Add variable', 'BLENDER_TOKEN')
    await form.getByLabel('Working directory').fill('~/code')
    await shot('form')
    await form.getByRole('button', { name: 'Add server' }).click()
    await row.filter({ hasText: 'Blender MCP' }).waitFor()
    await form.waitFor({ state: 'detached' })
    const expected = { name: 'Blender MCP', type: 'stdio', enabledByDefault: true, command: '/opt/homebrew/bin/uvx', args, env: { BLENDER_PORT: '9876' }, envPassthrough: ['BLENDER_TOKEN'], cwd: '~/code' }
    const [{ id, ...entry }] = stored()
    assert.deepEqual(entry, expected)
    await open()
    await row.filter({ hasText: 'Blender MCP' }).waitFor()
    await shot('list')
    pass('a new server is saved and survives a reload')

    await row.getByRole('button', { name: 'Edit' }).click()
    await form.getByRole('button', { name: 'Remove: Arguments 2' }).click()
    await form.getByLabel('Arguments 2', { exact: true }).fill('two words')
    await form.getByRole('button', { name: 'Save changes' }).click()
    await form.waitFor({ state: 'detached' })
    assert.deepEqual(stored(), [{ id, ...expected, args: ['--from', 'two words'] }])
    pass('an edit keeps the other fields')

    await page.getByRole('button', { name: '+ Add MCP server' }).click()
    await form.getByLabel('Name', { exact: true }).fill('docs')
    await form.getByLabel('Type').selectOption('http')
    await form.getByLabel('URL').fill('https://example.test/mcp')
    await addRow('Add header', 'Authorization', 'Bearer x')
    await shot('http')
    await page.keyboard.press('Enter')
    await row.filter({ hasText: 'docs' }).waitFor()
    assert.deepEqual(stored()[1].headers, { Authorization: 'Bearer x' })
    pass('a remote server keeps its headers')

    await row.first().getByRole('switch').click()
    await row.first().locator('[role=switch][data-state=unchecked]').waitFor()
    await row.first().getByRole('button', { name: 'Remove' }).click()
    await row.nth(1).waitFor({ state: 'detached' })
    assert.deepEqual(stored().map((e) => e.name), ['docs'])
    pass('servers can be turned off and removed')
  } catch (error) {
    if (shots && page) await page.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
    throw error
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(userData, { recursive: true, force: true })
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
