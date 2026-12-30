import { stripSessionNote } from '../shared/session-language'
import { accessCeiling } from './access-ceiling'
import { getHarness } from './harness/index'
import { getDefaultModel } from './models'

const filler = new Set('a an and the to of for in on with that so we i can could you please let lets s want need would like this it is be how do make add create build plan implement update fix improve change'.split(' ')) // i18n-ignore: English stop words for branch naming

function slug(text: string): string {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? []
  return words.filter(word => !filler.has(word)).slice(0, 4).join('-').slice(0, 48).replace(/-$/, '')
}

export async function sessionNames(prompt: string, harnessId?: string) {
  const task = stripSessionNote(prompt)
  const keywords = slug(task)
  const fallback = keywords.includes('-') ? keywords : `${keywords || 'new'}-session` // i18n-ignore: Git branch slug
  const local = { title: fallback.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()), branchRequest: `agentkeeper/${fallback}` }
  // One-shot harnesses run with full access.
  if (accessCeiling() || !task.trim()) return local

  const controller = new AbortController()
  const generate = async () => {
    const model = await getDefaultModel(harnessId)
    controller.signal.throwIfAborted()
    const instruction = `Name the following task. Return only JSON with "title" (a concise session title of at most 8 words) and "slug" (2-4 descriptive English words in lowercase kebab-case, omit generic verbs like plan, implement or update).\n\n${task}` // i18n-ignore: model prompt
    const text = await getHarness(harnessId).runPrompt(instruction, { model, cwd: process.cwd(), abortController: controller })
    const result = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''))
    const title = typeof result.title === 'string' && result.title.length <= 120 ? result.title.trim() : ''
    const name = typeof result.slug === 'string' ? slug(result.slug) : ''
    const branch = [name, slug(title)].find(value => value.includes('-')) ?? fallback
    return { title: title || local.title, branchRequest: `agentkeeper/${branch}` }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<typeof local>(resolve => {
      timer = setTimeout(() => {
        resolve(local)
        controller.abort()
      }, 5000)
    })
    return await Promise.race([generate(), timeout])
  } catch {
    return local
  } finally {
    clearTimeout(timer)
  }
}
