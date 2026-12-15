import { getCapabilities } from './capabilities'
import { getAgent, getSession } from './session-registry'
import { historyBudget } from './models'
import { permissionModeFor } from './permission-modes'
import { redactText } from './remote/redact'
import { readSession } from './sessions'
import { captureImages, digest, readContext, storedImages, writeContext } from './context-store'
import { activityDigest, composeHistory, historyShares, readAgentEvents, recentHistory, visibleText } from '../shared/transcript-history'
import { contextText, suggestSummary, type ContextChoice, type ContextNotes, type ContextPreview } from '../shared/session-context'
import { t } from './translate'

export function fallbackPermission(target: string) {
  if (target === 'codex' || target === 'claude-code') return 'Full access (no approval prompts)'
  return 'Harness defaults'
}

export async function sessionPreview(id: string, harness?: string, model?: string, held = false, pendingImages: string[] = []): Promise<ContextPreview> {
  const agent = getAgent(id)
  const session = agent && getSession(agent.sessionLocalId)
  if (!agent || !session) throw new Error(t('errors.sessionContext.sessionNoLongerExists'))
  const target = harness ?? agent.harnessId ?? session.harnessId ?? 'claude-code'
  const agencyMode = session.agencyId ? ((await getCapabilities(target)).agencies ? 'team' : 'solo') : undefined
  const permission = await permissionModeFor(target, agencyMode ? undefined : session.permissionMode)
    ?? fallbackPermission(target)
  const budget = await historyBudget(target, model ?? session.model)
  const cwd = session.worktreePath ?? session.projectPath
  let missing = 0
  const events = await readAgentEvents({ ...agent, harnessId: agent.harnessId ?? session.harnessId },
    cwd, readSession, () => missing++)
  const lines: string[] = []
  for (const event of events) {
    const text = visibleText(event)
    if (text) lines.push(event.role + ': ' + text)
    if (event.role !== 'user' || event.isMeta || event.isSidechain || event.parentToolUseId || event.kind === 'progress') continue
    for (const block of event.content) {
      if (block.type !== 'image') continue
      const source = block.source as { data?: string; media_type?: string } | null
      if (!source?.data || !source.media_type) { missing++; continue }
      captureImages(id, event.harnessId ?? session.harnessId ?? 'unknown', [{ name: 'Image · ' + event.timestamp, mimeType: source.media_type, content: source.data }])
    }
  }
  const checkpoint = readContext(id, 'checkpoint')
  const tasks = agencyMode ? [] : session.planState?.map(task => task.status + ' · ' + task.content) ?? []
  const suggested = suggestSummary([...new Set([...(checkpoint?.lines ?? []), ...lines, ...tasks])])
  const saved = readContext(id, 'notes')
  const notes = saved ?? { summary: suggested, pins: [], captions: {}, images: [], search: false }
  const objective = (agencyMode ? agent.initialPrompt : session.initialPrompt).slice(0, 3000)
  const shares = historyShares(budget)
  const activity = activityDigest(events, shares.activity, { root: cwd, redact: redactText })
  const { recent, omitted } = recentHistory(events,
    Math.min(shares.recent, Math.max(0, budget - objective.length - 8000 - shares.activity)))
  const images = storedImages(id)
  const revision = digest(JSON.stringify([agent, agencyMode, objective, session.model, target, model, permission, held, pendingImages, notes, recent, omitted, activity,
    images.map(i => i.digest), missing, checkpoint?.updated, budget]))
  return {
    revision, agencyMode, role: agent.roleName ?? undefined, notes, suggested, objective, recent, omitted, activity,
    sources: lines, images, missing, updated: checkpoint?.updated ?? null, permission,
    imageInput: target === 'claude-code' || target === 'codex', held, pendingImages, budget,
  }
}

export function prepareChoice(preview: ContextPreview, choice: ContextChoice, switching: boolean) {
  if (preview.revision !== choice.revision) throw new Error(t('errors.sessionContext.sessionChangedRefreshThePreviewAnd'))
  const images = [...new Set(choice.images)]
  const captions: Record<string, string> = {}
  let size = 0
  for (const key of images) {
    const image = preview.images.find(i => i.digest === key)
    if (!image) throw new Error(t('errors.sessionContext.imageUnavailable'))
    if (choice.captions[key]) captions[key] = choice.captions[key]!.trim().slice(0, 500)
    if (!preview.imageInput && !captions[key] && switching) throw new Error(t('errors.sessionContext.describeOrDeselectImagesForThis'))
    size += image.size
  }
  if (switching && !preview.imageInput && preview.pendingImages.some(key => !captions[key])) {
    throw new Error(t('errors.sessionContext.selectAndDescribeEachInterruptedImage'))
  }
  if (images.length > 8 || size > 16_000_000) throw new Error(t('errors.sessionContext.selectUpTo8ImagesTotaling'))
  const notes: ContextNotes = {
    summary: choice.summary.trim(), images, captions, pins: [...new Set(choice.pins)],
    search: !preview.agencyMode && choice.search === true,
  }
  const prefix = composeHistory(preview.objective, preview.recent,
    { notes: contextText(notes), activity: preview.activity, omitted: preview.omitted, search: notes.search })
  if (contextText(notes).length > 6500 || prefix.length > preview.budget) throw new Error(t('errors.sessionContext.shortenYourNotesOrRemoveSome'))
  const descriptions = preview.imageInput ? undefined : preview.pendingImages.filter(key => captions[key])
  return { notes, pending: { prefix, images: preview.imageInput ? images : [], descriptions } }
}

export async function saveSessionNotes(id: string, choice: ContextChoice, held: boolean, pendingImages: string[]) {
  const preview = await sessionPreview(id, undefined, undefined, held, pendingImages)
  const { notes, pending } = prepareChoice(preview, choice, false)
  writeContext(id, 'notes', notes)
  if (readContext(id, 'pending')) writeContext(id, 'pending', pending)
}
