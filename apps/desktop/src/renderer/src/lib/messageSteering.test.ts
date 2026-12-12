import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('desktop mid-turn steering', () => {
  it('offers distinct steer and queue actions while a session is running', () => {
    const composer = source('components/MessageInput.vue')

    expect(composer).toContain('Steer — redirect the current turn now')
    expect(composer).toContain('@click="steer"')
    expect(composer).toContain('Queue — send after the current turn')
    expect(composer).toContain('@click="send"')
  })

  it('routes the steer action through the live session store', () => {
    const session = source('views/LiveSessionView.vue')

    expect(session).toContain('@steer="onSteer"')
    expect(session).toContain('await store.steer(props.liveId, text, attachments)')
  })
})
