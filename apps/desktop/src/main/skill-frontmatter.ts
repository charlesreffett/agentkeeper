export interface SkillFrontmatter {
  name: string
  description: string
  argumentHint?: string
  /** False only when the file opts out with `user-invocable: false`. */
  userInvocable: boolean
  body: string
}

function scalar(frontmatter: string, key: string): string | undefined {
  const match = frontmatter.match(new RegExp(`^${key}:[ \\t]*(.+)$`, 'm'))
  if (!match) return undefined
  const raw = match[1]!.trim()
  const quoted = raw.match(/^(['"])([\s\S]*)\1$/)
  return quoted ? quoted[2] : raw
}

export function parseSkillFrontmatter(source: string): SkillFrontmatter {
  const trimmed = source.replace(/^﻿/, '')
  if (trimmed.startsWith('---')) {
    const end = trimmed.indexOf('\n---', 3)
    if (end !== -1) {
      const fm = trimmed.slice(3, end)
      const argumentHint = scalar(fm, 'argument-hint')
      return {
        name: scalar(fm, 'name') ?? '',
        description: scalar(fm, 'description') ?? '',
        ...(argumentHint ? { argumentHint } : {}),
        userInvocable: scalar(fm, 'user-invocable')?.toLowerCase() !== 'false',
        body: trimmed.slice(end + 4).replace(/^\r?\n/, '').trimEnd(),
      }
    }
  }
  return { name: '', description: '', userInvocable: true, body: trimmed.trimEnd() }
}
