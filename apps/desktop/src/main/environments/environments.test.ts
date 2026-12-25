import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createOutputSchema,
  environmentRecipeSchema,
  normalizeHostKey,
  resolveRecipe,
  type EnvironmentDestroyPreview,
  type EnvironmentInfo,
  type EnvironmentRecipeInput,
} from '../../shared/environments'
import type { DeviceScope } from '../../shared/ipc-contract'
import { parseProjectConfigText } from '../../shared/project-config'
import { buildProjectConfig } from '../project-config'
import { normalizeSshConnection } from '../settings-normalize'
import { sshArgs } from '../runtime-ssh'
import { callDeviceMethod, setDeviceRuntimeHandlers } from '../remote/device-methods'
import { environmentConnection } from './connection'
import { environmentHandlers } from './handlers'
import { EnvironmentManager, type EnvironmentManagerOptions } from './manager'
import { parseInspection, SshEnvironmentRemote, type EnvironmentRemote } from './remote'
import { processStart } from './run-command'
import { ensureLoginKey, environmentSshOptions, HostKeyMismatchError, pinHostKey, type runSsh } from './ssh'
import { EnvironmentStore, ownerId } from './store'

// Device calls below only reach the environment handlers.
vi.mock('../remote/service', () => ({}))
vi.mock('../remote/desktop-port', () => ({ desktopVoice: {} }))

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f'
const OTHER_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP/+/fz7+vn49/b19PPy8fDv7u3s6+rp6Ofm5eTj4uHg'
const ID = 'ak-0123456789ab'
const SSH = { host: '127.0.0.1', user: 'dev', port: 2200, hostKey: KEY }

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak environments ')) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

describe('recipe schema', () => {
  const base = { create: 'c', status: 's', destroy: 'd' }

  it('needs create, status, and destroy, and pairs suspend with resume', () => {
    expect(environmentRecipeSchema.safeParse(base).success).toBe(true)
    for (const key of ['create', 'status', 'destroy']) expect(environmentRecipeSchema.safeParse({ ...base, [key]: undefined }).success).toBe(false)
    expect(environmentRecipeSchema.safeParse({ ...base, suspend: 'x' }).success).toBe(false)
    expect(environmentRecipeSchema.safeParse({ ...base, suspend: 'x', resume: 'y' }).success).toBe(true)
    expect(environmentRecipeSchema.safeParse({ ...base, extra: 1 }).success).toBe(false)
    expect(environmentRecipeSchema.safeParse({ ...base, env: { AGENTKEEPER_ENV_ID: 'x' } }).success).toBe(false)
  })

  it('never suspends automatically unless asked', () => {
    expect(resolveRecipe('r', base, 'project', 'linux').idleSuspendMinutes).toBeNull()
  })

  it('reports catalog keys for its own messages', () => {
    const parsed = parseProjectConfigText(JSON.stringify({ actions: {}, environments: { r: { ...base, suspend: 'x' } } }), 'project')
    expect(parsed).toMatchObject({ ok: false, issues: [{ path: 'environments.r', key: 'projectActions.validation.suspendPair' }] })
  })
})

