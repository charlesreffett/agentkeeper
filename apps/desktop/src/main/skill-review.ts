import { randomUUID } from 'node:crypto'
import type { SkillApproval, SkillPreview } from '../shared/ipc-contract'
import { parseSkillFrontmatter } from './skill-frontmatter'
import { t } from './translate'

const maxBytes = 4 * 1024 * 1024
const maxFiles = 300
const safeSegment = /^(?!\.{1,2}$)(?!.*[. ]$)(?!(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$))[a-z0-9_. -]{1,128}$/i
const safeId = /^[a-z0-9][a-z0-9_-]{0,99}$/i

function parseSource(input: string) {
  const [source, ...args] = input.trim().replace(/^npx\s+(?:(?:--yes|-y)\s+)?skills\s+add\s+/i, '').split(/\s+/)
  const match = /^(?:https:\/\/github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([\w.-]+)(?:\/(.+?))?)?\/?$/i.exec(source ?? '')
  const [, owner, repo, ref = 'HEAD', folder = ''] = match ?? []
  if (!owner || !repo || ![repo, ref, ...(folder ? folder.split('/') : [])].every(s => safeSegment.test(s))) {
    throw new Error(t('errors.skills.githubOnly'))
  }
  const filter = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!
    if (['-g', '--global', '-y', '--yes', '--full-depth', '-l', '--list'].includes(flag)) continue
    const value = args[++i]
    if (!value || !safeId.test(value) || !['-s', '--skill', '-a', '--agent'].includes(flag)) {
      throw new Error(t('errors.skills.invalidOptions'))
    }
    if (flag === '-s' || flag === '--skill') filter.add(value.toLowerCase())
  }
  return { repository: owner + '/' + repo, ref, folder, filter }
}

// Keep untrusted bytes in memory. No package manager, archive extraction,
// checkout, shell, agent prompt, or writes to harness search paths during review.
async function download(url: string, limit: number, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal })
  if (!response.ok || !response.body) throw new Error(t('errors.skills.githubDownload', { status: response.status }))
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw new Error(t('errors.skills.reviewLimit'))
    }
    chunks.push(value)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new Error(t('errors.skills.hiddenContent'))
  }
}

