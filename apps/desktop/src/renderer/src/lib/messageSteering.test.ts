import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('desktop mid-turn steering', () => {
  it('offers distinct steer and queue actions while a session is running', () => {
    const composer = source('components/MessageInput.vue')

    expect(composer).toContain("defaultMidTurnDelivery === 'steer'")
    expect(composer).toContain('@click="steer"')
    expect(composer).toContain("defaultMidTurnDelivery === 'queue'")
    expect(composer).toContain('@click="send"')
    expect(composer).toContain('deliverOpposite()')
  })

  it('routes the steer action through the live session store', () => {
    const session = source('views/LiveSessionView.vue')

    expect(session).toContain('@steer="onSteer"')
    expect(session).toContain('await store.steer(props.liveId, text, attachments)')
  })

  it('lets any queued message become steering input', () => {
    const queue = source('components/QueuedMessages.vue')

    expect(queue).toContain('Steer with this message')
    expect(queue).toContain('store.steerQueued(message.id)')
  })
})
