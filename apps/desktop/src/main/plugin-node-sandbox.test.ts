import { afterEach, describe, expect, it } from 'vitest'
import { NodePluginSandbox, osConfinement } from './plugin-node-sandbox'

type Message = Record<string, unknown> & { id: string; type: string }

const running: NodePluginSandbox[] = []
afterEach(() => { for (const sandbox of running.splice(0)) sandbox.kill() })

async function run(activate: string): Promise<{ sandbox: NodePluginSandbox; messages: Message[]; next(type: string, timeoutMs?: number): Promise<Message> }> {
  const sandbox = new NodePluginSandbox('probe', `var AgentKeeperPluginModule = { default: { async activate(ctx) { ${activate} } } }`, 'startup')
  running.push(sandbox)
  const messages: Message[] = []
  const waiters = new Set<() => void>()
  sandbox.onMessage((message) => { messages.push(message as Message); for (const wake of waiters) wake() })
  const next = (type: string, timeoutMs = 10_000) => new Promise<Message>((resolve, reject) => {
    const timer = setTimeout(() => { waiters.delete(check); reject(new Error(`no ${type}; saw ${JSON.stringify(messages)}`)) }, timeoutMs)
    const check = () => {
      const index = messages.findIndex((message) => message.type === type)
      if (index === -1) return
      clearTimeout(timer)
      waiters.delete(check)
      resolve(messages.splice(index, 1)[0]!)
    }
    waiters.add(check)
    check()
  })
  await sandbox.start()
  sandbox.startPlugin()
  await next('ready')
  return { sandbox, messages, next }
}

/** Runs an expression inside the sandbox and returns what the plugin logged. */
async function evaluate(expression: string): Promise<unknown> {
  const { sandbox, next } = await run(`
    let value
    try { value = await (${expression}) } catch (error) { value = 'threw: ' + (error && error.message) }
    ctx.logger.info('value', value)
  `)
  sandbox.postMessage({ type: 'activate', id: 'activate', config: {} })
  const message = await next('logger.info')
  return (message.args as unknown[])[0]
}