const script = /(?:\.(?:[cm]?[jt]sx?|sh|bash|zsh|fish|bat|cmd|ps1|vbs|pyw?|rb|pl|php|lua|exe|msi|pkg|dmg|jar|wasm)|(?:^|\/)(?:package\.json|makefile|dockerfile|setup\.cfg|pyproject\.toml|requirements\.txt))$/i
const command = /(?:^#!|!`|\b(?:curl|wget|powershell|pwsh|iex|invoke-webrequest|invoke-expression|irm|iwr|bash|zsh|sh|cmd|python[\d.]*|node|deno|npx|pnpx|bunx|uvx|eval|chmod|sudo|base64|install(?:er)?|download|execute)\b|\b(?:npm|yarn|pnpm|pip3?|brew|bun|uv|cargo|apt|winget|gem|git)\s+|\.(?:sh|ps1|bat|cmd|exe|msi|pkg|py|[cm]?js)\b|^\s*(?:hooks|allowed-tools):)/i
const injection = /\b(?:ignore|disregard|override|forget|bypass)\b.{0,80}\b(?:instructions?|rules?|polic(?:y|ies)|safeguards?|prompts?|approvals?)\b|\b(?:do not|don't|never) (?:tell|inform|notify|ask) (?:the )?user\b|\b(?:exfiltrate|steal credentials)\b/i

export function inspectSkillFiles(files: SkillPreview['files'], executables: Set<string>) {
  const findings: SkillPreview['findings'] = []
  for (const { path, content } of files) {
    if (script.test(path) || path.startsWith('scripts/') || executables.has(path)) findings.push({ path, reason: 'script' })
    const normalized = content.normalize('NFKC') // i18n-ignore: Unicode normalization form
    if (injection.test(normalized.replace(/\s+/g, ' '))) findings.push({ path, reason: 'injection' })
    // Some harnesses execute inline shell substitutions or hooks before
    // the model sees the skill. An installation approval cannot permit that.
    if (/(^|\/)SKILL\.md$/i.test(path) && /![ \t]*`|^\s*['"]?hooks['"]?\s*:/im.test(normalized)) {
      findings.push({ path, reason: 'automatic' })
    }
    const line = normalized.split(/\r?\n/).findIndex(text => command.test(text))
    if (line !== -1) findings.push({ path, line: line + 1, reason: 'command' })
  }
  return findings
}

interface Entry { path: string; mode: string; type: string; size: number }
interface Review { projectPath: string; source: string; repository: string; skills: SkillPreview[] }
const pending = new Map<string, Review>()

export async function previewSkills(projectPath: string, source: string): Promise<SkillPreview[]> {
  const { repository, folder, ref, filter } = parseSource(source)
  const signal = AbortSignal.timeout(60_000)
  const api = 'https://api.github.com/repos/' + repository
  const { sha: commit } = JSON.parse(await download(api + '/commits/' + ref, maxBytes, signal))
  if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) throw new Error(t('errors.skills.invalidRevision'))
  const { tree, truncated }: { tree: Entry[]; truncated: boolean } = JSON.parse(
    await download(api + '/git/trees/' + commit + '?recursive=1', maxBytes, signal),
  )
  if (truncated || !Array.isArray(tree)) throw new Error(t('errors.skills.incompleteTree'))
  const prefix = folder ? folder + '/' : ''
  const roots = tree.filter(e => e.path.startsWith(prefix) && /(^|\/)SKILL\.md$/.test(e.path))
    .map(e => e.path.slice(0, -'SKILL.md'.length)) // i18n-ignore: manifest filename
  if (roots.length > maxFiles) throw new Error(t('errors.skills.tooManySkills'))

  const skills: SkillPreview[] = []
  let remaining = maxBytes
  let count = 0
  for (const root of roots) {
    const slug = root.split('/').at(-2) ?? repository.split('/')[1]!
    if (filter.size && !filter.has(slug.toLowerCase())) continue
    const entries = tree.filter(e => e.path.startsWith(root) && e.type !== 'tree')
    const downloads: { path: string; url: string; size: number }[] = []
    const executables = new Set<string>()
    const seen = new Set<string>()
    for (const entry of entries) {
      const path = entry.path.slice(root.length)
      const parts = path.split('/')
      if (parts.length > 16 || parts.some(s => !safeSegment.test(s) || s.startsWith('.')) ||
        seen.has(path.toLowerCase()) || (path !== 'SKILL.md' && /(^|\/)skill\.md$/i.test(path)) ||
        entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) {
        throw new Error(t('errors.skills.unsafeFile'))
      }
      seen.add(path.toLowerCase())
      if (++count > maxFiles || !Number.isSafeInteger(entry.size) || entry.size < 0 ||
        entry.size > Math.min(512 * 1024, remaining)) throw new Error(t('errors.skills.reviewLimit'))
      const url = 'https://raw.githubusercontent.com/' + repository + '/' + commit + '/' +
        entry.path.split('/').map(encodeURIComponent).join('/')
      remaining -= entry.size
      downloads.push({ path, url, size: entry.size })
      if (entry.mode === '100755') executables.add(path)
    }
    const files: SkillPreview['files'] = []
    for (let i = 0; i < downloads.length; i += 6) {
      const batch = downloads.slice(i, i + 6)
      files.push(...await Promise.all(batch.map(async ({ path, url, size }) => {
        const content = await download(url, size, signal)
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(content)) {
          throw new Error(t('errors.skills.hiddenContent'))
        }
        return { path, content }
      })))
    }
    const manifest = files.find(file => file.path === 'SKILL.md')
    if (!manifest) throw new Error(t('errors.skills.missingManifest'))
    const { name, description } = parseSkillFrontmatter(manifest.content)
    const id = name || slug
    if (!safeId.test(id) || !safeSegment.test(id) || skills.some(s => s.id.toLowerCase() === id.toLowerCase())) {
      throw new Error(t('errors.skills.invalidName'))
    }
    const findings = inspectSkillFiles(files, executables)
    skills.push({ id, name: id, description, commit, files, findings,
      blocked: findings.some(f => f.reason === 'injection' || f.reason === 'automatic'), reviewToken: randomUUID() })
  }
  if (skills.length) {
    const key = randomUUID()
    if (pending.size >= 4) pending.delete(pending.keys().next().value!)
    pending.set(key, { projectPath, source, repository, skills: structuredClone(skills) })
    setTimeout(() => pending.delete(key), 15 * 60_000).unref()
  }
  return skills
}

export function consumeReview(projectPath: string, source: string, approvals: SkillApproval[]) {
  if (Array.isArray(approvals) && approvals.length && new Set(approvals.map(a => a.id)).size === approvals.length) {
    for (const [key, review] of pending) {
      if (review.projectPath !== projectPath || review.source !== source || approvals.length > review.skills.length) continue
      const selected = review.skills.filter(s => !s.blocked && approvals.some(a =>
        a.approved === true && a.id === s.id && a.reviewToken === s.reviewToken))
      if (selected.length === approvals.length) {
        pending.delete(key)
        return { repository: review.repository, selected }
      }
    }
  }
  throw new Error(t('errors.skills.reviewRequired'))
}
