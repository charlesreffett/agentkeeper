import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFocusKeeper } from './agentFocus'

function setup() {
  const doc = { activeElement: null as unknown }
  const element = () => {
    const self = { focus: vi.fn(() => { doc.activeElement = self }), blur: vi.fn(() => { doc.activeElement = null }) }
    return self as unknown as HTMLElement & typeof self
  }
  vi.stubGlobal('document', doc)
  return { doc, element, keep: createFocusKeeper() }
}
afterEach(() => vi.unstubAllGlobals())

describe('createFocusKeeper', () => {
  it('returns focus to where the user was typing', () => {
    const { doc, element, keep } = setup()
    const [composer, page] = [element(), element()]
    composer.focus()
    keep(page, true)
    page.focus()
    keep(page, false)
    expect(doc.activeElement).toBe(composer)
  })

  it('leaves a user who is already in the page there', () => {
    const { doc, element, keep } = setup()
    const page = element()
    page.focus()
    keep(page, true)
    keep(page, false)
    expect(doc.activeElement).toBe(page)
  })

  it('does not undo a focus change the user made meanwhile', () => {
    const { doc, element, keep } = setup()
    const [composer, search, page] = [element(), element(), element()]
    composer.focus()
    keep(page, true)
    search.focus()
    keep(page, false)
    expect(doc.activeElement).toBe(search)
  })

  it('handles two agents clicking at once', () => {
    const { doc, element, keep } = setup()
    const [composer, first, second] = [element(), element(), element()]
    composer.focus()
    keep(first, true)
    first.focus()
    keep(second, true)
    second.focus()
    keep(first, false)
    keep(second, false)
    expect(doc.activeElement).toBe(composer)
  })
})
