import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { RUNTIME_METHOD_CONTRACT } from '../../shared/runtime-contract'

// Packaged, because a server runtime does not serve the development-only methods.
vi.mock('./environment', () => ({
  runtimePaths: () => ({ userData: os.tmpdir(), temp: os.tmpdir() }),
  runtimeInfo: () => ({ version: 'test', packaged: true }),
}))

const CONTRACT_FILE = path.resolve(__dirname, '../../shared/runtime-contract.ts')

it('advertises exactly the methods the runtime serves', async () => {
  const services = await import('./daemon-services')
  const served = [...services.createRuntimeHandlers().keys(), ...services.internalMethods(services.exposedModules())].sort()
  if (process.env['UPDATE_RUNTIME_CONTRACT'] === '1') {
    const source = fs.readFileSync(CONTRACT_FILE, 'utf8')
    const start = source.indexOf('= [\n') + 4
    fs.writeFileSync(CONTRACT_FILE, `${source.slice(0, start)}${served.map((method) => `  '${method}',\n`).join('')}]\n`)
    return
  }
  expect([...RUNTIME_METHOD_CONTRACT], 'The runtime method list changed. Update shared/runtime-contract.ts (see its comment) so clients can tell older runtimes apart.').toEqual(served)
})
