#!/usr/bin/env node
// Builds a self-contained agentkeeperd server tarball:
//   agentkeeperd-<version>-<platform>-<arch>.tar.gz
//     agentkeeperd-<version>/bin/agentkeeperd   POSIX wrapper
//     agentkeeperd-<version>/bin/ak             the same program under its short name
//     agentkeeperd-<version>/node/bin/node      pinned Node (same major/minor as Electron's)
//     agentkeeperd-<version>/lib/out/main/      the runtime bundle (electron-vite main output)
//     agentkeeperd-<version>/lib/node_modules/  externals with Node-ABI native builds
//     agentkeeperd-<version>/share/             systemd and launchd examples
//
// Linux packages are built inside Docker so native modules (better-sqlite3,
// node-pty, keytar) compile for the target's glibc and Node ABI.
//
// Usage: node scripts/runtime/package-server.mjs [--arch arm64|x64] [--platform linux|darwin] [--skip-build] [--out dist/runtime]
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { builtinModules } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DESKTOP = path.join(ROOT, 'apps', 'desktop')
// Keep in step with the Node inside the Electron version apps/desktop ships.
export const NODE_VERSION = '24.15.0'
const BUILD_IMAGE = `node:${NODE_VERSION}-bookworm`
const ENTRIES = ['agentkeeperd-cli.js', 'agentkeeperd.js']

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}
const flag = (name) => process.argv.includes(`--${name}`)

const platform = arg('platform', 'linux')
const arch = arg('arch', os.arch() === 'arm64' ? 'arm64' : 'x64')
const outDir = path.resolve(ROOT, arg('out', 'dist/runtime'))
if (!['arm64', 'x64'].includes(arch)) throw new Error(`Unsupported arch ${arch}`)
if (!['linux', 'darwin'].includes(platform)) throw new Error(`Unsupported platform ${platform}`)

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(' ')}`)
  execFileSync(command, args, { stdio: 'inherit', ...options })
}

if (!flag('skip-build')) {
  run('pnpm', ['-r', '--filter', './packages/*', 'build'], { cwd: ROOT })
  run('pnpm', ['--filter', 'desktop', 'exec', 'electron-vite', 'build'], { cwd: ROOT })
}

const version = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')).version
const name = `agentkeeperd-${version}`
const mainOut = path.join(DESKTOP, 'out', 'main')
for (const entry of ENTRIES) if (!fs.existsSync(path.join(mainOut, entry))) throw new Error(`Missing ${entry}; build the desktop first`)

// Only the files the runtime graph reaches, and the bare modules they import.
const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))
const files = new Set()
const externals = new Set()
const queue = [...ENTRIES]
while (queue.length) {
  const file = queue.shift()
  if (files.has(file)) continue
  files.add(file)
  const source = fs.readFileSync(path.join(mainOut, file), 'utf8')
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)) {
    const specifier = match[1]
    if (!/^(\.{1,2}\/[\w./-]+|(@[\w.-]+\/)?[\w.-]+(\/[\w./-]+)?)$/.test(specifier)) continue
    if (specifier.startsWith('.')) queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)))
    else if (!builtins.has(specifier) && !builtins.has(specifier.split('/')[0])) {
      externals.add(specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0])
    }
  }
  // Workers forked by path (`?modulePath` imports) are referenced as strings.
  for (const match of source.matchAll(/["'](?:\.\/)?((?:chunks\/)?[\w.-]+-[\w-]{8}\.js)["']/g)) {
    const candidate = match[1].startsWith('chunks/') || !fs.existsSync(path.join(mainOut, path.posix.dirname(file), match[1]))
      ? match[1] : path.posix.join(path.posix.dirname(file), match[1])
    if (fs.existsSync(path.join(mainOut, candidate))) queue.push(candidate)
  }
}
if (externals.has('electron')) throw new Error('The runtime bundle imports electron; see apps/desktop/src/main/runtime/electron-boundary.test.ts')

const dependencies = {}
for (const dependency of [...externals].sort()) {
  const manifest = path.join(DESKTOP, 'node_modules', dependency, 'package.json')
  if (!fs.existsSync(manifest)) throw new Error(`Cannot resolve ${dependency} from apps/desktop`)
  dependencies[dependency] = JSON.parse(fs.readFileSync(manifest, 'utf8')).version
}

const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentkeeperd-stage-'))
const stage = path.join(stageRoot, name)
const lib = path.join(stage, 'lib')
for (const file of files) {
  fs.mkdirSync(path.join(lib, 'out', 'main', path.dirname(file)), { recursive: true })
  fs.copyFileSync(path.join(mainOut, file), path.join(lib, 'out', 'main', file))
}
fs.writeFileSync(path.join(lib, 'package.json'), `${JSON.stringify({ name: 'agentkeeperd', version, private: true, type: 'module', dependencies }, null, 2)}\n`)

fs.mkdirSync(path.join(stage, 'bin'), { recursive: true })
fs.writeFileSync(path.join(stage, 'bin', 'agentkeeperd'), `#!/bin/sh
# agentkeeperd ${version}: runs the bundled Node on the bundled runtime.
set -e
self=$(readlink -f "$0" 2>/dev/null || echo "$0")
root=$(cd "$(dirname "$self")/.." && pwd)
export AGENTKEEPERD_BIN="$root/bin/agentkeeperd"
export AGENTKEEPERD_NAME="$(basename "$0")"
export AGENTKEEPER_RUNTIME_PACKAGED=1
exec "$root/node/bin/node" "$root/lib/out/main/agentkeeperd-cli.js" "$@"
`, { mode: 0o755 })
fs.symlinkSync('agentkeeperd', path.join(stage, 'bin', 'ak'))

const share = path.join(stage, 'share')
fs.mkdirSync(path.join(share, 'systemd'), { recursive: true })
fs.mkdirSync(path.join(share, 'launchd'), { recursive: true })
fs.writeFileSync(path.join(share, 'systemd', 'README'), `These are examples for an install in /opt/agentkeeper.
\`agentkeeperd service install\` (per user) and \`sudo agentkeeperd admin enable <user>\`
write the same units with the real install path, so you rarely need to copy these.
`)
fs.writeFileSync(path.join(stage, 'VERSION'), `${version}\n`)

