import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { stillHere } from './stillHere'

async function at(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:rest(.*)*', component: { template: '<div />' } }],
  })
  await router.push(path)
  return router
}

describe('stillHere', () => {
  it('stays true on the page the work started from', async () => {
    const router = await at('/sessions/a')
    const here = stillHere(router)
    await router.push('/sessions/a?panel=diff')
    expect(here()).toBe(true)
  })

  it('turns false once another session or view is open', async () => {
    const router = await at('/sessions/a')
    const here = stillHere(router)
    await router.push('/sessions/b')
    expect(here()).toBe(false)
    await router.push('/settings')
    expect(here()).toBe(false)
  })
})
