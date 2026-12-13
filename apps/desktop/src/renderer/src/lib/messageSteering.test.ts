import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('desktop mid-turn steering', () => {
  it('uses one composer action with a shortcut for the alternate delivery', () => {
    const composer = source('components/MessageInput.vue')

    expect(composer).toContain('deliveryLabel(defaultMidTurnDelivery.value)')
    expect(composer).toContain("defaultMidTurnDelivery.value === 'queue' ? 'steer' : 'queue'")
    expect(composer).toContain('@click="deliverDefault"')
    expect(composer).not.toContain('@click="steer"')
    expect(composer).toContain('deliverOpposite()')
  })

  it('routes the steer action through the live session store', () => {
    const session = source('views/LiveSessionView.vue')

    expect(session).toContain('@steer="onSteer"')
    expect(session).toContain('await store.steer(props.liveId, text, attachments)')
  })

  it('lets any queued message become steering input', () => {
    const queue = source('components/QueuedMessages.vue')

    expect(queue).toContain("t('sessions.queue.steerTitle')")
    expect(queue).toMatch(/<Zap[^>]*\/>\s*\{\{ t\('sessions\.queue\.steer'\) \}\}/)
    expect(queue).toContain('store.steerQueued(message.id)')
  })
})
