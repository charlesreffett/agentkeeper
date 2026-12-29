// Exercises the in-app browser in real Electron. Run from apps/desktop:
//   node scripts/browser-e2e/run.cjs [--only=tools|app] [--live] [--shots=<dir>] [--verbose]
// The app part needs `pnpm build` first. --live starts a real Claude session.
require('../background.cjs')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runApp } = require('./app.cjs')
const { startFixture } = require('./fixture.cjs')

const desktop = path.resolve(__dirname, '../..')
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const shots = option('shots') && path.resolve(option('shots'))

async function runTools(site) {
  const { build } = await import('vite')
  // Inside the workspace so external packages still resolve.
  const out = path.join(desktop, 'node_modules/.browser-e2e')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeper-browser-tools-'))
  try {
    await build({
      configFile: false,
      root: desktop,
      logLevel: 'error',
      // electron-vite's worker imports; nothing here starts a worker.
      plugins: [{ name: 'module-path', enforce: 'pre', load: (id) => (id.endsWith('?modulePath') ? 'export default ""' : null) }],
      ssr: { external: ['electron'], noExternal: [/^@agentkeeper\//] },
      build: { ssr: path.join(__dirname, 'tools.ts'), outDir: out, emptyOutDir: true, rollupOptions: { output: { format: 'es', entryFileNames: 'tools.mjs' } } },
    })
    const env = { ...process.env, FIXTURE_URL: site.url, FIXTURE_PROFILE: profile, ...(shots ? { FIXTURE_SHOTS: shots } : {}), ...(process.argv.includes('--verbose') ? { FIXTURE_VERBOSE: '1' } : {}) }
    delete env.ELECTRON_RUN_AS_NODE
    const code = await new Promise((resolve) => {
      const child = spawn(require('electron'), [path.join(out, 'tools.mjs'), `--user-data-dir=${profile}`], { cwd: desktop, env, stdio: 'inherit' })
      const timer = setTimeout(() => child.kill('SIGKILL'), 180_000)
      child.on('exit', (status) => { clearTimeout(timer); resolve(status ?? 1) })
    })
    if (code !== 0) throw new Error(`agent tool checks failed (exit ${code})`)
  } finally {
    fs.rmSync(profile, { recursive: true, force: true })
    fs.rmSync(out, { recursive: true, force: true })
  }
}

;(async () => {
  const site = await startFixture()
  try {
    if (shots) fs.mkdirSync(shots, { recursive: true })
    if (option('only') !== 'app') await runTools(site)
    if (option('only') !== 'tools') await runApp(site, { shots, live: process.argv.includes('--live') })
  } finally {
    site.close()
  }
})().catch((error) => { console.error(error); process.exitCode = 1 })
