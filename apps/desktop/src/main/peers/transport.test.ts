import { randomUUID } from 'node:crypto'
import { createServer, type AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { certificateFingerprint, createSelfSignedIdentity } from '../remote/certificate'
import { listen, send, VERSION, type Message, type Reply } from './transport'

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise(resolve => { server.close(resolve) })
  return port
}

it('carries Git chunks past the connection limit, which still stops strangers', async () => {
  const [source, destination] = [createSelfSignedIdentity(['localhost']), createSelfSignedIdentity(['localhost'])]
  const endpoint = `https://127.0.0.1:${await freePort()}`
  const [from, to] = [certificateFingerprint(source.cert), certificateFingerprint(destination.cert)]
  const grant: Reply['grant'] = { version: VERSION, id: randomUUID(), source: from, destination: to, projects: [{ id: from, name: 'p' }], operations: ['health', 'discover', 'unlink', 'assignment'] }
  const chunk = Buffer.alloc(512 * 1024, 1).toString('base64')
  let refuse = false
  let handled = 0
  const close = await listen(endpoint, destination, async request => {
    handled++
    if (refuse) throw new Error('refused')
    return { grant, git: { id: request.git!.id, data: request.git!.kind === 'upload' ? request.git!.data : '' } }
  })
  const message = (data = ''): Message => ({
    version: VERSION, id: grant.id, method: 'git', credential: from,
    git: { kind: 'upload', id: randomUUID(), projectId: from, revision: 'a'.repeat(40), offset: 0, size: 1, sha256: from, data },
  })
  try {
    expect((await send(endpoint, to, source, message(chunk))).git?.data).toBe(chunk)
    for (let i = 0; i < 70; i++) await send(endpoint, to, source, message())
    expect(handled).toBe(71)
    refuse = true
    for (let i = 0; i < 65; i++) await send(endpoint, to, source, message()).catch(() => {})
    expect(handled).toBe(71 + 60)
  } finally { await close() }
}, 20_000)