describe('Node plugin sandbox', () => {
  it('speaks the same protocol as the Chromium worker', async () => {
    const { sandbox, next } = await run(`
      const stored = await ctx.storage.get('greeting')
      ctx.commands.register({ id: 'probe.echo', label: 'Echo', handler: (args) => ({ args, stored, placement: ctx.placement, locale: ctx.locale }) })
    `)
    sandbox.postMessage({ type: 'locale.changed', locale: { language: 'fr', format: 'fr-CA' } })
    sandbox.postMessage({ type: 'activate', id: 'a1', config: {} })
    const get = await next('storage.get')
    sandbox.postMessage({ type: 'response', id: get.id, result: 'hello' })
    await next('commands.register')
    expect((await next('activated')).id).toBe('a1')
    sandbox.postMessage({ type: 'commands.invoke', id: 'c1', commandId: 'probe.echo', args: { n: 1 } })
    expect((await next('commands.invoke.result')).result).toEqual({
      args: { n: 1 }, stored: 'hello', placement: 'runtime', locale: { language: 'fr', format: 'fr-CA' },
    })
  })

  it('carries request bodies as ArrayBuffers and answers with a real Response', async () => {
    const { sandbox, next } = await run(`
      const response = await ctx.fetch('https://api.example.com/x', { method: 'POST', body: 'payload', headers: { 'x-a': 'b' } })
      ctx.logger.info('done', { status: response.status, json: await response.json() })
    `)
    sandbox.postMessage({ type: 'activate', id: 'a1', config: {} })
    const request = await next('network.fetch') as Message & { init: { body: ArrayBuffer; headers: [string, string][] } }
    expect(request.init.body).toBeInstanceOf(ArrayBuffer)
    expect(new TextDecoder().decode(request.init.body)).toBe('payload')
    expect(request.init.headers).toContainEqual(['x-a', 'b'])
    const body = new TextEncoder().encode('{"ok":true}').buffer as ArrayBuffer
    sandbox.postMessage({ type: 'response', id: request.id, result: { status: 201, statusText: 'Created', headers: [], body } })
    expect((await next('logger.info')).args).toEqual([{ status: 201, json: { ok: true } }])
  })

  it('exposes no Node globals', async () => {
    expect(await evaluate(`Object.getOwnPropertyNames(globalThis).filter((name) => ['process', 'require', 'module', 'exports', 'global', 'fetch', 'WebSocket', 'EventSource', 'WebAssembly', 'fs', 'net', 'child_process', 'navigator', 'setImmediate', '__agentkeeperRunPluginSource'].includes(name) && globalThis[name] !== undefined)`)).toEqual([])
  })

  it.each([
    ['eval', `eval('1 + 1')`],
    ['the Function constructor', `(() => {}).constructor('return 1')()`],
    ['the async Function constructor', `(async () => {}).constructor('return 1')()`],
    ['dynamic import', `import('node:fs')`],
    ['dynamic import of a data URL', `import('data:text/javascript,export default 1')`],
  ])('blocks %s', async (_name, expression) => {
    expect(await evaluate(expression)).toMatch(/^threw: /)
  })

  it('finds no path to Node through stack frames or web platform objects', async () => {
    const found = await evaluate(`(() => {
      const seen = new Set()
      const hits = []
      const forbidden = (value) => typeof value?.nextTick === 'function' || typeof value?.getBuiltinModule === 'function' || typeof value?.dlopen === 'function' || typeof value?.binding === 'function' || (typeof value === 'function' && value.name === 'require')
      const visit = (value, path, depth) => {
        if ((typeof value !== 'object' && typeof value !== 'function') || value === null || seen.has(value) || depth > 6) return
        seen.add(value)
        if (forbidden(value)) { hits.push(path); return }
        for (const key of Reflect.ownKeys(value)) {
          let child
          try { child = value[key] } catch { continue }
          visit(child, path + '.' + String(key), depth + 1)
        }
        visit(Object.getPrototypeOf(value), path + '.__proto__', depth + 1)
      }
      visit(globalThis, 'globalThis', 0)
      for (const [name, value] of Object.entries({ request: new Request('https://a.example'), response: new Response('x'), signal: AbortSignal.timeout(1000), blob: new Blob(['x']), stream: new Response('x').body, timer: setTimeout(() => {}, 1) })) visit(value, name, 0)
      const original = Error.prepareStackTrace
      Error.prepareStackTrace = (_error, frames) => frames.flatMap((frame) => [frame.getThis(), frame.getFunction()])
      const frames = new Error().stack
      Error.prepareStackTrace = original
      visit(frames, 'frames', 0)
      return hits
    })()`)
    expect(found).toEqual([])
  })

  it('reports an uncaught error as a runtime failure', async () => {
    const { sandbox, next } = await run(`setTimeout(() => { throw new Error('late failure') }, 1)`)
    sandbox.postMessage({ type: 'activate', id: 'a1', config: {} })
    expect((await next('runtime.error')).error).toContain('late failure')
  })

  it('returns numeric timer ids that can be cleared', async () => {
    expect(await evaluate(`new Promise((resolve) => {
      let fired = 0
      const cancelled = setTimeout(() => { fired += 100 }, 5)
      clearTimeout(cancelled)
      const interval = setInterval(() => { if (++fired === 2) { clearInterval(interval); setTimeout(() => resolve([typeof interval, fired]), 20) } }, 1)
    })`)).toEqual(['number', 2])
  })

  it('kills a plugin that never yields', async () => {
    const { sandbox } = await run(`for (;;) {}`)
    sandbox.postMessage({ type: 'activate', id: 'a1', config: {} })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(sandbox.kill()).toBe(true)
  })

  it('uses seatbelt on macOS', () => {
    if (process.platform === 'darwin') expect(osConfinement().kind).toBe('seatbelt')
    else expect(['user-namespace', 'none']).toContain(osConfinement().kind)
  })
})
