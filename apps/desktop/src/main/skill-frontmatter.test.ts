import { describe, expect, it } from 'vitest'
import { parseSkillFrontmatter } from './skill-frontmatter'

describe('parseSkillFrontmatter', () => {
  it('reads quoted argument hints and user-invocable opt-outs', () => {
    const parsed = parseSkillFrontmatter('---\nname: impeccable\ndescription: Design\nargument-hint: "[audit|polish] [target]"\nuser-invocable: false\n---\nBody\n')
    expect(parsed).toMatchObject({ name: 'impeccable', description: 'Design', argumentHint: '[audit|polish] [target]', userInvocable: false, body: 'Body' })
  })

  it('defaults to user-invocable without frontmatter', () => {
    expect(parseSkillFrontmatter('# Plain')).toMatchObject({ name: '', userInvocable: true, body: '# Plain' })
  })
})
