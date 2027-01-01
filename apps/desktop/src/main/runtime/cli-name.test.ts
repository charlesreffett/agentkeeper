import { expect, it } from 'vitest'
import { cliName } from './cli-name'

it('uses the short name only when it was typed', () => {
  expect(cliName({ AGENTKEEPERD_NAME: 'ak' })).toBe('ak')
  expect(cliName({})).toBe('agentkeeperd')
  // A link with any other name still gets hints that work.
  expect(cliName({ AGENTKEEPERD_NAME: 'my-runtime; rm' })).toBe('agentkeeperd')
})
