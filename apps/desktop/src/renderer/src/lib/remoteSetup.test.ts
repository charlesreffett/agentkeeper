import { expect, it } from 'vitest'
import { claudeSetupCommand, codexSetupCommand, formatFingerprint, pairingLink } from './remoteSetup'

const input = { url: 'http://127.0.0.1:57373/mcp', token: 'akr_abc' }

it('builds setup commands for both CLIs', () => {
  expect(claudeSetupCommand(input)).toBe('claude mcp add --transport http agentkeeper http://127.0.0.1:57373/mcp --header "Authorization: Bearer akr_abc"')
  expect(codexSetupCommand(input)).toBe('export AGENTKEEPER_TOKEN=akr_abc\ncodex mcp add agentkeeper --url http://127.0.0.1:57373/mcp --bearer-token-env-var AGENTKEEPER_TOKEN')
  expect(claudeSetupCommand({ ...input, certificatePath: "/a b/it's.pem" })).toContain(`NODE_EXTRA_CA_CERTS='/a b/it'\\''s.pem'`)
})

it('round-trips the pairing link', () => {
  const link = new URL(pairingLink({ url: 'https://192.168.1.2:57372', token: 'a+b c', fingerprint: 'ab12' }))
  expect(link.protocol + link.host).toBe('agentkeeper:pair')
  expect(Object.fromEntries(link.searchParams)).toEqual({ url: 'https://192.168.1.2:57372', token: 'a+b c', fp: 'ab12' })
  expect(pairingLink({ ...input, fingerprint: null })).not.toContain('fp=')
  expect(pairingLink({ url: 'http://x', token: 'a b', fingerprint: null })).toContain('a%20b')
})

it('formats fingerprints in pairs', () => {
  expect(formatFingerprint('ab12cd')).toBe('AB:12:CD')
})
