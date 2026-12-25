import { describe, expect, it } from 'vitest'
import { DEFAULT_BROWSER_SETTINGS, loopbackPort, normalizeBrowserSettings } from '../shared/browser'
import {
  blockBrowserHost,
  classifyLink,
  isAllowedBrowserNavigation,
  isAllowedBrowserRequest,
  isTrustedRendererNavigation,
  normalizeExternalUrl,
  resolveAddress,
  routeLink,
} from './navigation-policy'

describe('external navigation policy', () => {
  it('accepts ordinary web links and canonicalizes them', () => {
    expect(normalizeExternalUrl('https://Example.com/docs?q=1')).toBe('https://example.com/docs?q=1')
    expect(normalizeExternalUrl('http://example.com/')).toBe('http://example.com/')
  })

  it('rejects non-web schemes, credentials, local services, and oversized input', () => {
    expect(normalizeExternalUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeExternalUrl('https://user:secret@example.com/')).toBeNull()
    expect(normalizeExternalUrl('http://localhost:3000/action')).toBeNull()
    expect(normalizeExternalUrl('http://router/action')).toBeNull()
    expect(normalizeExternalUrl('http://printer.local/action')).toBeNull()
    expect(normalizeExternalUrl('http://127.0.0.1/action')).toBeNull()
    expect(normalizeExternalUrl('http://[::1]/action')).toBeNull()
    expect(normalizeExternalUrl(`https://example.com/${'a'.repeat(2_100)}`)).toBeNull()
  })

  it('does not confuse lookalike hostnames with the trusted renderer', () => {
    const entry = 'http://localhost:5173/index.html'
    expect(isTrustedRendererNavigation('http://localhost:5173/index.html#/settings', entry)).toBe(true)
    expect(isTrustedRendererNavigation('http://localhost.evil:5173/index.html', entry)).toBe(false)
    expect(isTrustedRendererNavigation('http://localhost:5173/other.html', entry)).toBe(false)
  })

  it('allows only the packaged renderer entry file', () => {
    const entry = 'file:///Applications/AgentKeeper/resources/app/out/renderer/index.html'
    expect(isTrustedRendererNavigation(`${entry}#/plugin/example/home`, entry)).toBe(true)
    expect(isTrustedRendererNavigation('file:///etc/passwd', entry)).toBe(false)
  })
})

describe('browser tab navigation policy', () => {
  it('allows web pages, including local dev servers', () => {
    for (const url of ['https://example.com/a?b#c', 'http://localhost:3000/', 'http://192.168.1.4:8080/', 'about:blank']) {
      expect(isAllowedBrowserNavigation(url), url).toBe(true)
    }
  })

  it('blocks every other scheme and URLs with credentials', () => {
    for (const url of [
      'file:///etc/passwd', 'devtools://devtools/bundled/inspector.html', 'chrome://gpu', 'javascript:alert(1)',
      'data:text/html,hi', 'blob:https://example.com/x', 'vscode://file/x', 'mailto:a@example.com',
      'https://user:pw@example.com/', 'about:srcdoc', 'not a url',
    ]) expect(isAllowedBrowserNavigation(url), url).toBe(false)
  })

  it('lets frames use inline documents but not files', () => {
    expect(isAllowedBrowserNavigation('about:srcdoc', { frame: true })).toBe(true)
    expect(isAllowedBrowserNavigation('data:text/html,hi', { frame: true })).toBe(true)
    expect(isAllowedBrowserNavigation('file:///etc/passwd', { frame: true })).toBe(false)
  })

  it('filters requests by scheme', () => {
    for (const url of ['https://example.com/x.js', 'ws://localhost:3000/hmr', 'data:image/png;base64,AA==', 'blob:https://example.com/x']) {
      expect(isAllowedBrowserRequest(url), url).toBe(true)
    }
    for (const url of ['file:///etc/passwd', 'devtools://x/y', 'chrome://gpu', 'ftp://example.com']) {
      expect(isAllowedBrowserRequest(url), url).toBe(false)
    }
  })

  it('blocks the app renderer under every loopback name', () => {
    blockBrowserHost('http://localhost:5199/index.html')
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'app.localhost', '0.0.0.0', '[::]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]']) {
      expect(isAllowedBrowserNavigation(`http://${host}:5199/`), host).toBe(false)
      expect(isAllowedBrowserRequest(`ws://${host}:5199/`), host).toBe(false)
    }
    expect(isAllowedBrowserNavigation('http://localhost:5198/')).toBe(true)
    expect(isAllowedBrowserNavigation('http://example.com:5199/')).toBe(true)
  })

  it('sees the IPv4 address inside a mapped IPv6 one', () => {
    expect(normalizeExternalUrl('http://[::ffff:192.168.1.1]/')).toBeNull()
    expect(normalizeExternalUrl('http://[::ffff:8.8.8.8]/')).not.toBeNull()
    expect(classifyLink('http://[::ffff:127.0.0.1]:3000/')).toBe('local')
  })

  it('resolves address bar input', () => {
    expect(resolveAddress('example.com/docs')).toBe('https://example.com/docs')
    expect(resolveAddress('localhost:3000')).toBe('http://localhost:3000/')
    expect(resolveAddress('  127.0.0.1:8080/x ')).toBe('http://127.0.0.1:8080/x')
    expect(resolveAddress('http://example.com')).toBe('http://example.com/')
    for (const bad of ['', 'two words', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x']) {
      expect(resolveAddress(bad), bad).toBeNull()
    }
  })
})

