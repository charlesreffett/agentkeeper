import DOMPurify from 'dompurify'
import { marked } from 'marked'
import type { PluginRendererApi, PluginWorkItemSession } from '@agentkeeper/sdk'
import { setLocale, t, type MessageKey } from '../src/l10n.js'

type WorkItem = { id: string; externalRef: string; title: string; body: string; status: string; statusLabel?: string; assignee?: string; reporter?: string; priority?: string; issueType?: string; storyPoints?: number; parentRef?: string; customFields?: Record<string, string> }
type JiraProject = { key: string; name: string }
type JiraSettingsData = { projects: JiraProject[]; projectError: string; agentProjects: Array<{ path: string; name: string }>; selectedKeys: string[]; projectMappings: Array<{ jiraProjectKey: string; projectPath: string }>; email: string; instanceUrl: string; apiTokenSource: 'keychain' | 'none' }
type WorkItemSession = PluginWorkItemSession
type IssueTransition = { name: string; toStatus: string; toStatusLabel: string }
declare global { interface Window { agentkeeperPlugin: PluginRendererApi } }

const api = window.agentkeeperPlugin
const root = document.querySelector<HTMLDivElement>('#app')!
let selectedProjects = new Set<string>()
let searchQuery = ''
let scopeFilter: 'all' | 'assigned' | 'has-session' | 'high-priority' = 'all'
let groupBy: 'flat' | 'status' | 'priority' | 'type' | 'assignee' = 'flat'