describe('trust hash', () => {
  const build = (project: unknown, local: unknown = null, platform: 'linux' | 'macos' = 'linux') => {
    const state = (value: unknown) => ({ path: 'x', exists: value !== null, text: value === null ? null : JSON.stringify(value), mtimeMs: 1 })
    return buildProjectConfig({ projectPath: '/repo', platform, project: state(project), local: state(local) })
  }
  const recipe = { create: 'make vm', status: 'vm status', destroy: 'vm rm' }
  const config = (change: object = {}) => ({ actions: { check: { run: 'pnpm check' } }, environments: { vm: { ...recipe, ...change } } })

  it('keeps the hash of configs without environments', () => {
    // sha256 of the canonical JSON as shipped before environments existed.
    expect(build({ actions: { check: { run: 'pnpm check' } } }).hash).toBe('8256fffee54250a794993960271ab085292deb588870abad7ff9196d18c1ec4a')
  })

  it('changes with every field that changes what runs', () => {
    const hashes = [config(), config({ create: 'make vm2' }), config({ destroy: 'true' }), config({ env: { A: '1' } }), config({ idleSuspendMinutes: 30 }), config({ status: { run: 'vm status', timeoutSec: 5 } }), config({ list: 'vm ls' })]
      .map((value) => build(value).hash)
    hashes.push(build(config(), { environments: { vm: recipe } }).hash)
    expect(new Set(hashes).size).toBe(hashes.length)
    expect(build(config({ label: 'Renamed' })).hash).toBe(hashes[0])
  })

  it('needs trust for a config that only has environments', () => {
    expect(build({ actions: {}, environments: { vm: recipe } }).hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('hashes the command for this OS', () => {
    const value = config({ create: { run: 'a', macos: 'b' } })
    expect(build(value).environments[0]!.commands.create!.command).toBe('a')
    expect(build(value, null, 'macos').environments[0]!.commands.create!.command).toBe('b')
  })
})

describe('create output', () => {
  const parse = (ssh: object, extra: object = {}) => createOutputSchema.safeParse({ ssh: { ...SSH, ...ssh }, ...extra })

  it('accepts a destination and drops the host key comment', () => {
    const parsed = parse({ hostKey: `${KEY} root@box\n`, profile: 'work', command: '~/bin/agentkeeperd' }, { resource: 'vm-1', workspaces: ['/workspace'] })
    expect(parsed.data?.ssh).toMatchObject({ hostKey: KEY, identity: 'agentkeeper' })
  })

  it.each([
    ['option-like host', { host: '-oProxyCommand=x' }],
    ['shell in host', { host: 'a;b' }],
    ['host with user', { host: 'root@a' }],
    ['option-like user', { user: '-l' }],
    ['port 0', { port: 0 }],
    ['text port', { port: '22' }],
    ['shell in command', { command: 'agentkeeperd; rm' }],
    ['option-like command', { command: '-x' }],
    ['bad profile', { profile: 'Work!' }],
    ['no host key', { hostKey: undefined }],
    ['two host keys', { hostKey: `${KEY}\n${OTHER_KEY}` }],
    ['wrong key type', { hostKey: KEY.replace('ssh-ed25519', 'ssh-rsa') }],
    ['certificate authority marker', { hostKey: `@cert-authority * ${KEY}` }],
    ['unknown field', { password: 'x' }],
  ])('rejects %s', (_name, change) => { expect(parse(change).success).toBe(false) })

  it('rejects workspace paths a shell would read', () => {
    for (const workspace of ['relative', '/a b', '/a;b', '/$(x)']) expect(parse({}, { workspaces: [workspace] }).success).toBe(false)
  })

  it('checks the key blob', () => {
    expect(normalizeHostKey('ssh-ed25519 AAAA')).toBeNull()
    expect(normalizeHostKey('ssh-ed25519')).toBeNull()
  })
})

describe('pinned ssh access', () => {
  const effective = (id: string) => {
    const args = environmentSshOptions(dir, id, 'agentkeeper')
    return execFileSync('ssh', ['-T', '-G', '-F', '/dev/null', ...args, 'ssh://dev@127.0.0.1:2200'], { encoding: 'utf8' })
  }

  it('trusts only its own known_hosts file, also with a space in the path', () => {
    pinHostKey(dir, ID, KEY)
    const file = path.join(dir, ID, 'known_hosts')
    expect(fs.readFileSync(file, 'utf8')).toBe(`agentkeeper-${ID} ${KEY}\n`)
    const config = effective(ID)
    expect(config).toContain('stricthostkeychecking true')
    expect(config).toContain('globalknownhostsfile /dev/null')
    expect(config).toContain(`hostkeyalias agentkeeper-${ID}`)
    expect(config).toContain('forwardagent no')
    expect(config.split('\n').find((line) => line.startsWith('userknownhostsfile'))).toContain(file)
    expect(config).not.toContain('.ssh/known_hosts')
  })

  it('refuses ids that are not ours', () => {
    expect(() => pinHostKey(dir, '../../x', KEY)).toThrow()
  })

  it('makes one private login key', () => {
    const key = ensureLoginKey(dir)
    expect(key).toMatch(/^ssh-ed25519 \S+ agentkeeper$/)
    expect(ensureLoginKey(dir)).toBe(key)
    expect(fs.statSync(path.join(dir, 'id_ed25519')).mode & 0o777).toBe(0o600)
  })

  it('becomes a saved connection that survives the settings check', () => {
    const connection = environmentConnection({ id: ID, name: 'box', ssh: { ...SSH, identity: 'agentkeeper', profile: 'work' }, remoteCommand: '~/x/agentkeeperd' }, 'local')
    expect(normalizeSshConnection(connection)).toEqual(connection)
    const args = sshArgs(connection, dir)
    expect(args.join(' ')).toContain('StrictHostKeyChecking=yes')
    expect(args.slice(args.indexOf('--'))).toEqual(['--', 'ssh://dev@127.0.0.1:2200', '~/x/agentkeeperd', 'connect', '--stdio', '--profile', 'work'])
    expect(sshArgs({ target: 'a@b' }).join(' ')).not.toContain('KnownHosts')
  })

  it('never drops the pin from a damaged setting', () => {
    const environment = { id: ID, identity: 'user', managedBy: 'local' }
    expect(normalizeSshConnection({ target: 'a@b', environment })).toEqual({ target: 'a@b', environment })
    for (const damaged of [null, { ...environment, id: 'x' }, { ...environment, identity: 'x' }, { ...environment, managedBy: 'x' }]) {
      expect(normalizeSshConnection({ target: 'a@b', environment: damaged })).toBeNull()
    }
  })
})

describe('state file', () => {
  it('keeps the owner id when the records are lost', () => {
    const owner = ownerId(dir)
    expect(owner).toMatch(/^[0-9a-f]{16}$/)
    fs.writeFileSync(path.join(dir, 'state.json'), 'damaged')
    expect(ownerId(dir)).toBe(owner)
  })

  it('counts revisions and refuses to replace a file it cannot read', () => {
    const file = path.join(dir, 'state.json')
    const store = new EnvironmentStore(file)
    expect(store.revision).toBe(0)
    store.insert({ id: ID } as never)
    store.update(ID, { name: 'x' })
    expect(store.revision).toBe(2)
    fs.writeFileSync(file, '{"version":1,')
    expect(() => store.list()).toThrow()
    expect(() => store.remove(ID)).toThrow()
    expect(fs.readFileSync(file, 'utf8')).toBe('{"version":1,')
  })
})

describe('work inspection', () => {
  it('reports only repositories with work, and notices a cut-off search', () => {
    expect(parseInspection('banner\nrepo\t0\t0\t0\t/a\nrepo\t1\t2\t3\t/b\tc\nunreadable\t/d\nend\n')).toEqual({
      repositories: [{ path: '/b\tc', uncommitted: 1, unpushed: 2, stashes: 3 }, { path: '/d', uncommitted: 0, unpushed: 0, stashes: 0, unreadable: true }],
      incomplete: false,
    })
    expect(parseInspection('repo\t0\t0\t0\t/a\n').incomplete).toBe(true)
    expect(parseInspection('nogit\n').incomplete).toBe(true)
  })

  it('finds uncommitted, unpushed, stashed, and worktree-only work in real repositories', async () => {
    const home = path.join(dir, 'home')
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'pipe' })
    fs.mkdirSync(path.join(home, 'src'), { recursive: true })
    execFileSync('git', ['init', '-q', '--bare', path.join(dir, 'origin')])
    const clone = (name: string) => {
      const at = path.join(home, 'src', name)
      execFileSync('git', ['clone', '-q', path.join(dir, 'origin'), at], { stdio: 'pipe' })
      return at
    }
    const seed = clone('clean')
    git(seed, 'commit', '--allow-empty', '-qm', 'a')
    git(seed, 'push', '-q', 'origin', 'HEAD')
    git(seed, 'fetch', '-q')
    const dirty = clone('dirty')
    git(dirty, 'fetch', '-q')
    git(dirty, 'worktree', 'add', '-q', '-b', 'side', path.join(home, 'src', 'tree'))
    git(path.join(home, 'src', 'tree'), 'commit', '--allow-empty', '-qm', 'unpushed')
    fs.writeFileSync(path.join(dirty, 'new.txt'), 'x')
    const remote = new SshEnvironmentRemote({
      root: dir, userData: dir, version: '1.0.0', packaged: true,
      ssh: async (_root, _id, _ssh, run) => ({
        code: 0, stderr: '',
        stdout: execFileSync('sh', ['-s', '--'], { input: run.input as string, encoding: 'utf8', env: { ...process.env, HOME: home } }),
      }),
    })
    const found = await remote.inspectWork(ID, { ...SSH, identity: 'agentkeeper' }, [])
    expect(found.incomplete).toBe(false)
    expect(found.repositories).toEqual([
      { path: path.join(home, 'src', 'dirty'), uncommitted: 1, unpushed: 1, stashes: 0 },
      { path: path.join(home, 'src', 'tree'), uncommitted: 0, unpushed: 1, stashes: 0 },
    ])
  })
})

describe('installing agentkeeperd', () => {
  const ssh = { ...SSH, identity: 'agentkeeper' as const }
  const signal = new AbortController().signal
  const make = (answer: (command: string, input: unknown) => { code?: number; stdout?: string }) => {
    const commands: string[] = []
    const run: typeof runSsh = async (_root, _id, _ssh, options) => {
      commands.push(options.remoteCommand)
      return { code: 0, stdout: '', stderr: '', ...answer(options.remoteCommand, options.input) }
    }
    return { commands, remote: new SshEnvironmentRemote({ root: dir, userData: dir, version: '1.2.3', packaged: true, ssh: run, sshWaitMs: 0 }) }
  }

  it('uses an installed agentkeeperd that speaks the same protocol', async () => {
    const { remote, commands } = make(() => ({ stdout: 'Welcome!\n{"version":"9.9.9","protocol":2}\n' }))
    expect(await remote.ensureRuntime(ID, ssh, signal)).toEqual({ remoteCommand: 'agentkeeperd', version: '9.9.9' })
    expect(commands).toHaveLength(1)
  })

  it('installs the package for the machine when the installed one is missing or incompatible', async () => {
    fs.mkdirSync(path.join(dir, 'runtime-packages'))
    const tarball = path.join(dir, 'runtime-packages', 'agentkeeperd-1.2.3-linux-arm64.tar.gz')
    fs.writeFileSync(tarball, 'x')
    let installed = false
    const { remote } = make((command, input) => {
      if (command === 'agentkeeperd version --json') return { stdout: '{"version":"0.1.0","protocol":1}' }
      if (command === 'uname -sm') return { stdout: 'Linux aarch64\n' }
      if (command.startsWith('sh -c')) { installed = true; expect(input).toEqual({ file: tarball }); return {} }
      return installed ? { stdout: '{"version":"1.2.3","protocol":2}' } : { code: 127 }
    })
    expect(await remote.ensureRuntime(ID, ssh, signal)).toEqual({ remoteCommand: '~/.agentkeeper/runtime/1.2.3/bin/agentkeeperd', version: '1.2.3' })
  })

  it('names the missing package', async () => {
    const { remote } = make((command) => command === 'uname -sm' ? { stdout: 'Linux x86_64\n' } : { code: 127 })
    await expect(remote.ensureRuntime(ID, ssh, signal)).rejects.toThrow('agentkeeperd-1.2.3-linux-x64.tar.gz')
  })

  it('reports idle time, and says when the runtime there cannot tell', async () => {
    const activity = (status: object, answer: object = {}) => {
      const { remote } = make(() => ({ stdout: JSON.stringify(status) }))
      vi.spyOn(remote as unknown as { runtimeActivity(): Promise<unknown> }, 'runtimeActivity').mockResolvedValue(answer)
      return remote.activity(ID, ssh, 'agentkeeperd')
    }
    expect(await activity({ running: true, clients: [{ name: 'desktop' }] }, { activeSessions: 0, idleForMs: 5 })).toEqual({ running: true, activeSessions: 0, idleForMs: 5 })
    expect(await activity({ running: true }, { activeSessions: 1, devices: 0 })).toEqual({ running: true, activeSessions: 1, idleForMs: null })
    expect(await activity({ running: false })).toEqual({ running: false, activeSessions: 0, idleForMs: null })
  })

  it('does not retry a wrong host key', async () => {
    let calls = 0
    const remote = new SshEnvironmentRemote({ root: dir, userData: dir, version: '1', packaged: true, sshWaitMs: 60_000, ssh: async () => { calls++; throw new HostKeyMismatchError('x') } })
    await expect(remote.waitForSsh(ID, ssh, signal)).rejects.toThrow(/different host key/)
    expect(calls).toBe(1)
  })
})

// A provider made of files: $VMS/<id> holds the state of each machine.
const PROVIDER = `
vm="$VMS/$AGENTKEEPER_ENV_ID"; echo "$1" >> "$VMS/../calls"
ssh='{"host":"127.0.0.1","port":2200,"user":"dev","hostKey":"'"\${HOST_KEY}"'"}'
case "$1" in
  create) [ -s "$AGENTKEEPER_ENV_AUTHORIZED_KEYS_FILE" ] || exit 9; echo running > "$vm"; [ -z "\${SLOW:-}" ] || sleep "$SLOW"
    printf '{"ssh":%s,"resource":"vm-%s"}' "$ssh" "$AGENTKEEPER_ENV_ID" > "$AGENTKEEPER_ENV_OUTPUT" ;;
  status) if [ -e "$vm" ]; then s=$(cat "$vm"); else s=destroyed; fi; printf '{"state":"%s"}' "$s" > "$AGENTKEEPER_ENV_OUTPUT" ;;
  suspend) echo suspended > "$vm" ;;
  resume) echo running > "$vm"; printf '{"ssh":%s}' "$ssh" > "$AGENTKEEPER_ENV_OUTPUT" ;;
  destroy) rm -f "$vm" ;;
  list) (printf '{"environments":['; s=; for f in "$VMS"/ak-*; do [ -e "$f" ] || continue; printf '%s{"id":"%s"}' "$s" "$(basename "$f")"; s=,; done; printf ']}') > "$AGENTKEEPER_ENV_OUTPUT" ;;
esac
`

describe.skipIf(process.platform === 'win32')('lifecycle', () => {
  let vms: string
  let trusted: boolean
  let recipeInput: EnvironmentRecipeInput | null
  let now: number
  let remote: EnvironmentRemote
  let changes: EnvironmentInfo[][]
  const managers: EnvironmentManager[] = []

  beforeEach(() => {
    vms = path.join(dir, 'vms')
    fs.mkdirSync(vms)
    const script = path.join(dir, 'provider.sh')
    fs.writeFileSync(script, PROVIDER)
    const run = (command: string) => `sh "$PROVIDER" ${command}`
    recipeInput = {
      create: run('create'), status: run('status'), suspend: run('suspend'), resume: run('resume'), destroy: run('destroy'), list: run('list'),
      env: { VMS: vms, PROVIDER: script, HOST_KEY: KEY },
    }
    trusted = true
    now = 1_000_000
    changes = []
    remote = {
      waitForSsh: vi.fn(async () => {}),
      ensureRuntime: vi.fn(async () => ({ remoteCommand: 'agentkeeperd', version: '1.0.0' })),
      inspectWork: vi.fn(async () => ({ repositories: [], incomplete: false })),
      activity: vi.fn(async () => ({ running: true, activeSessions: 0, idleForMs: 0 })),
    }
  })
  afterEach(async () => { for (const manager of managers.splice(0)) await manager.stop() })

  function start(options: Partial<EnvironmentManagerOptions> = {}): EnvironmentManager {
    const manager = new EnvironmentManager({
      root: path.join(dir, 'environments'),
      owner: 'owner',
      store: new EnvironmentStore(path.join(dir, 'environments', 'state.json')),
      recipes: {
        current: async () => recipeInput ? { recipe: resolveRecipe('vm', recipeInput, 'project', 'linux'), hash: `hash:${JSON.stringify(recipeInput)}`, trusted } : null,
        isTrusted: () => trusted,
        untrusted: () => new Error('untrusted'),
      },
      remote,
      onChange: (list) => changes.push(list),
      settleTimeoutMs: 200,
      settleIntervalMs: 20,
      now: () => now,
      ...options,
    })
    managers.push(manager)
    return manager
  }

  const calls = () => fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : []
  const settled = async (manager: EnvironmentManager, id: string) => {
    await vi.waitFor(() => { expect(manager.list().find((entry) => entry.id === id)!.operation).toBeNull() }, { timeout: 15_000, interval: 20 })
    return manager.list().find((entry) => entry.id === id)!
  }
  const made = async (manager: EnvironmentManager) => {
    const { id } = await manager.create({ projectPath: dir, recipeId: 'vm', name: 'box' })
    return settled(manager, id)
  }
  const destroy = async (manager: EnvironmentManager, id: string) => manager.destroy(id, (await manager.previewDestroy(id)).confirmation)

  it('creates, suspends, resumes, destroys, and forgets', async () => {
    const manager = start()
    const environment = await made(manager)
    expect(environment).toMatchObject({ state: 'ready', name: 'box', runtimeVersion: '1.0.0', error: null, destination: { port: 2200, hostKey: KEY } })
    expect(fs.readFileSync(path.join(dir, 'environments', environment.id, 'known_hosts'), 'utf8')).toContain(KEY)
    expect(await manager.connectionTarget(environment.id)).toMatchObject({ id: environment.id, remoteCommand: 'agentkeeperd' })
    expect((await manager.suspend(environment.id)).state).toBe('suspended')
    await expect(manager.connectionTarget(environment.id)).rejects.toThrow()
    expect((await manager.resume(environment.id)).state).toBe('ready')
    expect(() => manager.forget(environment.id)).toThrow()
    expect(await destroy(manager, environment.id)).toMatchObject({ status: 'done', environment: { state: 'destroyed', lastCheck: { state: 'destroyed' } } })
    // Again: still fine, and only checks.
    expect(await destroy(manager, environment.id)).toMatchObject({ status: 'done', environment: { state: 'destroyed' } })
    expect(calls().filter((call) => call === 'destroy')).toHaveLength(1)
    manager.forget(environment.id)
    expect(manager.list()).toEqual([])
    expect(fs.existsSync(path.join(dir, 'environments', environment.id))).toBe(false)
  })

  it('runs nothing while the commands are untrusted', async () => {
    trusted = false
    const manager = start()
    await expect(manager.create({ projectPath: dir, recipeId: 'vm' })).rejects.toThrow('untrusted')
    await expect(manager.findOrphans(dir, 'vm')).rejects.toThrow('untrusted')
    trusted = true
    const { id } = await made(manager)
    const before = calls().length
    trusted = false
    await expect(manager.check(id)).rejects.toThrow('untrusted')
    await expect(manager.suspend(id)).rejects.toThrow('untrusted')
    await expect(destroy(manager, id)).rejects.toThrow('untrusted')
    expect(calls()).toHaveLength(before)
    expect(manager.list()[0]!.state).toBe('ready')
  })

  it('can still destroy after the recipe left the project, while its commands stay trusted', async () => {
    const manager = start()
    const { id } = await made(manager)
    recipeInput = null
    trusted = false
    await expect(destroy(manager, id)).rejects.toThrow('untrusted')
    trusted = true
    expect(await destroy(manager, id)).toMatchObject({ environment: { state: 'destroyed' } })
  })

  it('passes values as variables, never as shell text', async () => {
    recipeInput = { ...recipeInput!, create: `${recipeInput!.create as string}; printf '%s' "$AGENTKEEPER_ENV_NAME" > "$VMS/../name"` }
    const manager = start()
    const name = '$(touch pwned); `touch pwned` "x"'
    const { id } = await manager.create({ projectPath: dir, recipeId: 'vm', name })
    expect((await settled(manager, id)).state).toBe('ready')
    expect(fs.readFileSync(path.join(dir, 'name'), 'utf8')).toBe(name)
    expect(fs.existsSync(path.join(dir, 'pwned'))).toBe(false)
  })

  it('keeps a machine whose create output is invalid, for the user to destroy', async () => {
    recipeInput!.env!['HOST_KEY'] = 'nonsense'
    const manager = start()
    const environment = await made(manager)
    expect(environment).toMatchObject({ state: 'failed', destination: null, lastCheck: { state: 'running' } })
    expect(environment.error).toContain('ssh.hostKey')
    expect(await manager.previewDestroy(environment.id)).toMatchObject({ notInspected: 'no-connection' })
    expect(await destroy(manager, environment.id)).toMatchObject({ environment: { state: 'destroyed' } })
  })

  it('stops a create that takes too long', async () => {
    recipeInput!.env!['SLOW'] = '30'
    recipeInput!.create = { run: recipeInput!.create as string, timeoutSec: 0.5 }
    const environment = await made(start())
    expect(environment).toMatchObject({ state: 'failed', lastCheck: { state: 'running' } })
    expect(environment.error).toContain('0.5')
  })

  it('cancels a create and says what is left', async () => {
    recipeInput!.env!['SLOW'] = '30'
    const manager = start()
    const { id } = await manager.create({ projectPath: dir, recipeId: 'vm' })
    await expect(manager.check(id)).rejects.toThrow(/Another operation/)
    await vi.waitFor(() => { expect(fs.existsSync(path.join(vms, id))).toBe(true) }, { timeout: 10_000 })
    expect(manager.cancel(id)).toBe(true)
    expect(await settled(manager, id)).toMatchObject({ state: 'failed', error: 'Cancelled.', lastCheck: { state: 'running' } })
    expect(manager.cancel(id)).toBe(false)
  })

  it('refuses a host key that changes on resume', async () => {
    const manager = start()
    const { id } = await made(manager)
    await manager.suspend(id)
    recipeInput = { ...recipeInput!, env: { ...recipeInput!.env, HOST_KEY: OTHER_KEY } }
    await expect(manager.resume(id)).rejects.toThrow(/different host key/)
    expect(manager.list()[0]!.destination!.hostKey).toBe(KEY)
  })

  it('never reports destroyed when the provider disagrees or cannot be asked', async () => {
    const manager = start()
    const { id } = await made(manager)
    const good = recipeInput!
    recipeInput = { ...good, destroy: 'true' }
    expect(await destroy(manager, id)).toMatchObject({ environment: { state: 'failed', lastCheck: { state: 'running' } } })
    recipeInput = { ...good, status: 'exit 1' }
    const unverified = await destroy(manager, id)
    expect(unverified).toMatchObject({ environment: { state: 'failed' } })
    recipeInput = good
    expect(await manager.check(id)).toMatchObject({ state: 'destroyed' })
  })

  it('accepts a failing destroy command when the machine is gone', async () => {
    const manager = start()
    const { id } = await made(manager)
    fs.rmSync(path.join(vms, id))
    recipeInput = { ...recipeInput!, destroy: 'exit 3' }
    expect(await destroy(manager, id)).toMatchObject({ environment: { state: 'destroyed' } })
  })

  it('asks again when new work appears after the preview', async () => {
    const manager = start()
    const { id } = await made(manager)
    const preview = await manager.previewDestroy(id)
    const work = { path: '/home/dev/src', uncommitted: 1, unpushed: 0, stashes: 0 }
    vi.mocked(remote.inspectWork).mockResolvedValue({ repositories: [work], incomplete: false })
    const result = await manager.destroy(id, preview.confirmation)
    expect(result).toMatchObject({ status: 'changed', preview: { repositories: [work] } })
    expect(calls()).not.toContain('destroy')
    await expect(manager.destroy(id, '')).resolves.toMatchObject({ status: 'changed' })
    vi.mocked(remote.inspectWork).mockRejectedValue(new Error('down'))
    expect(await manager.previewDestroy(id)).toMatchObject({ notInspected: 'unreachable' })
  })

  it('asks an admin device for the same destroy confirmation, and other devices get nowhere', async () => {
    const manager = start()
    const { id } = await made(manager)
    setDeviceRuntimeHandlers(environmentHandlers(() => manager))
    const as = (...scopes: DeviceScope[]) => async (method: string, ...params: unknown[]) =>
      callDeviceMethod({ id: 'd', scopes, maxAccess: 'full' }, 'runtime.call', { method, params }, new AbortController().signal)
    for (const call of [as('read'), as('read', 'control')]) {
      const { confirmation } = await manager.previewDestroy(id)
      for (const method of ['environments:suspend', 'environments:resume', 'environments:destroy']) await expect(call(method, id, confirmation)).rejects.toMatchObject({ status: 403 })
    }
    const admin = as('read', 'control', 'admin')
    const preview = await admin('environments:preview-destroy', id) as EnvironmentDestroyPreview
    for (const given of [[], [''], ['0'.repeat(64)], [true]]) expect(await admin('environments:destroy', id, ...given)).toMatchObject({ status: 'changed' })
    vi.mocked(remote.inspectWork).mockResolvedValue({ repositories: [{ path: '/w', uncommitted: 1, unpushed: 0, stashes: 0 }], incomplete: false })
    expect(await admin('environments:destroy', id, preview.confirmation)).toMatchObject({ status: 'changed' })
    expect(calls()).not.toContain('destroy')
    const { confirmation } = await admin('environments:preview-destroy', id) as EnvironmentDestroyPreview
    expect(await admin('environments:destroy', id, confirmation)).toMatchObject({ status: 'done', environment: { state: 'destroyed' } })
  })

  it('recovers a create the runtime died in, using the result it left', async () => {
    recipeInput!.env!['SLOW'] = '1'
    const first = start()
    const { id } = await first.create({ projectPath: dir, recipeId: 'vm' })
    await vi.waitFor(() => { expect(fs.existsSync(path.join(vms, id))).toBe(true) }, { timeout: 10_000 })
    await first.stop()
    const record = new EnvironmentStore(path.join(dir, 'environments', 'state.json')).get(id)!
    expect(record).toMatchObject({ state: 'creating', operation: { kind: 'create' } })

    // As if the command had finished after the crash.
    fs.writeFileSync(path.join(dir, 'environments', id, 'create.json'), JSON.stringify({ ssh: SSH }))
    const second = start()
    await second.recover()
    expect(second.list()[0]).toMatchObject({ state: 'ready', operation: null, destination: { port: 2200 } })
  })

  it('stops a create command that outlived the runtime, and flags the unfinished machine', async () => {
    recipeInput!.env!['SLOW'] = '60'
    const first = start()
    const { id } = await first.create({ projectPath: dir, recipeId: 'vm' })
    await vi.waitFor(() => { expect(fs.existsSync(path.join(vms, id))).toBe(true) }, { timeout: 10_000 })
    const file = path.join(dir, 'environments', 'state.json')
    const leftover = new EnvironmentStore(file).get(id)!.operation!.process!
    expect(processStart(leftover.pid)).toBe(leftover.startedAt)
    // `first` stands in for the dead runtime: it is never told about any of this.
    const second = start()
    await second.recover()
    expect(processStart(leftover.pid)).not.toBe(leftover.startedAt)
    expect(second.list()[0]).toMatchObject({ state: 'failed', lastCheck: { state: 'running' } })
    expect(second.list()[0]!.error).toContain('create')
  })

  it('finds machines without a record and can destroy them', async () => {
    const first = start()
    const { id } = await made(first)
    fs.rmSync(path.join(dir, 'environments', 'state.json'))
    const manager = start()
    expect(await manager.findOrphans(dir, 'vm')).toMatchObject([{ id, orphan: true, state: 'failed' }])
    expect(await manager.findOrphans(dir, 'vm')).toEqual([])
    expect(await destroy(manager, id)).toMatchObject({ environment: { state: 'destroyed' } })
    expect(fs.existsSync(path.join(vms, id))).toBe(false)
  })

  describe('idle suspend', () => {
    const minutes = (count: number) => { now += count * 60_000 }

    it('is off by default', async () => {
      const manager = start()
      await made(manager)
      await manager.checkIdle(); minutes(10_000); await manager.checkIdle()
      expect(calls()).not.toContain('suspend')
      expect(remote.activity).not.toHaveBeenCalled()
    })

    const idle = (count: number) => ({ running: true, activeSessions: 0, idleForMs: count * 60_000 })
    const answer = (activity: Awaited<ReturnType<EnvironmentRemote['activity']>>) => { vi.mocked(remote.activity).mockResolvedValue(activity) }

    it('suspends once the runtime there was unused for the whole time', async () => {
      recipeInput!.idleSuspendMinutes = 30
      const manager = start()
      await made(manager)
      minutes(500)
      for (const busy of [idle(29), { ...idle(500), activeSessions: 1 }, { ...idle(0), idleForMs: null }]) {
        answer(busy)
        await manager.checkIdle()
      }
      vi.mocked(remote.activity).mockRejectedValueOnce(new Error('unreachable'))
      await manager.checkIdle()
      expect(calls()).not.toContain('suspend')
      answer(idle(30))
      await manager.checkIdle()
      expect(manager.list()[0]!.state).toBe('suspended')
    })

    it('starts over after a resume, a check, and when someone connects', async () => {
      recipeInput!.idleSuspendMinutes = 30
      const manager = start()
      const { id } = await made(manager)
      // A machine frozen with its memory still has its old idle time.
      answer(idle(500))
      for (const use of [() => manager.connectionTarget(id), () => manager.check(id), async () => { await manager.suspend(id); await manager.resume(id) }]) {
        minutes(40)
        await use()
        const before = calls().filter((call) => call === 'suspend').length
        await manager.checkIdle(); minutes(29); await manager.checkIdle()
        expect(calls().filter((call) => call === 'suspend')).toHaveLength(before)
      }
      minutes(1); await manager.checkIdle()
      expect(manager.list()[0]!.state).toBe('suspended')
    })

    it('waits the whole time when no runtime runs there', async () => {
      recipeInput!.idleSuspendMinutes = 30
      const manager = start()
      await made(manager)
      minutes(100)
      answer({ running: false, activeSessions: 0, idleForMs: null })
      await manager.checkIdle(); minutes(29); await manager.checkIdle()
      expect(calls()).not.toContain('suspend')
      minutes(1); await manager.checkIdle()
      expect(manager.list()[0]!.state).toBe('suspended')
    })

    it('does not try again at once after a failed suspend, or without a suspend command', async () => {
      recipeInput = { ...recipeInput!, idleSuspendMinutes: 30, suspend: 'exit 1' }
      const manager = start()
      await made(manager)
      answer(idle(500)); minutes(40)
      const probes = () => calls().filter((call) => call === 'status').length
      await manager.checkIdle()
      expect(manager.list()[0]).toMatchObject({ state: 'ready', error: expect.stringContaining('suspend') })
      const after = probes()
      await manager.checkIdle()
      expect(probes()).toBe(after)
      const { suspend: _suspend, resume: _resume, ...rest } = recipeInput
      recipeInput = rest
      minutes(40); await manager.checkIdle()
      expect(probes()).toBe(after)
    })
  })

  it('says after a failed suspend or destroy whether the machine is still up', async () => {
    const manager = start()
    const { id } = await made(manager)
    const good = recipeInput!
    recipeInput = { ...good, suspend: 'exit 1' }
    await expect(manager.suspend(id)).rejects.toThrow()
    expect(manager.list()[0]).toMatchObject({ state: 'ready', operation: null, lastCheck: { state: 'running' } })
    recipeInput = { ...good, destroy: 'exit 1', status: 'exit 1' }
    await destroy(manager, id)
    // Nobody could ask, so the answer from before the destroy must not count.
    expect(manager.list()[0]).toMatchObject({ state: 'failed', lastCheck: null })
  })

  it('refuses an untrusted suspend or destroy before clients would disconnect', async () => {
    const manager = start()
    const { id } = await made(manager)
    trusted = false
    changes = []
    await expect(manager.suspend(id)).rejects.toThrow('untrusted')
    await expect(destroy(manager, id)).rejects.toThrow('untrusted')
    expect(changes).toEqual([])
  })
})
