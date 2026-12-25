import { expect, it } from 'vitest'
import { authText, isDevicePublicKey, isNonce, pairProof, pairText, provesSecret, secretKey, verifySignature } from './device-protocol'
import vectors from './device-protocol.vectors.json'

// The iOS app checks the same file, so neither side can drift alone.
it('matches the vectors shared with the iOS app', () => {
  const { fingerprint, serverNonce, clientNonce, codeId, deviceId, secret, publicKey } = vectors
  const binding = { fingerprint, serverNonce, clientNonce }
  expect(isDevicePublicKey(publicKey) && isNonce(serverNonce) && isNonce(clientNonce)).toBe(true)
  expect(pairText(binding, codeId, publicKey)).toBe(vectors.pairText)
  expect(authText(binding, deviceId)).toBe(vectors.authText)
  expect(pairProof(secretKey(secret), vectors.pairText).toString('base64url')).toBe(vectors.proof)
  expect(provesSecret(secretKey(secret), vectors.pairText, vectors.proof)).toBe(true)
  expect(verifySignature(publicKey, vectors.pairText, vectors.swiftSignature)).toBe(true)
  expect(verifySignature(publicKey, vectors.authText, vectors.nodeSignature)).toBe(true)
  expect(verifySignature(publicKey, vectors.authText, vectors.swiftSignature)).toBe(false)
})
