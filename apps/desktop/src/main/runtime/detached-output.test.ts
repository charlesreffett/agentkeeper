import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { expect, it } from 'vitest'
import { outliveOutputPipes } from './detached-output'

it('moves output to a private log file once the reader is gone', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-output-')), 'agentkeeperd.log')
  const piped: string[] = []
  const stream = new Writable({ write(chunk, _encoding, done) { piped.push(String(chunk)); done() } }) as unknown as NodeJS.WriteStream
  outliveOutputPipes(file, [stream])
  stream.write('before\n')
  stream.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
  stream.write('after\n')
  expect(piped).toEqual(['before\n'])
  expect(fs.readFileSync(file, 'utf8')).toBe('after\n')
  if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600)
  fs.rmSync(path.dirname(file), { recursive: true })
})