const style = document.createElement('style')
style.textContent = `
  :root{color-scheme:light dark}*{box-sizing:border-box}body{overflow:hidden}.layout{height:100%;display:flex;background:inherit;color:inherit}
  .sidebar{width:220px;flex:none;border-right:1px solid var(--border,rgba(127,127,127,.25));padding:16px 10px;overflow:auto}.sidebar-title,.eyebrow,.column{font-size:10px;font-weight:700;letter-spacing:.11em;text-transform:uppercase;opacity:.55}
  .project{width:100%;display:flex;align-items:center;gap:9px;border:0;border-radius:7px;padding:7px 8px;background:transparent;color:inherit;text-align:left;cursor:pointer}.project:hover{background:rgba(127,127,127,.1)}.project.active{background:color-mix(in oklab,var(--brand,#3b82f6) 13%,transparent);color:var(--brand,#3b82f6)}
  .check{width:14px;height:14px;border:1px solid var(--border,rgba(127,127,127,.5));border-radius:3px;display:grid;place-items:center;font-size:10px}.active .check{background:var(--brand,#3b82f6);border-color:var(--brand,#3b82f6);color:var(--brand-foreground,white)}.project-key{font:12px var(--font-mono,ui-monospace,monospace)}.count{margin-left:auto;font-size:11px;opacity:.55}
  .main{flex:1;min-width:0;display:flex;flex-direction:column}.toolbar{display:flex;align-items:end;justify-content:space-between;gap:14px;padding:18px 22px 13px;border-bottom:1px solid var(--border,rgba(127,127,127,.22))}.toolbar-actions,.detail-actions,.form-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}h1{font-size:20px;margin:3px 0 0}.search,.select,.field{border:1px solid var(--border,rgba(127,127,127,.35));border-radius:7px;padding:7px 10px;background:var(--background,Canvas);color:var(--foreground,CanvasText);outline:none}.search{width:200px}.search:focus,.field:focus{border-color:var(--brand,#3b82f6)}
  .table{flex:1;min-height:0;overflow:auto}.header,.row{display:grid;grid-template-columns:96px minmax(240px,1fr) 120px 100px 70px 140px;align-items:center;column-gap:12px;padding:0 18px}.header{height:34px;position:sticky;top:0;z-index:1;background:var(--background,Canvas);border-bottom:1px solid var(--border,rgba(127,127,127,.22))}.row{min-height:54px;border-bottom:1px solid var(--border,rgba(127,127,127,.16));cursor:pointer}.row:hover{background:rgba(127,127,127,.07)}.group-heading{padding:12px 18px 7px;background:rgba(127,127,127,.08);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em}.session-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--success,#22c55e);margin-left:6px}
  .key{font:12px var(--font-mono,ui-monospace,monospace);opacity:.65}.issue-title{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.subtitle{font-size:11px;opacity:.55;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.badge{display:inline-flex;width:max-content;padding:2px 7px;border-radius:999px;font-size:11px;background:color-mix(in oklab,var(--brand,#3b82f6) 14%,transparent);color:var(--brand,#3b82f6)}.priority{font-size:11px;text-transform:capitalize}.muted{opacity:.55}.empty,.loading{padding:40px;text-align:center;opacity:.6}.error{margin:24px;padding:14px;border:1px solid var(--destructive,#ef4444);border-radius:8px;color:var(--destructive,#ef4444)}
  .detail{height:100%;overflow:auto;padding:24px;max-width:1000px;margin:auto}.detail-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.detail h1{font-size:22px}.meta{display:flex;gap:10px;align-items:center;margin:12px 0}.panel{border:1px solid var(--border,rgba(127,127,127,.25));border-radius:9px;padding:14px;margin-top:18px}.transition-list{display:flex;gap:7px;flex-wrap:wrap;margin-top:8px}button{font:inherit}
  .settings{height:100%;overflow:auto;padding:28px;max-width:900px}.settings-copy{line-height:1.5;margin:7px 0 22px;opacity:.65}.settings-bar{display:flex;align-items:center;gap:10px;margin-bottom:12px}.settings-bar .search{flex:1;width:auto}.save{border:0;border-radius:7px;padding:8px 14px;background:var(--brand,#3b82f6);color:var(--brand-foreground,white);cursor:pointer}.save:disabled{opacity:.55;cursor:default}.secondary{border:1px solid var(--border,rgba(127,127,127,.35));border-radius:7px;padding:7px 10px;background:transparent;color:inherit;cursor:pointer}.project-list{border:1px solid var(--border,rgba(127,127,127,.25));border-radius:9px;overflow:hidden}.project-option{display:flex;align-items:center;gap:12px;padding:11px 13px;border-bottom:1px solid var(--border,rgba(127,127,127,.16));cursor:pointer}.project-option:last-child{border-bottom:0}.project-option:hover{background:rgba(127,127,127,.07)}.project-name{font-size:13px;font-weight:600}.project-description{font-size:11px;opacity:.55;margin-top:2px}.selection-summary{font-size:12px;opacity:.65;margin-right:auto}.notice{font-size:12px;color:var(--success,#16a34a)}.overlay{position:fixed;inset:0;z-index:10;display:grid;place-items:center;background:rgba(0,0,0,.45);padding:20px}.modal{width:min(500px,100%);max-height:90vh;overflow:auto;border:1px solid var(--border,rgba(127,127,127,.3));border-radius:11px;background:var(--background,Canvas);padding:20px}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.field{width:100%;margin-top:5px}.markdown-body{line-height:1.6;overflow-wrap:anywhere}.markdown-body h1,.markdown-body h2,.markdown-body h3{line-height:1.25;margin:20px 0 10px}.markdown-body p,.markdown-body ul,.markdown-body ol,.markdown-body pre{margin:0 0 14px}.markdown-body code{font:12px var(--font-mono,ui-monospace,monospace);padding:.18em .38em;border-radius:5px;background:rgba(127,127,127,.16)}.markdown-body pre{padding:14px;border-radius:8px;background:rgba(127,127,127,.1);overflow:auto}.markdown-body pre code{padding:0;background:transparent}.markdown-body a{color:var(--brand,#58a6ff)}
  @media(max-width:850px){.sidebar{width:175px}.header,.row{grid-template-columns:86px minmax(200px,1fr) 105px 90px}.points,.assignee{display:none}}
`
document.head.append(style)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node }
function projectOf(item: WorkItem): string { return item.externalRef.match(/^[A-Z][A-Z0-9_]*/)?.[0] ?? '' }
function showError(error?: unknown): void { root.replaceChildren(el('div', 'error', error instanceof Error ? error.message : t('error.providerUnavailable'))) }
function translated(prefix: string, value: string): string { const key = `${prefix}.${value}` as MessageKey; const text = t(key); return text === key ? value : text }
function markdownBody(markdown: string): HTMLDivElement { const body = el('div', 'markdown-body'); body.innerHTML = DOMPurify.sanitize(marked.parse(markdown, { async: false, gfm: true }) as string, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form'], FORBID_ATTR: ['style'] }); for (const link of body.querySelectorAll<HTMLAnchorElement>('a[href]')) { try { const url = new URL(link.href); if (!['https:', 'http:'].includes(url.protocol)) throw new Error(); link.addEventListener('click', event => { event.preventDefault(); api.openExternal(url.href) }) } catch { link.removeAttribute('href') } }; return body }

function projectButton(project: JiraProject, count: number, redraw: () => void): HTMLButtonElement {
  const active = selectedProjects.has(project.key)
  const button = el('button', `project${active ? ' active' : ''}`)
  button.append(el('span', 'check', active ? '✓' : ''), el('span', 'project-key', project.key), el('span', 'count', String(count)))
  button.title = project.name
  button.addEventListener('click', () => { const next = new Set(selectedProjects); next.has(project.key) ? next.delete(project.key) : next.add(project.key); selectedProjects = next; redraw() })
  return button
}

async function renderBoard(): Promise<void> {
  root.replaceChildren(el('div', 'loading', t('board.loading')))
  try {
    const [items, available, sessions] = await Promise.all([api.invoke<WorkItem[]>('jira.workItems.list'), api.invoke<JiraProject[]>('jira.projects.list').catch(() => []), api.getWorkItemSessions().catch(() => [])])
    const itemKeys = new Set(items.map(projectOf).filter(Boolean))
    const projects = available.filter((project) => itemKeys.size === 0 || itemKeys.has(project.key))
    for (const key of itemKeys) if (!projects.some((project) => project.key === key)) projects.push({ key, name: key })
    projects.sort((a, b) => a.key.localeCompare(b.key))
    const loadedCounts = Object.fromEntries(projects.map((project) => [project.key, items.filter((item) => projectOf(item) === project.key).length]))
    const counts = await api.invoke<Record<string, number>>('jira.boards.count', { keys: projects.map((project) => project.key) }).catch(() => loadedCounts)
    draw(items, projects, { ...loadedCounts, ...counts }, sessions)
  } catch (error) { showError(error) }
}

function draw(items: WorkItem[], projects: JiraProject[], counts: Record<string, number>, sessions: WorkItemSession[]): void {
  const filtered = items.filter((item) => {
    if (selectedProjects.size && !selectedProjects.has(projectOf(item))) return false
    if (scopeFilter === 'assigned' && !item.assignee) return false
    if (scopeFilter === 'has-session' && !sessions.some(session => session.itemId === item.id)) return false
    if (scopeFilter === 'high-priority' && !['highest', 'high'].includes(item.priority?.toLowerCase() ?? '')) return false
    const query = searchQuery.trim().toLowerCase()
    return !query || item.title.toLowerCase().includes(query) || item.externalRef.toLowerCase().includes(query)
  })
  const redraw = () => draw(items, projects, counts, sessions)
  const layout = el('div', 'layout')
  const sidebar = el('aside', 'sidebar'); sidebar.append(el('div', 'sidebar-title', t('board.projects')))
  const all = el('button', `project${selectedProjects.size === 0 ? ' active' : ''}`); all.append(el('span', 'check', selectedProjects.size === 0 ? '✓' : ''), el('span', 'project-key', t('board.allProjects')), el('span', 'count', String(items.length))); all.addEventListener('click', () => { selectedProjects = new Set(); redraw() }); sidebar.append(all)
  for (const project of projects) sidebar.append(projectButton(project, counts[project.key] ?? 0, redraw))

  const main = el('main', 'main'), toolbar = el('div', 'toolbar'), heading = el('div'), toolbarActions = el('div', 'toolbar-actions')
  heading.append(el('div', 'eyebrow', t('board.summary', { shown: filtered.length, count: items.length, points: filtered.reduce((sum, item) => sum + (item.storyPoints ?? 0), 0) })), el('h1', '', t('board.title')))
  const search = el('input', 'search'); search.type = 'search'; search.placeholder = t('board.search'); search.value = searchQuery
  search.addEventListener('input', () => { searchQuery = search.value; redraw(); const next = document.querySelector<HTMLInputElement>('.search'); next?.focus(); next?.setSelectionRange(searchQuery.length, searchQuery.length) })
  const scope = el('select', 'select'); for (const value of ['all', 'assigned', 'has-session', 'high-priority'] as const) { const option = el('option', '', t(`board.scope.${value}`)); option.value = value; option.selected = value === scopeFilter; scope.append(option) }; scope.addEventListener('change', () => { scopeFilter = scope.value as typeof scopeFilter; redraw() })
  const grouping = el('select', 'select'); for (const value of ['flat', 'status', 'priority', 'type', 'assignee'] as const) { const option = el('option', '', t(`board.group.${value}`)); option.value = value; option.selected = value === groupBy; grouping.append(option) }; grouping.addEventListener('change', () => { groupBy = grouping.value as typeof groupBy; redraw() })
  const create = el('button', 'save', t('board.createTicket')); create.addEventListener('click', () => showCreateTicket(projects, () => { void renderBoard() }))
  toolbarActions.append(scope, grouping, search, create); toolbar.append(heading, toolbarActions); main.append(toolbar)

  const table = el('div', 'table'), header = el('div', 'header')
  for (const [column, cls] of [['key', ''], ['title', ''], ['status', ''], ['priority', ''], ['points', 'points'], ['assignee', 'assignee']] as const) header.append(el('div', `column ${cls}`, t(`board.column.${column}`)))
  table.append(header)
  if (!filtered.length) table.append(el('div', 'empty', t('board.empty')))
  const grouped = new Map<string, WorkItem[]>()
  for (const item of filtered) { const key = groupBy === 'flat' ? '' : groupBy === 'status' ? (item.statusLabel ?? item.status) : groupBy === 'priority' ? (item.priority ?? t('board.noPriority')) : groupBy === 'type' ? (item.issueType ?? t('board.noType')) : (item.assignee ?? t('board.unassigned')); const group = grouped.get(key) ?? []; group.push(item); grouped.set(key, group) }
  for (const [group, groupItems] of grouped) {
    if (groupBy !== 'flat') table.append(el('div', 'group-heading', `${group} · ${groupItems.length}`))
    for (const item of groupItems) {
    const row = el('div', 'row'), title = el('div')
    const issueTitle = el('div', 'issue-title', item.title); if (sessions.some(session => session.itemId === item.id)) { const dot = el('span', 'session-dot'); dot.title = t('board.hasSession'); issueTitle.append(dot) }; title.append(issueTitle, el('div', 'subtitle', [item.issueType, item.parentRef].filter(Boolean).join(' · ') || projectOf(item)))
    row.append(el('div', 'key', item.externalRef), title, el('span', 'badge', item.statusLabel ?? translated('status', item.status)), el('div', 'priority', item.priority ?? '—'), el('div', 'points', item.storyPoints == null ? '—' : String(item.storyPoints)), el('div', 'assignee', item.assignee ?? t('board.unassigned')))
    row.tabIndex = 0; const open = () => api.navigate(`work-items/${encodeURIComponent(item.id)}`); row.addEventListener('click', open); row.addEventListener('keydown', (event) => { if (event.key === 'Enter') open() }); table.append(row)
    }
  }
  main.append(table); layout.append(sidebar, main); root.replaceChildren(layout)
}

function showCreateTicket(projects: JiraProject[], created: () => void): void {
  const overlay = el('div', 'overlay'), modal = el('form', 'modal'), title = el('h1', '', t('create.title'))
  const project = el('select', 'field'); for (const candidate of projects) { const option = el('option', '', `${candidate.key} — ${candidate.name}`); option.value = candidate.key; project.append(option) }
  const summary = el('input', 'field'); summary.required = true; summary.placeholder = t('create.summaryPlaceholder')
  // i18n-ignore: Jira issue type names sent to the API; labels come from translated()
  const type = el('select', 'field'); for (const value of ['Task', 'Story', 'Bug', 'Sub-task']) { const option = el('option', '', translated('issueType', value)); option.value = value; type.append(option) }
  // i18n-ignore: Jira priority names sent to the API; labels come from translated()
  const priority = el('select', 'field'); for (const value of ['', 'Highest', 'High', 'Medium', 'Low', 'Lowest']) { const option = el('option', '', value ? translated('priority', value) : t('board.noPriority')); option.value = value; priority.append(option) }
  const description = el('textarea', 'field'); description.rows = 5; description.placeholder = t('create.descriptionPlaceholder')
  const grid = el('div', 'form-grid'), projectLabel = el('label', '', t('create.project')), typeLabel = el('label', '', t('create.issueType')), priorityLabel = el('label', '', t('create.priority')); projectLabel.append(project); typeLabel.append(type); priorityLabel.append(priority); grid.append(projectLabel, typeLabel, priorityLabel)
  const summaryLabel = el('label', '', t('create.summary')); summaryLabel.append(summary); const descriptionLabel = el('label', '', t('create.description')); descriptionLabel.append(description)
  const actions = el('div', 'form-actions'), status = el('span', 'meta'), cancel = el('button', 'secondary', t('create.cancel')), submit = el('button', 'save', t('create.submit'))
  cancel.type = 'button'; cancel.addEventListener('click', () => overlay.remove())
  modal.addEventListener('submit', async event => { event.preventDefault(); if (!project.value || !summary.value.trim()) return; submit.disabled = true; status.textContent = t('create.creating'); try { await api.invoke('jira.workItems.create', { projectKey: project.value, summary: summary.value, issueType: type.value, priority: priority.value, description: description.value }); overlay.remove(); created() } catch (error) { status.textContent = error instanceof Error ? error.message : String(error); submit.disabled = false } })
  actions.append(status, cancel, submit); modal.append(title, grid, summaryLabel, descriptionLabel, actions); overlay.append(modal); document.body.append(overlay); summary.focus()
}

async function renderItem(itemId: string): Promise<void> {
  root.replaceChildren(el('div', 'loading', t('item.loading')))
  try {
    const [item, transitions, sessions, settings] = await Promise.all([api.invoke<WorkItem | undefined>('jira.workItems.get', { itemId }), api.invoke<IssueTransition[]>('jira.workItems.getTransitions', { itemId }).catch(() => []), api.getWorkItemSessions(itemId).catch(() => []), api.invoke<JiraSettingsData>('jira.settings.get').catch(() => null)]); if (!item) throw new Error(t('error.notFound'))
    const suggestedProject = settings?.projectMappings.find(mapping => mapping.jiraProjectKey === projectOf(item))?.projectPath
    const detail = el('main', 'detail'), header = el('div', 'detail-header'), back = el('button', 'secondary', t('item.back')), actions = el('div', 'detail-actions'), start = el('button', 'save', t('item.startSession')); back.addEventListener('click', () => api.navigate('board')); start.addEventListener('click', () => api.startSession(item.id, suggestedProject)); actions.append(start)
    for (const session of sessions) { const open = el('button', 'secondary', session.status === 'running' ? t('item.openActiveSession') : t('item.openSession')); open.addEventListener('click', () => api.openSession(session.id)); actions.append(open) }
    header.append(back, actions); detail.append(header, el('div', 'key', item.externalRef), el('h1', '', item.title)); const meta = el('div', 'meta'); meta.append(el('span', 'badge', item.statusLabel ?? item.status), el('span', 'priority', item.priority ?? t('board.noPriority')), el('span', 'muted', item.assignee ?? t('board.unassigned'))); if (item.issueType) meta.append(el('span', 'muted', item.issueType)); if (item.storyPoints != null) meta.append(el('span', 'muted', t('item.points', { count: item.storyPoints }))); if (item.parentRef) meta.append(el('span', 'key', t('item.parent', { ref: item.parentRef }))); detail.append(meta)
    const description = el('section', 'panel'); description.append(el('div', 'eyebrow', t('item.description')), markdownBody(item.body || t('item.noDescription'))); detail.append(description)
    for (const [name, value] of Object.entries(item.customFields ?? {})) { const field = el('section', 'panel'); field.append(el('div', 'eyebrow', name), markdownBody(value)); detail.append(field) }
    const transitionPanel = el('section', 'panel'); transitionPanel.append(el('div', 'eyebrow', t('item.transitions'))); const transitionList = el('div', 'transition-list'); if (!transitions.length) transitionList.append(el('span', 'muted', t('item.noTransitions'))); for (const transition of transitions) { const button = el('button', 'secondary', transition.toStatusLabel); button.title = transition.name; button.addEventListener('click', async () => { button.disabled = true; button.textContent = t('item.moving'); try { await api.invoke('jira.workItems.transition', { itemId, name: transition.name }); void renderItem(itemId) } catch (error) { showError(error) } }); transitionList.append(button) }; transitionPanel.append(transitionList); detail.append(transitionPanel)
    const commentPanel = el('section', 'panel'), comment = el('textarea', 'field'); comment.rows = 4; comment.placeholder = t('item.commentPlaceholder'); const commentActions = el('div', 'form-actions'), commentStatus = el('span', 'meta'), submit = el('button', 'save', t('item.comment')); submit.addEventListener('click', async () => { if (!comment.value.trim()) return; submit.disabled = true; commentStatus.textContent = t('item.posting'); try { await api.invoke('jira.workItems.addComment', { itemId, body: comment.value }); comment.value = ''; commentStatus.textContent = t('item.commentPosted') } catch (error) { commentStatus.textContent = error instanceof Error ? error.message : String(error) } finally { submit.disabled = false } }); commentActions.append(commentStatus, submit); commentPanel.append(el('div', 'eyebrow', t('item.comment')), comment, commentActions); detail.append(commentPanel); root.replaceChildren(detail)
  } catch (error) { showError(error) }
}

async function renderSettings(): Promise<void> {
  root.replaceChildren(el('div', 'loading', t('settings.loading')))
  try {
    const data = await api.invoke<JiraSettingsData>('jira.settings.get')
    let draft = new Set(data.selectedKeys)
    const draftMappings = new Map(data.projectMappings.map(mapping => [mapping.jiraProjectKey, mapping.projectPath]))
    let filter = ''
    let email = data.email
    let instanceUrl = data.instanceUrl
    let apiToken = ''
    let saving = false

    const drawSettings = (message = '') => {
      const page = el('main', 'settings')
      page.append(el('div', 'eyebrow', t('settings.eyebrow')), el('h1', '', t('settings.title')), el('p', 'settings-copy', t('settings.intro', { count: data.projects.length })))
      const bar = el('div', 'settings-bar'), search = el('input', 'search'), summary = el('span', 'selection-summary', t('settings.selected', { selected: draft.size, total: data.projects.length })), save = el('button', 'save', saving ? t('settings.saving') : t('settings.saveSelection'))
      search.type = 'search'; search.placeholder = t('settings.searchProjects'); search.value = filter
      search.addEventListener('input', () => { filter = search.value; drawSettings(); const next = document.querySelector<HTMLInputElement>('.settings .search'); next?.focus(); next?.setSelectionRange(filter.length, filter.length) })
      save.disabled = saving
      save.addEventListener('click', async () => {
        saving = true; drawSettings()
        try { await api.invoke('jira.settings.selectProjects', { keys: [...draft], projectMappings: [...draftMappings].filter(([key, path]) => draft.has(key) && path).map(([jiraProjectKey, projectPath]) => ({ jiraProjectKey, projectPath })) }); saving = false; drawSettings(t('settings.selectionSaved')) }
        catch (error) { saving = false; drawSettings(error instanceof Error ? error.message : String(error)) }
      })
      bar.append(summary, search, save); page.append(bar)
      // i18n-ignore: URL example placeholder
      const urlLabel = el('label', 'settings-copy', t('settings.siteUrl')), urlInput = el('input', 'field'); urlInput.type = 'url'; urlInput.placeholder = 'https://your-company.atlassian.net'; urlInput.value = instanceUrl; urlInput.addEventListener('input', () => { instanceUrl = urlInput.value }); urlLabel.append(urlInput); page.append(urlLabel)
      const emailLabel = el('label', 'settings-copy', t('settings.email')), emailInput = el('input', 'field'); emailInput.type = 'email'; emailInput.autocomplete = 'email'; emailInput.value = email; emailInput.addEventListener('input', () => { email = emailInput.value }); emailLabel.append(emailInput); page.append(emailLabel)
      const tokenLabel = el('label', 'settings-copy', t('settings.apiToken')), tokenInput = el('input', 'field'); tokenInput.type = 'password'; tokenInput.autocomplete = 'off'; tokenInput.placeholder = data.apiTokenSource === 'keychain' ? t('settings.tokenInKeychain') : t('settings.tokenHint'); tokenInput.value = apiToken; tokenInput.addEventListener('input', () => { apiToken = tokenInput.value }); tokenLabel.append(tokenInput); page.append(tokenLabel)
      const createToken = el('button', 'action', t('settings.createToken')); createToken.type = 'button'; createToken.addEventListener('click', () => api.openExternal('https://id.atlassian.com/manage-profile/security/api-tokens')); page.append(createToken)
      const connectionActions = el('div', 'form-actions'), test = el('button', 'action', t('settings.testConnection')), saveConnection = el('button', 'save', t('settings.saveConnection')); connectionActions.style.justifyContent = 'space-between'
      test.type = 'button'; test.addEventListener('click', async () => { test.disabled = true; try { const user = await api.invoke<{ displayName: string }>('jira.settings.testConnection', { email, instanceUrl, apiToken }); data.projects = await api.invoke<JiraProject[]>('jira.projects.list').catch(() => data.projects); data.projectError = ''; drawSettings(t('settings.connectedAs', { name: user.displayName })) } catch (error) { drawSettings(error instanceof Error ? error.message : String(error)) } })
      saveConnection.type = 'button'; saveConnection.addEventListener('click', async () => { saveConnection.disabled = true; try { await api.invoke('jira.settings.saveConnection', { email, instanceUrl, apiToken }); apiToken = ''; data.instanceUrl = instanceUrl; data.email = email; data.apiTokenSource = 'keychain'; drawSettings(t('settings.connectionSaved')) } catch (error) { drawSettings(error instanceof Error ? error.message : String(error)) } })
      connectionActions.append(test, saveConnection); page.append(connectionActions)
      if (data.projectError) page.append(el('p', 'error', data.projectError))
      if (message) page.append(el('p', 'notice', message))
      const list = el('div', 'project-list')
      const visible = data.projects.filter(project => `${project.key} ${project.name}`.toLowerCase().includes(filter.trim().toLowerCase()))
      if (!visible.length) list.append(el('div', 'empty', t('settings.noMatches')))
      for (const project of visible) {
        const label = el('label', 'project-option'), checkbox = el('input')
        checkbox.type = 'checkbox'; checkbox.checked = draft.has(project.key)
        checkbox.addEventListener('change', () => { const next = new Set(draft); checkbox.checked ? next.add(project.key) : next.delete(project.key); draft = next; drawSettings() })
        const text = el('div'); text.style.flex = '1'; text.append(el('div', 'project-name', project.name), el('div', 'project-description', project.key))
        const mapping = el('select', 'select'); const none = el('option', '', t('settings.noAgentProject')); none.value = ''; mapping.append(none); for (const agentProject of data.agentProjects) { const option = el('option', '', agentProject.name); option.value = agentProject.path; option.selected = draftMappings.get(project.key) === agentProject.path; mapping.append(option) }; mapping.addEventListener('click', event => event.stopPropagation()); mapping.addEventListener('change', () => { if (mapping.value) draftMappings.set(project.key, mapping.value); else draftMappings.delete(project.key) })
        label.append(checkbox, text, mapping); list.append(label)
      }
      page.append(list); root.replaceChildren(page)
    }
    drawSettings()
  } catch (error) { showError(error) }
}

function render(path: string): void { const match = /^work-items\/(.+)$/.exec(path); if (match) void renderItem(decodeURIComponent(match[1]!)); else if (path === 'settings') void renderSettings(); else void renderBoard() }
setLocale(api.getLocale())
api.onLocaleChanged((locale) => { setLocale(locale); render(api.getRoute()) })
render(api.getRoute()); api.onRouteChanged(render)
export {}
