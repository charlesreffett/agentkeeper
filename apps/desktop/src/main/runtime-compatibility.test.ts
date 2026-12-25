import { expect, it, vi } from 'vitest'
import { RPC_ERRORS, RpcError, type RuntimeClient, type ServerHello } from '@agentkeeper/runtime'
import { RUNTIME_METHOD_CONTRACT } from '../shared/runtime-contract'
import { callSupported, outdatedRuntime } from './runtime-compatibility'
import { callRuntime, RuntimeMethodMissingError, setRuntimeTransport } from './runtime-link'

const hello = (methods?: string[]): ServerHello => ({ protocol: 2, pid: 1, version: '0.9.0', seq: 0, ...(methods ? { methods } : {}) })
const explain = (version: string) => `older: ${version}`

it('accepts a runtime that serves everything, and newer ones that serve more', () => {
  expect(outdatedRuntime({ server: hello([...RUNTIME_METHOD_CONTRACT]) }, '1.0.0')).toBeUndefined()
  expect(outdatedRuntime({ server: hello([...RUNTIME_METHOD_CONTRACT, 'future:method']) }, '1.0.0')).toBeUndefined()
  expect(outdatedRuntime({ server: null }, '1.0.0')).toBeUndefined()
})

it('names what an older runtime lacks', () => {
  const methods = RUNTIME_METHOD_CONTRACT.filter((method) => method !== 'projects:check-folder')
  expect(outdatedRuntime({ server: hello(methods) }, '1.0.0')).toEqual({ appVersion: '1.0.0', missing: ['projects:check-folder'] })
})

it('treats a runtime that reports nothing as older', () => {
  expect(outdatedRuntime({ server: hello() }, '1.0.0')).toEqual({ appVersion: '1.0.0', missing: null })
})

it('explains a missing method without asking the runtime', async () => {
  const call = vi.fn()
  const client = { server: hello([]), supports: () => false, call } as unknown as RuntimeClient
  await expect(callSupported(client, 'projects:check-folder', [], explain)).rejects.toThrow('older: 0.9.0')
  expect(call).not.toHaveBeenCalled()
})

it('replaces "Method not found" from a runtime that lists nothing, and keeps other errors', async () => {
  const client = (error: Error) => ({ server: hello(), supports: () => true, call: () => Promise.reject(error) }) as unknown as RuntimeClient
  await expect(callSupported(client(new RpcError(RPC_ERRORS.methodNotFound, 'Method not found: x')), 'x', [], explain)).rejects.toThrow('older: 0.9.0')
  await expect(callSupported(client(new RpcError(RPC_ERRORS.application, 'boom')), 'x', [], explain)).rejects.toThrow('boom')
})

it('keeps the error class that plugin placement falls back on', async () => {
  const client = { server: hello([]), supports: () => false, call: vi.fn() } as unknown as RuntimeClient
  setRuntimeTransport('local', { call: (method, params) => callSupported(client, method, params, explain) })
  await expect(callRuntime('local', 'internal:plugins.list')).rejects.toBeInstanceOf(RuntimeMethodMissingError)
  setRuntimeTransport('local', null)
})
