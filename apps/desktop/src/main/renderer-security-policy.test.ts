import { describe, expect, it } from 'vitest'
import { RENDERER_SECURITY_WEB_PREFERENCES } from './renderer-security-policy'

describe('renderer process security policy', () => {
  it('keeps Node out of a Chromium-sandboxed, context-isolated renderer', () => {
    expect(RENDERER_SECURITY_WEB_PREFERENCES).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    })
  })
})
import { allowAudio } from './renderer-security-policy'
it('limits media to app audio', () => {
  const app = 'file:///app/index.html'
  expect(allowAudio(app, app + '#/session', 'media', ['audio'])).toBe(true)
  for (const types of [undefined, [], ['video'], ['audio', 'video']])
    expect(allowAudio(app, app, 'media', types)).toBe(false)
  for (const url of ['file:///other', 'https://bad.test', 'about:srcdoc'])
    expect(allowAudio(app, url, 'media', ['audio'])).toBe(false)
  expect(allowAudio(app, app, 'notifications', ['audio'])).toBe(false)
})
