#!/usr/bin/env node
// Runs the desktop vitest suite under Electron's Node runtime, because
// better-sqlite3 is compiled for Electron's ABI by the desktop postinstall.
// Arguments are passed to `vitest run`; with none, the whole suite runs.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const desktop = path.join(root, 'apps/desktop')

function electronBinary() {
  if (process.env.ELECTRON_PATH) return process.env.ELECTRON_PATH
  try {
    return createRequire(path.join(desktop, 'package.json'))('electron')
  } catch (error) {
    console.error('Cannot locate the Electron binary. Reinstall dependencies or set ELECTRON_PATH.')
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

const args = process.argv.slice(2)
const result = spawnSync(
  electronBinary(),
  [path.join(desktop, 'node_modules/vitest/vitest.mjs'), 'run', ...args],
  { cwd: desktop, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
)
process.exit(result.status ?? 1)
