/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * First code in a plugin child process. It runs with Node's own `require` and
 * `process`, takes both away, and only then loads the plugin. Self-contained:
 * it is serialized, like the worker runtime it hosts.
 */
function sandboxBootstrap(require: (id: string) => any, process: any): void {
  'use strict'
  const send = process.send.bind(process) as (message: unknown, callback: () => void) => void
  const exit = process.exit.bind(process) as (code: number) => never
  const on = process.on.bind(process) as (event: string, listener: (...args: any[]) => void) => void
  const { Script } = require('node:vm')
  const root = globalThis as any

  const denied = function denied(): never { throw new Error('Not available in the plugin sandbox') }
  const disable = (target: any, names: string[]): void => {
    for (const name of names) {
      if (!(name in target)) continue
      Object.defineProperty(target, name, { value: denied, writable: false, configurable: false, enumerable: false })
    }
  }

  // Node 24's permission model does not cover sockets. Every client in the
  // process, fetch included, ends in one of these native handles.
  function closeNetwork(): void {
    const net = require('node:net')
    const dgram = require('node:dgram')
    const dns = require('node:dns')
    const socketMethods = ['connect', 'connect6', 'bind', 'bind6', 'listen', 'open', 'fchmod']
    const tcp = net.connect({ port: 1, host: 'plugin.invalid', lookup: () => {} })
    const pipe = net.connect({ path: '/plugin.invalid' })
    const udp = dgram.createSocket('udp4')
    const udpState = Object.getOwnPropertySymbols(udp).map((symbol) => udp[symbol]).find((value) => value?.handle)
    const resolver = new dns.Resolver()
    const handles = [tcp._handle, pipe._handle, udpState?.handle, resolver._handle]
    if (handles.some((handle) => !handle)) throw new Error('network handles not found')
    const [tcpProto, pipeProto, udpProto, dnsProto] = handles.map((handle) => Object.getPrototypeOf(handle))
    if (typeof tcpProto.connect !== 'function' || typeof udpProto.send !== 'function' || typeof dnsProto.queryA !== 'function') throw new Error('unexpected network handles')
    disable(tcpProto, socketMethods)
    disable(pipeProto, socketMethods)
    disable(udpProto, [...socketMethods, 'send', 'send6', 'addMembership', 'addSourceSpecificMembership'])
    disable(dnsProto, Object.getOwnPropertyNames(dnsProto).filter((name) => /^(query|getHostByAddr)/.test(name)))
    disable(dns, ['lookup', 'lookupService'])
    disable(dns.promises, ['lookup', 'lookupService'])
    for (const socket of [tcp, pipe]) {
      socket.on('error', () => {})
      socket.destroy()
    }
    udp.close()
    let open = true
    try { tcpProto.connect.call({}) } catch { open = false }
    if (open) throw new Error('network still reachable')
  }

  const processPowers = [
    'getBuiltinModule', 'binding', '_linkedBinding', 'dlopen', 'execve', 'kill', '_kill', '_debugProcess', '_debugEnd',
    'abort', 'chdir', 'umask', 'setuid', 'setgid', 'seteuid', 'setegid', 'setgroups', 'initgroups', 'loadEnvFile',
    'openStdin', 'send', 'disconnect', 'setUncaughtExceptionCaptureCallback',
    'mainModule', 'report', 'stdin', 'stdout', 'stderr',
  ]

  // Everything else on globalThis goes: this list is the platform a browser
  // worker offers, minus what its content policy blocked (fetch, sockets, wasm).
  const allowedGlobals = new Set([
    'Object', 'Function', 'Array', 'Number', 'parseFloat', 'parseInt', 'Infinity', 'NaN', 'undefined', 'Boolean', 'String', 'Symbol',
    'Date', 'Promise', 'RegExp', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError',
    'URIError', 'SuppressedError', 'globalThis', 'JSON', 'Math', 'Intl', 'ArrayBuffer', 'Atomics', 'Uint8Array', 'Int8Array', 'Uint16Array',
    'Int16Array', 'Uint32Array', 'Int32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'Uint8ClampedArray', 'BigUint64Array',
    'BigInt64Array', 'DataView', 'Map', 'BigInt', 'Set', 'Iterator', 'WeakMap', 'WeakSet', 'Proxy', 'Reflect', 'FinalizationRegistry',
    'WeakRef', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'eval', 'isFinite', 'isNaN',
    'Temporal', 'DisposableStack', 'AsyncDisposableStack',
    'URL', 'URLSearchParams', 'URLPattern', 'DOMException', 'AbortController', 'AbortSignal', 'Event', 'EventTarget', 'CustomEvent',
    'TextEncoder', 'TextDecoder', 'TransformStream', 'TransformStreamDefaultController', 'WritableStream', 'WritableStreamDefaultController',
    'WritableStreamDefaultWriter', 'ReadableStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest',
    'ReadableByteStreamController', 'ReadableStreamDefaultController', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy',
    'TextEncoderStream', 'TextDecoderStream', 'CompressionStream', 'DecompressionStream', 'queueMicrotask', 'structuredClone', 'atob', 'btoa',
    'Blob', 'File', 'FormData', 'Headers', 'Request', 'Response', 'MessageEvent', 'crypto', 'Crypto', 'CryptoKey', 'SubtleCrypto', 'performance',
    // Node's own Request and Response look Buffer up on globalThis.
    'Buffer',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'console', 'self', 'postMessage', 'onmessage', '__agentkeeperRunPluginSource',
  ])

  function installTimers(): void {
    const nodeSetTimeout = root.setTimeout
    const nodeSetInterval = root.setInterval
    const nodeClear = root.clearTimeout
    const timers = new Map<number, unknown>()
    let nextTimer = 1
    // Node returns timer objects, whose links lead to other timers.
    const start = (create: any, repeat: boolean) => (handler: unknown, delay?: number, ...args: unknown[]) => {
      if (typeof handler !== 'function') throw new TypeError('Timer handler must be a function')
      const id = nextTimer++
      timers.set(id, create(() => {
        if (!repeat) timers.delete(id)
        handler(...args)
      }, delay))
      return id
    }
    const clear = (id: number): void => {
      nodeClear(timers.get(id))
      timers.delete(id)
    }
    root.setTimeout = start(nodeSetTimeout, false)
    root.setInterval = start(nodeSetInterval, true)
    root.clearTimeout = clear
    root.clearInterval = clear
  }

  try {
    // Loaded on first use, which needs a `process` that is about to go.
    for (const name of ['Request', 'Response', 'Headers', 'FormData', 'File', 'crypto', 'Blob', 'CompressionStream', 'URLPattern', 'MessageEvent']) void root[name]
    closeNetwork()
    installTimers()
    const quiet = () => {}
    const post = (message: unknown): void => { send({ m: message }, quiet) }
    const runSource = (source: string): void => { new Script(String(source), { filename: 'plugin.js' }).runInThisContext() }
    let runtimeLoaded = false
    on('message', (envelope: { m: any }) => {
      if (!runtimeLoaded) {
        runtimeLoaded = true
        runSource(envelope.m.source)
        return
      }
      root.onmessage?.({ data: envelope.m })
    })
    on('disconnect', () => exit(0))
    on('uncaughtException', (error: unknown) => {
      let text = 'Plugin worker failed'
      try { text = String(error instanceof Error ? error.stack ?? error.message : error).slice(0, 4_096) || text } catch { /* hostile toString */ }
      post({ id: root.crypto.randomUUID(), type: 'runtime.error', phase: 'worker', error: text })
    })
    // A browser worker does not fail on these either.
    on('unhandledRejection', quiet)

    for (const name of processPowers) {
      if (!(name in process)) continue
      Object.defineProperty(process, name, { value: undefined, writable: false, configurable: false })
    }
    Object.defineProperty(process, 'env', { value: Object.freeze({}), writable: false, configurable: false })
    root.console = Object.freeze(Object.fromEntries(['debug', 'log', 'info', 'warn', 'error', 'trace', 'dir', 'table', 'group', 'groupCollapsed', 'groupEnd', 'time', 'timeEnd', 'timeLog', 'assert', 'count', 'countReset', 'clear'].map((name) => [name, quiet])))
    root.self = root
    root.onmessage = null
    root.postMessage = post
    root.__agentkeeperRunPluginSource = runSource
    for (const name of Object.getOwnPropertyNames(root)) {
      if (allowedGlobals.has(name)) continue
      if (!Reflect.deleteProperty(root, name)) root[name] = undefined
    }
    const left = ['process', 'require', 'module', 'global', 'fetch', 'WebSocket', 'EventSource', 'WebAssembly'].filter((name) => root[name] !== undefined)
    if (left.length) throw new Error(`globals left behind: ${left.join(', ')}`)
    send({ ready: true }, quiet)
  } catch (error) {
    // Fail closed: without the lockdown there is no plugin.
    send({ failed: String((error as Error)?.message ?? error) }, () => exit(70))
  }
}

export const PLUGIN_NODE_SANDBOX_SOURCE = `(${sandboxBootstrap.toString()})`

/** Small enough for Windows' command line; the rest arrives over IPC. */
export const PLUGIN_NODE_SANDBOX_STUB = "'use strict';process.once('message',(m)=>{new(require('node:vm').Script)(m.boot,{filename:'plugin-sandbox.js'}).runInThisContext()(require,process)})"
