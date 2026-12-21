import { afterEach, expect, it, vi } from 'vitest'
import { KokoroService, kokoroImage } from './kokoro-service'

afterEach(() => vi.unstubAllGlobals())
function fixture(initial: 'missing' | 'stopped' | 'running' | 'foreign' = 'missing') {
  let state = initial
  const execute = vi.fn(async (args: string[]) => {
    if (args[0] === 'context') return JSON.stringify([{ Endpoints: { docker: { Host: 'unix:///docker.sock' } } }])
    if (args.includes('info')) return '27'
    if (args.includes('ps')) return state === 'missing' ? '' : 'container-id'
    if (args.includes('inspect')) return JSON.stringify([{
      Id: 'container-id', State: { Running: state === 'running' },
      Config: { Image: kokoroImage, Labels: { 'app.agentkeeper.service': state === 'foreign' ? 'other' : 'kokoro' } },
      HostConfig: { PortBindings: { '8880/tcp': [{ HostIp: '127.0.0.1', HostPort: '8880' }] } },
    }])
    if (args.includes('create')) state = 'stopped'
    if (args.includes('start')) state = 'running'
    if (args.includes('stop')) state = 'stopped'
    return ''
  })
  return { execute, service: new KokoroService(execute) }
}
it('sets up a loopback-only container and supports start and stop without pulling again', async () => {
  const { service, execute } = fixture()
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ voices: ['af_bella'] })))
  expect((await service.action('setup')).state).toBe('running')
  expect(execute).toHaveBeenCalledWith(expect.arrayContaining([
    'create', '--publish', '127.0.0.1:8880:8880', '--restart', 'no', kokoroImage,
  ]))
  expect((await service.action('stop')).state).toBe('stopped')
  expect((await service.action('start')).state).toBe('running')
  expect(execute.mock.calls.filter(([args]) => args.includes('pull'))).toHaveLength(1)
})
it('refuses to operate on foreign containers', async () => {
  const { service, execute } = fixture('foreign')
  expect((await service.action('stop')).state).toBe('unavailable')
  expect(execute.mock.calls.some(([args]) => args.includes('stop'))).toBe(false)
})
it('does not install a server from Start and reports missing Docker', async () => {
  const { service, execute } = fixture()
  expect((await service.action('start')).message).toBeTruthy()
  expect(execute.mock.calls.some(([args]) => args.includes('pull'))).toBe(false)
  const unavailable = new KokoroService(async () => { throw Error('private details') })
  expect(await unavailable.status()).toMatchObject({ state: 'unavailable', busy: false })
  expect((await unavailable.action('setup')).message).not.toContain('private details')
})
it('serializes lifecycle operations while a download is pending', async () => {
  const { execute } = fixture()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const service = new KokoroService(async (args, _timeout, progress) => {
    if (args.includes('pull')) {
      progress?.('abc123abc123: Downloading 12MB/90MB')
      await pending
    }
    return execute(args)
  })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ voices: ['af_bella'] })))
  const setup = service.action('setup')
  await vi.waitFor(() => expect(execute.mock.calls.some(([args]) => args.includes('ps'))).toBe(true))
  await vi.waitFor(async () => expect(await service.status()).toMatchObject({
    busy: true, phase: 'pulling', progress: 'abc123abc123: Downloading 12MB/90MB',
  }))
  expect((await service.action('start')).busy).toBe(true)
  release()
  await setup
  expect(execute.mock.calls.filter(([args]) => args.includes('create'))).toHaveLength(1)
})
it('rejects remote Docker contexts before checking or mutating containers', async () => {
  const execute = vi.fn(async () => JSON.stringify([{
    Endpoints: { docker: { Host: 'ssh://remote.example' } },
  }]))
  const service = new KokoroService(execute)
  expect((await service.action('setup')).state).toBe('unavailable')
  expect(execute.mock.calls).toHaveLength(2) // action and final status both discover context
})

it('refuses containers whose published port has changed', async () => {
  const { execute } = fixture('running')
  const service = new KokoroService(async (args) => {
    const output = await execute(args)
    return args.includes('inspect') && args[0] !== 'context'
      ? output.replace('127.0.0.1', '0.0.0.0') : output
  })
  expect((await service.action('stop')).state).toBe('unavailable')
  expect(execute.mock.calls.some(([args]) => args.includes('stop'))).toBe(false)
})