console.log(`runtime files: ${files.size}; externals: ${Object.entries(dependencies).map(([k, v]) => `${k}@${v}`).join(', ')}`)

if (platform === 'linux') {
  const dockerPlatform = `linux/${arch === 'x64' ? 'amd64' : 'arm64'}`
  run('docker', ['run', '--rm', '--platform', dockerPlatform, '-v', `${stage}:/stage`, '-w', '/stage/lib', BUILD_IMAGE, 'sh', '-ec', [
    'npm install --omit=dev --no-audit --no-fund --loglevel=error',
    'mkdir -p /stage/node/bin && cp /usr/local/bin/node /stage/node/bin/node',
    '/stage/bin/agentkeeperd version',
    '/stage/bin/ak help | grep -q "^Usage: ak "',
    // Unit examples come from the code that writes the real ones.
    '/stage/bin/agentkeeperd service print --out /stage/share --bin /opt/agentkeeper/bin/agentkeeperd',
    `chown -R ${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0} /stage`,
  ].join(' && ')])
} else {
  if (process.platform !== 'darwin' || os.arch() !== (arch === 'x64' ? 'x64' : 'arm64')) throw new Error('A macOS package must be built on a Mac of the same architecture')
  if (process.versions.node !== NODE_VERSION) console.warn(`warning: host Node is ${process.versions.node}, the package pins ${NODE_VERSION}; native modules follow the host ABI`)
  run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: lib })
  fs.mkdirSync(path.join(stage, 'node', 'bin'), { recursive: true })
  fs.copyFileSync(process.execPath, path.join(stage, 'node', 'bin', 'node'))
  fs.chmodSync(path.join(stage, 'node', 'bin', 'node'), 0o755)
}

if (platform === 'darwin') run(path.join(stage, 'bin', 'agentkeeperd'), ['service', 'print', '--out', share, '--bin', '/opt/agentkeeper/bin/agentkeeperd'])

fs.mkdirSync(outDir, { recursive: true })
const tarball = path.join(outDir, `${name}-${platform}-${arch}.tar.gz`)
// macOS tar would add `._` files for extended attributes, which `upgrade` refuses, and a warning per file on Linux.
run('tar', ['--no-xattrs', '-czf', tarball, '-C', stageRoot, name], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
// `agentkeeperd upgrade` checks this file when it sits next to the tarball.
fs.writeFileSync(`${tarball}.sha256`, `${createHash('sha256').update(fs.readFileSync(tarball)).digest('hex')}  ${path.basename(tarball)}\n`)
fs.rmSync(stageRoot, { recursive: true, force: true })
console.log(`\n${tarball} (${(fs.statSync(tarball).size / 1024 / 1024).toFixed(1)} MB)`)