describe('link routing', () => {
  const rules = DEFAULT_BROWSER_SETTINGS.links

  it('classifies links', () => {
    expect(classifyLink('http://localhost:3000/')).toBe('local')
    expect(classifyLink('http://192.168.0.9/')).toBe('local')
    expect(classifyLink('http://127.0.0.1:5173/x', ['http://localhost:5173'])).toBe('devAction')
    expect(classifyLink('http://localhost:5174/', ['http://localhost:5173'])).toBe('local')
    expect(classifyLink('https://github.com/a/b')).toBe('docs')
    expect(classifyLink('https://docs.python.org/3/')).toBe('docs')
    expect(classifyLink('https://example.com/docs/intro')).toBe('docs')
    expect(classifyLink('https://notgithub.com/')).toBe('other')
    expect(classifyLink('https://example.com/')).toBe('other')
  })

  it('follows the rules, and the modifier forces the other target', () => {
    expect(routeLink('http://localhost:3000/', { rules })).toBe('in-app')
    expect(routeLink('http://localhost:3000/', { rules, invert: true })).toBe('external')
    expect(routeLink('https://example.com/', { rules })).toBe('external')
    expect(routeLink('https://example.com/', { rules, invert: true })).toBe('in-app')
    expect(routeLink('https://example.com/', { rules: { ...rules, other: 'ask' } })).toBe('ask')
  })

  it('asks before an unattended request opens anything, whatever the rules', () => {
    expect(routeLink('http://localhost:3000/', { rules, trusted: false })).toBe('ask')
    expect(routeLink('https://example.com/', { rules: { ...rules, other: 'in-app' }, trusted: false })).toBe('ask')
    expect(routeLink('https://example.com/', { rules, trusted: false })).toBe('external')
  })

  it('falls back to the system browser when there is no session to hold a tab', () => {
    expect(routeLink('http://localhost:3000/', { rules, inAppAvailable: false })).toBe('external')
  })

  it('repairs malformed settings', () => {
    expect(normalizeBrowserSettings(undefined)).toEqual(DEFAULT_BROWSER_SETTINGS)
    expect(normalizeBrowserSettings({ links: { docs: 'in-app', other: 'nope' }, agentTools: false })).toEqual({
      links: { ...rules, docs: 'in-app' }, agentTools: false,
    })
  })
})

describe('remote runtimes', () => {
  it('finds the port of an address on this machine, in any spelling', () => {
    expect(loopbackPort('http://localhost:5173/a')).toBe(5173)
    expect(loopbackPort('https://app.localhost/')).toBe(443)
    for (const host of ['127.1', '0', '0.0.0.0', '2130706433', '[::1]', '[::]', '[::ffff:127.0.0.1]', '[::ffff:0.0.0.0]', 'LOCALHOST', 'localhost.']) {
      expect(loopbackPort(`http://${host}:3000/`), host).toBe(3000)
    }
    for (const url of ['http://localhost.example.com:3000/', 'http://10.0.0.1:3000/', 'http://[::ffff:10.0.0.1]:3000/', 'ftp://localhost:3000/', 'nonsense']) {
      expect(loopbackPort(url), url).toBeNull()
    }
  })

  it("does not apply this computer's blocked ports to another machine's localhost", () => {
    blockBrowserHost('http://localhost:45173/')
    expect(isAllowedBrowserNavigation('http://localhost:45173/')).toBe(false)
    expect(isAllowedBrowserNavigation('http://localhost:45173/', { remote: true })).toBe(true)
    expect(isAllowedBrowserRequest('ws://localhost:45173/', { remote: true })).toBe(true)
    expect(isAllowedBrowserNavigation('file:///etc/passwd', { remote: true })).toBe(false)
    expect(resolveAddress('localhost:45173')).toBeNull()
    expect(resolveAddress('localhost:45173', { remote: true })).toBe('http://localhost:45173/')
  })
})
