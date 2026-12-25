import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { createRequire } from 'node:module'

const repositoryRoot = process.cwd()
const desktopRequire = createRequire(path.join(repositoryRoot, 'apps/desktop/package.json'))
const ts = desktopRequire('typescript')
const { parse: parseSfc } = desktopRequire('vue/compiler-sfc')

const args = new Set(process.argv.slice(2))
const jsonOut = argValue('--json')
const markdownDir = argValue('--markdown-dir')
const baselinePath = argValue('--baseline')

function argValue(flag) {
  const raw = process.argv.slice(2).find((a) => a.startsWith(`${flag}=`))
  return raw ? raw.slice(flag.length + 1) : null
}

// Areas are ordered by migration priority; the plan references these ids.
const AREAS = [
  { id: 'renderer-shell', title: 'Renderer — app shell, router, sidebar, dialogs', match: (f) => f.startsWith('apps/desktop/src/renderer/src/') && /\/(App\.vue|main\.ts|router\/|components\/(Sidebar|ProjectManagerDialog|ModelPicker|BranchSwitcher|ExecutionTargetPicker|AppUpdate|UpdateBanner|CommandPalette)[^/]*)/.test(f) },
  { id: 'renderer-ui-primitives', title: 'Renderer — shadcn UI primitives', match: (f) => f.startsWith('apps/desktop/src/renderer/src/components/ui/') },
  { id: 'renderer-sessions', title: 'Renderer — sessions, transcript, composer', match: (f) => /renderer\/src\/(views\/(LiveSession|Sessions)|components\/(session|transcript|MessageInput|QueuedMessages|TerminalPanel|Git)|components\/[^/]*(Transcript|Composer|Session|Message|Attachment|Voice))/.test(f) },
  { id: 'renderer-planner', title: 'Renderer — planner', match: (f) => /renderer\/src\/(views\/Planner|components\/planner)/.test(f) },
  { id: 'renderer-agencies', title: 'Renderer — roles, agencies, graph', match: (f) => /renderer\/src\/(views\/(Roles|Agencies)|components\/(agencies|graph))/.test(f) },
  { id: 'renderer-skills-commands', title: 'Renderer — skills and commands', match: (f) => /renderer\/src\/views\/(Skills|Commands)/.test(f) },
  { id: 'renderer-usage', title: 'Renderer — usage', match: (f) => /renderer\/src\/(views\/Usage|components\/usage|lib\/usage)/.test(f) },
  { id: 'renderer-settings', title: 'Renderer — settings', match: (f) => /renderer\/src\/(views\/settings|components\/settings)/.test(f) },
  { id: 'renderer-plugins', title: 'Renderer — plugin host views', match: (f) => /renderer\/src\/views\/plugins/.test(f) },
  { id: 'renderer-other', title: 'Renderer — other components, composables, stores, lib', match: (f) => f.startsWith('apps/desktop/src/renderer/') },
  { id: 'shared', title: 'Shared — labels and messages crossing main ↔ renderer', match: (f) => f.startsWith('apps/desktop/src/shared/') },
  { id: 'main-native', title: 'Main — native menus, dialogs, notifications', match: (f) => /src\/main\/(index|ipc|app-updater)\.ts$/.test(f) },
  { id: 'main-llm', title: 'Main — agent-facing text (prompts, MCP tool descriptions)', match: (f) => /src\/main\/(browser-tools|runtime\/browser-agent-tools|orchestrator|plan-orchestration|agent-run-config|agent|plans|composer-predictions|git-ai|session-context|context-store|remote\/(mcp-server|debug-tools|db-query))\.ts$/.test(f) },
  { id: 'main-other', title: 'Main — errors and status text surfaced to the UI', match: (f) => f.startsWith('apps/desktop/src/main/') || f.startsWith('apps/desktop/src/preload/') },
  { id: 'plugin-github', title: 'Plugin — GitHub', match: (f) => f.startsWith('plugins/github/') },
  { id: 'plugin-jira', title: 'Plugin — Jira', match: (f) => f.startsWith('plugins/jira/') },
  { id: 'packages', title: 'Packages — core, sdk, cli (developer-facing)', match: (f) => f.startsWith('packages/') },
  { id: 'build-config', title: 'Build config and static assets', match: () => true },
]

const SOURCE_ROOTS = [
  'apps/desktop/src',
  'plugins/github/src', 'plugins/github/renderer',
  'plugins/jira/src', 'plugins/jira/renderer',
  'packages/core/src', 'packages/sdk/src', 'packages/cli/src',
]
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'out', 'core-migrations', 'epoch-upgrades', 'tooling'])
const IGNORED_FILE = /(\.test\.ts|\.test-d\.ts|\.d\.ts|test-setup\.ts|testing\.ts)$/

function walk(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(abs))
    else if (/\.(ts|vue)$/.test(entry.name) && !IGNORED_FILE.test(entry.name)) out.push(abs)
  }
  return out
}

// Attributes whose static values are never user-visible.
const NON_UI_ATTRS = new Set(['shortcut', 
  'class', 'style', 'id', 'key', 'ref', 'name', 'type', 'as', 'as-child', 'variant', 'size', 'side', 'align',
  'href', 'src', 'to', 'role', 'icon', 'mode', 'orientation', 'position', 'method', 'target', 'rel', 'for',
  'autocomplete', 'inputmode', 'spellcheck', 'dir', 'lang', 'xmlns', 'viewBox', 'viewbox', 'd', 'fill', 'stroke',
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'transform', 'points', 'cx', 'cy', 'r', 'x', 'y', 'x1', 'x2',
  'y1', 'y2', 'width', 'height', 'value', 'default-value', 'model-value', 'tabindex', 'accept', 'pattern', 'step',
  'min', 'max', 'collapsible', 'side-offset', 'align-offset', 'data-state', 'enter-key-hint', 'enterkeyhint',
  'collision-padding', 'handle', 'source-position', 'target-position', 'sticky', 'loading', 'decoding',
])

const SKIP_CALLEES = new Set([
  'require', 'import', 'querySelector', 'querySelectorAll', 'getElementById', 'addEventListener', 'removeEventListener',
  'createElement', 'emit', 'defineEmits', 'cn', 'cva', 'clsx', 'twMerge', 'handle', 'on', 'once', 'off', 'invoke',
  'send', 'removeAllListeners', 'removeListener', 'getItem', 'setItem', 'removeItem', 'startsWith', 'endsWith',
  'includes', 'split', 'join', 'replace', 'replaceAll', 'match', 'matchAll', 'test', 'indexOf', 'lastIndexOf',
  'padStart', 'padEnd', 'get', 'has', 'set', 'delete', 'spawn', 'exec', 'execFile', 'execFileSync', 'execSync',
  'run', 'prepare', 'sql', 'resolve', 'join', 'dirname', 'basename', 'extname', 'relative', 'readFile',
  'readFileSync', 'writeFile', 'writeFileSync', 'existsSync', 'mkdir', 'mkdirSync', 'stat', 'statSync', 'readdir',
  'readdirSync', 'rm', 'rmSync', 'unlink', 'getPath', 'Symbol', 'toLocaleString', 'toLocaleDateString',
  'toLocaleTimeString', 'Intl.NumberFormat', 'Intl.DateTimeFormat', 'RegExp', 'useQuery', 'useMutation',
  'inject', 'provide', 'defineStore', 'useStorage', 'useLocalStorage', 'getAttribute', 'setAttribute',
  'removeAttribute', 'hasAttribute', 'toggle', 'add', 'remove', 'contains', 'setProperty', 'getPropertyValue',
  'debug', 'trace', 'log', 'info', 'warn', 'error', 'console.log', 'console.warn', 'console.error', 'console.info',
  'console.debug', 'execa', 'keytar.getPassword', 'keytar.setPassword', 'keytar.deletePassword', 'getPassword',
  'setPassword', 'deletePassword', 'searchParams.get', 'startSession', 'navigate', 'registerCommand', 'h',
  'markRaw', 'z.literal', 'z.enum', 'literal', 'enum', 'nanoid', 'createHash', 'update', 'digest', 'stmt', 'all',
  'pragma', 'eq', 'like', 'desc', 'asc', 'text', 'integer', 'real', 'blob', 'sqliteTable', 'index', 'uniqueIndex',
  'primaryKey', 'references', 'createContext', 'webContents.send', 'shell.openExternal', 'openExternal', 'access', 'fetch',
])

// Calls whose string arguments are user-visible regardless of shape.
const UI_CALLEES = /(^|\.)(toast(\.(success|error|info|warning|message|loading|promise))?|showMessageBox|showErrorBox|alert|confirm|prompt|setTitle|Notification)$/

function calleeName(expr) {
  if (ts.isIdentifier(expr)) return expr.text
  if (ts.isPropertyAccessExpression(expr)) {
    const left = calleeName(expr.expression)
    return left ? `${left}.${expr.name.text}` : expr.name.text
  }
  return ''
}

const NON_COPY_WORDS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'Bearer', 'Basic', 'UTF-8', 'Content-Type', 'Authorization', 'Accept', 'X'])

function isProse(raw) {
  const s = raw.replace(/\$\{…\}/g, ' X ').trim()
  const bare = raw.replace(/\$\{…\}/g, '')
  if (!/[A-Za-z]{2,}/.test(bare)) return false
  if (/^\/[\w/-]*$/.test(bare) && raw.includes('${…}')) return false // route templates
  if (/^---/.test(bare.trim())) return false
  if (/^\s*<!doctype/i.test(bare) || /\b(const|let|function)\s+\w+\s*=?/.test(bare) && /[;{}]/.test(bare)) return false
  if (/[{][^}]*:[^}]*;?[}]/.test(bare) && /[.#:@]?[\w-]+\s*[{]/.test(bare)) return false
  if (!/\s/.test(bare.trim()) && (/[:#=]|\.\./.test(bare) || /[a-z][A-Z]/.test(bare))) return false
  if (NON_COPY_WORDS.has(s)) return false
  if (/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-\d{3})?$/.test(s)) return false // BCP-47 tags
  if (/^(https?|file|data|ws|mailto):/.test(s)) return false
  if (/^[./~@]|^[A-Za-z]:\\/.test(s) && !/\s/.test(s)) return false
  if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|PRAGMA|WITH|BEGIN|COMMIT)\b/.test(s)) return false
  if (/^[\w.-]+:[\w.:-]+$/.test(s)) return false
  if (/^[a-z][\w]*(\.[\w$]+)+$/.test(s)) return false
  if (/^#?[0-9a-f]{3,8}$/i.test(s)) return false
  if (/^(var|rgb|rgba|hsl|hsla|oklch|oklab|color-mix|calc|translate|url|conic-gradient|linear-gradient|radial-gradient)\(/.test(s)) return false
  if (/;\s*path=\//.test(s)) return false // cookies
  if (/@\w+|\bexcluded\.|^\s*SUM\(/.test(raw) && /\b(AND|SUM|MAX|AS)\b/.test(raw)) return false // SQL fragments
  if (raw.includes('${…}') && /^(\s*(deg|px|%|em|rem|ms|s))*\s*$/.test(bare)) return false // CSS values
  if (raw.includes('${…}') && /^[A-Z]+-$/.test(bare)) return false // ticket ids such as `PL-${n}`
  // Generated ids such as `${id}-phase-${n}` or `agentkeeper@${v}`; `${n}-day` stays copy.
  if (raw.includes('${…}') && /^[a-z0-9/._@-]+$/.test(bare) && (/[/.@\d]/.test(bare) || /^-.*-$|^--|[a-z]-$/.test(bare) || raw.split('${…}').length > 2)) return false
  if (/^--?[a-z]/i.test(s)) return false
  if (/^(default|script|style|img|font|connect|frame|media|object|worker|child|base|form)-src\b|^frame-ancestors\b/.test(s)) return false // CSP directives
  if (/,\s*(sans-serif|serif|monospace|system-ui)$/.test(s)) return false // CSS font stacks
  if (/^(Control|Ctrl|Alt|Shift|Command|Cmd|CommandOrControl|CmdOrCtrl|Meta|Option|Super)(\+[\w]+)+$/.test(s)) return false // accelerators
  if (/^\*\*?\/|\*\*/.test(s) && !/\s[a-z]+\s/.test(s)) return false
  const tokens = s.split(/\s+/)
  // Lowercase token runs are class lists, CLI args, ids, and enum values.
  if (tokens.every((t) => /^[a-z0-9:_\-[\]/.!%#()&>*@=,'"+~^$<|{}?;`\\]+$/.test(t)) && !/[.?!…:]$/.test(s)) {
    if (tokens.length === 1) return false
    if (tokens.some((t) => /[-:[\]/]/.test(t))) return false
    if (!tokens.some((t) => /^[a-z]{3,}$/.test(t))) return false
    return 'lowercase'
  }
  if (tokens.length === 1) {
    if (/^[A-Z][a-z]+([A-Z][a-z]*)+$/.test(s)) return false // PascalCase identifiers
    if (/^[A-Z0-9_]+$/.test(s) && s.length > 4) return false // CONSTANTS
    if (/^[a-z]+([A-Z][a-z0-9]*)+$/.test(s)) return false // camelCase identifiers
    if (/^[a-z0-9_-]+$/.test(s)) return false
    if (/[_/\\]/.test(s)) return false
  }
  return true
}

function lineOf(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

function literalText(node, sf) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((s) => `\${…}${s.literal.text}`).join('')
  }
  if (ts.isJsxText?.(node)) return node.getText(sf)
  return null
}

function classify(node, sf) {
  let cur = node.parent
  let child = node
  let depth = 0
  let kind = 'script'
  while (cur && depth < 8) {
    if (ts.isImportDeclaration(cur) || ts.isExportDeclaration(cur) || ts.isImportTypeNode?.(cur)) return null
    if (ts.isLiteralTypeNode(cur) || ts.isTypeNode(cur) && !ts.isTypeQueryNode(cur)) return null
    if (ts.isPropertyAssignment(cur) && cur.name === child) return null
    if (ts.isPropertyAssignment(cur) && depth === 0) {
      const key = cur.name && (ts.isIdentifier(cur.name) || ts.isStringLiteral(cur.name)) ? cur.name.text : ''
      if (/^(id|key|type|kind|channel|event|icon|route|path|name|value|status|state|class|className|variant|cmd|command|args|cwd|mode|scope|role|level|format|encoding|accelerator|shortcut|role|method|harness|model|provider|engine|sql|pattern|regex|tool|toolName|queryKey|component|tag|slug|ext|mime|mimeType|color|tone|align|side|size|group|field)$/i.test(key)) return null
      if (/^(label|title|description|placeholder|message|detail|body|text|hint|tooltip|help|summary|heading|subtitle|empty|emptyText|confirm|cancel|buttons|reason|error|caption|ariaLabel|subject|prompt|systemPrompt|instructions)$/i.test(key)) kind = `prop:${key}`
    }
    if (ts.isElementAccessExpression(cur) && cur.argumentExpression === child) return null
    if (ts.isCaseClause(cur) && cur.expression === child) return null
    if (ts.isBinaryExpression(cur) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword, ts.SyntaxKind.InstanceOfKeyword].includes(cur.operatorToken.kind)) return null
    // InternalError marks invariant violations that deliberately stay in English.
    if (ts.isNewExpression(cur) && calleeName(cur.expression) === 'InternalError') return null
    if (ts.isNewExpression(cur) && /Error$/.test(calleeName(cur.expression))) { kind = 'error'; break }
    if (ts.isThrowStatement(cur)) { kind = 'error'; break }
    if (ts.isCallExpression(cur) && cur.expression !== child) {
      const name = calleeName(cur.expression)
      const short = name.split('.').pop()
      if (/^(console|logger|log)\b/.test(name) || /^(debug|trace|log)$/.test(short)) return null
      if (UI_CALLEES.test(name)) { kind = name.includes('toast') ? 'toast' : 'native-dialog'; break }
      if (/^(t|\$t|i18n\.t|translate)$/.test(name)) return null
      if (name === 'el' && cur.arguments.indexOf(child) >= 0 && cur.arguments.indexOf(child) < 2) return null
      if (SKIP_CALLEES.has(name) || SKIP_CALLEES.has(short)) return null
      // The plugin host keeps only command ids; registered labels are never displayed.
      if (/\bcommands\.register$/.test(name)) return null
      if (/Error$/.test(name)) { kind = 'error'; break }
      break
    }
    if (ts.isVariableDeclaration(cur) && /^[A-Z0-9_]+$/.test(cur.name.getText?.(sf) ?? '') && depth === 0) kind = 'constant'
    child = cur
    cur = cur.parent
    depth++
  }
  return kind
}

function extractTs(code, file, offsetLine = 0, source = 'script') {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const out = []
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const text = literalText(node, sf)
      if (text != null) {
        const prose = isProse(text)
        if (prose) {
          const kind = classify(node, sf)
          if (kind) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 + offsetLine
            out.push({ file, line, kind: source === 'script' ? kind : `${source}`, text, confidence: prose === 'lowercase' ? 'low' : 'high' })
          }
        }
      }
      if (ts.isTemplateExpression(node)) node.templateSpans.forEach((s) => ts.forEachChild(s.expression, visit) || visit(s.expression))
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

function extractExpression(expr, file, line, kind) {
  const wrapped = `(${expr})`
  return extractTs(wrapped, file, line - 1, kind)
}

function extractVue(code, file) {
  const out = []
  const { descriptor } = parseSfc(code, { filename: file })
  for (const block of [descriptor.script, descriptor.scriptSetup]) {
    if (!block) continue
    out.push(...extractTs(block.content, file, block.loc.start.line - 1))
  }
  const ast = descriptor.template?.ast
  if (!ast) return out
  const walkNode = (node) => {
    if (node.type === 2) { // TEXT
      const text = node.content.replace(/\s+/g, ' ').trim()
      if (text && /[A-Za-z]/.test(text) && !/^(&[a-z]+;)+$/.test(text)) out.push({ file, line: node.loc.start.line, kind: 'template-text', text, confidence: 'high' })
    } else if (node.type === 5) { // INTERPOLATION
      out.push(...extractExpression(node.content.content ?? '', file, node.content.loc?.start.line ?? node.loc.start.line, 'template-expr'))
    } else if (node.type === 1) { // ELEMENT
      const tag = node.tag
      for (const prop of node.props ?? []) {
        if (prop.type === 6) { // static attribute
          const name = prop.name
          const value = prop.value?.content ?? ''
          if (NON_UI_ATTRS.has(name) || name.startsWith('data-') || name.startsWith('v-') || name.startsWith('@')) continue
          if (!value || !/[A-Za-z]/.test(value)) continue
          const prose = /^(aria-label|aria-description|title|placeholder|label|alt|description|tooltip|heading|empty-text|confirm-label|cancel-label|aria-placeholder)$/.test(name) ? !/^https?:\/\/\S+$|^[\w-]+:\S*$/.test(value) : isProse(value)
          if (prose) out.push({ file, line: prop.loc.start.line, kind: `attr:${name}`, text: value, confidence: prose === 'lowercase' ? 'low' : 'high' })
        } else if (prop.type === 7 && prop.exp && prop.exp.content) { // directive
          const arg = prop.arg?.content ?? ''
          if (prop.name === 'on' || prop.name === 'model' || (prop.name === 'bind' && /^(class|style|key|ref|to|is|id|type|variant|size)$/.test(arg))) continue
          if (prop.name === 'if' || prop.name === 'else-if' || prop.name === 'show' || prop.name === 'for') continue
          out.push(...extractExpression(prop.exp.content, file, prop.exp.loc?.start.line ?? prop.loc.start.line, `bind:${arg || prop.name}`))
        }
      }
      if (/^(code|pre|kbd|style|script|svg|path)$/.test(tag)) return
    }
    for (const child of node.children ?? []) walkNode(child)
    if (node.branches) node.branches.forEach(walkNode)
  }
  walkNode(ast)
  return out
}

function extractManifest(file) {
  const json = JSON.parse(fs.readFileSync(path.join(repositoryRoot, file), 'utf8'))
  const raw = fs.readFileSync(path.join(repositoryRoot, file), 'utf8')
  const out = []
  let cursor = 0
  const push = (text, kind) => {
    // `%key%` values resolve from the plugin's l10n/ catalogs.
    if (/^%[\w.-]+%$/.test(text)) return
    const key = kind.split('.').pop().replace('manifest:', '')
    let index = raw.indexOf(`"${key}": ${JSON.stringify(text)}`, cursor)
    if (index < 0) index = raw.indexOf(JSON.stringify(text))
    else cursor = index + 1
    out.push({ file, line: index >= 0 ? lineOf(raw, index) : 1, kind, text, confidence: 'high' })
  }
  if (json.description) push(json.description, 'manifest:description')
  for (const nav of json.contributes?.navigation ?? []) push(nav.label, 'manifest:navigation.label')
  // `group` is an enum id; the host supplies its label.
  for (const s of json.contributes?.settings ?? []) push(s.label, 'manifest:settings.label')
  for (const property of Object.values(json.settings_schema?.properties ?? {})) {
    for (const field of ['title', 'description', 'placeholder']) if (property[field]) push(property[field], `manifest:settings_schema.${field}`)
  }
  return out
}

function extractStaticAssets() {
  const out = []
  const add = (file, regex, kind) => {
    const abs = path.join(repositoryRoot, file)
    if (!fs.existsSync(abs)) return
    const raw = fs.readFileSync(abs, 'utf8')
    for (const m of raw.matchAll(regex)) out.push({ file, line: lineOf(raw, m.index), kind, text: m[1].trim(), confidence: 'high' })
  }
  add('apps/desktop/src/renderer/index.html', /<title>([^<]+)<\/title>/g, 'html:title')
  add('apps/desktop/electron-builder.production.yml', /(?:NS\w+UsageDescription):\s*(.+)/g, 'plist:usage-description')
  add('apps/desktop/electron-builder.yml', /^copyright:\s*(.+)$/gm, 'builder:copyright')
  add('apps/desktop/native/speech-helper/Info.plist', /<key>NS\w+UsageDescription<\/key>\s*<string>([^<]+)<\/string>/g, 'plist:usage-description')
  return out
}

const files = SOURCE_ROOTS.flatMap((root) => walk(path.join(repositoryRoot, root)))
let entries = []
// `i18n-ignore` on a line, or alone on the line above, marks literals that look
// like copy but are identifiers (tool names, icon names, group ids).
function withoutIgnored(found, code) {
  const lines = code.split('\n')
  const ignored = (line) => /i18n-ignore/.test(lines[line - 1] ?? '') || /^\s*(\/\/|<!--).*i18n-ignore/.test(lines[line - 2] ?? '')
  return found.filter((e) => !ignored(e.line))
}
for (const abs of files) {
  const rel = path.relative(repositoryRoot, abs).split(path.sep).join('/')
  const code = fs.readFileSync(abs, 'utf8')
  try {
    entries.push(...withoutIgnored(rel.endsWith('.vue') ? extractVue(code, rel) : extractTs(code, rel), code))
  } catch (error) {
    console.error(`failed to parse ${rel}: ${error.message}`)
    process.exitCode = 1
  }
}
for (const manifest of ['plugins/github/manifest.json', 'plugins/jira/manifest.json']) entries.push(...extractManifest(manifest))
entries.push(...extractStaticAssets())

// Product names stay in English in every locale.
const BRAND_NAMES = new Set(['AgentKeeper', 'Vue Query', 'Claude', 'Claude Code', 'Codex', 'Deepgram', 'Apple Speech', 'Copyright © 2024'])
const seen = new Set()
entries = entries.filter((e) => {
  if (BRAND_NAMES.has(e.text.trim())) return false
  const k = `${e.file}:${e.line}:${e.text}`
  if (seen.has(k)) return false
  seen.add(k)
  return true
})
const PLUGIN_RUNTIME = /src\/(main\/(plugin-work-item-policy|plugin-host|plugin-native-process-broker|plugin-network-broker|plugin-sandbox|plugin-sandbox-runtime|plugin-node-sandbox|plugin-node-sandbox-source|plugin-paths|plugin-authority|plugins|plugin-\w+-policy)|preload\/plugin-sandbox)\.ts$/
// Agent-facing text is model input, not UI copy; the plan keeps it in English.
const AGENT_TEXT = /^(You are|You generate|Analyze this task|Execute the following|Revise the steps|Generate an agent|Create an agent skill|Use the "|Your previous turn was interrupted|Check what you already completed)|\b(update_plan|create_plan|get_plan|report_progress|send_messages?|review_push|MCP tool)\b/
for (const e of entries) {
  e.area = AREAS.find((a) => a.match(e.file)).id
  if (e.file.includes('/shared/prompts/') || e.file.endsWith('renderer/src/lib/composerPrediction.ts') || /\/shared\/(session-context|session-language|file-mentions|transcript-history)\.ts$/.test(e.file) || AGENT_TEXT.test(e.text) || (e.area === 'main-llm' && !/^(error|toast|native-dialog|prop:message)/.test(e.kind))) e.audience = 'agent'
  // The i18n machinery itself holds endonyms and model-facing language names.
  // The plugin runtime's errors go to plugin authors over the protocol (§6.5).
  else if (PLUGIN_RUNTIME.test(e.file)) e.audience = 'developer'
  else if (e.area === 'packages' || /^\[[\w-]+\]/.test(e.text) || /\/(shared\/i18n\/|main\/i18n\.ts$)/.test(e.file)) e.audience = 'developer'
  else e.audience = 'user'
}
entries.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)

const summary = AREAS.map((a) => {
  const items = entries.filter((e) => e.area === a.id)
  return { id: a.id, title: a.title, files: new Set(items.map((e) => e.file)).size, strings: items.length, user: items.filter((e) => e.audience === 'user').length, agent: items.filter((e) => e.audience === 'agent').length, developer: items.filter((e) => e.audience === 'developer').length, lowConfidence: items.filter((e) => e.confidence === 'low').length }
})

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ summary, entries }, null, 2) + '\n')

if (markdownDir) {
  fs.rmSync(markdownDir, { recursive: true, force: true })
  fs.mkdirSync(markdownDir, { recursive: true })
  const count = (audience) => entries.filter((e) => e.audience === audience).length
  const esc = (s) => s.replace(/\|/g, '\\|').replace(/\n/g, '⏎').replace(/`/g, 'ˋ')
  const index = [
    '# Hardcoded string inventory',
    '',
    'Generated by `node scripts/i18n/extract-strings.mjs --markdown-dir=docs/i18n/inventory`.',
    'Do not edit by hand — re-run the script. See [../README.md](../README.md) for the plan and',
    '[../extraction-notes.md](../extraction-notes.md) for what the extractor does and does not catch.',
    '',
    '`${…}` marks an interpolation. `⏎` marks a newline. Confidence `low` means an all-lowercase',
    'string that may be an identifier rather than copy.',
    '',
    'Audience: **user** strings are UI copy to translate; **agent** strings are prompts and tool',
    'descriptions sent to the model; **developer** strings are SDK/CLI/log-style diagnostics.',
    '',
    '| Area | Files | Strings | User | Agent | Developer | Low confidence |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...summary.filter((s) => s.strings).map((s) => `| [${s.title}](${s.id}.md) | ${s.files} | ${s.strings} | ${s.user} | ${s.agent} | ${s.developer} | ${s.lowConfidence} |`),
    `| **Total** | **${new Set(entries.map((e) => e.file)).size}** | **${entries.length}** | **${count('user')}** | **${count('agent')}** | **${count('developer')}** | **${entries.filter((e) => e.confidence === 'low').length}** |`,
    '',
  ]
  fs.writeFileSync(path.join(markdownDir, 'README.md'), index.join('\n'))
  for (const area of summary) {
    if (!area.strings) continue
    const items = entries.filter((e) => e.area === area.id)
    const lines = [`# ${area.title}`, '', `${area.strings} strings in ${area.files} files. [Back to index](README.md)`, '']
    for (const file of [...new Set(items.map((e) => e.file))]) {
      const fileItems = items.filter((e) => e.file === file)
      lines.push(`## \`${file}\` (${fileItems.length})`, '', '| Line | Kind | Audience | String |', '| ---: | --- | --- | --- |')
      for (const e of fileItems) lines.push(`| ${e.line} | ${e.kind}${e.confidence === 'low' ? ' ⚠︎' : ''} | ${e.audience} | ${esc(e.text)} |`)
      lines.push('')
    }
    fs.writeFileSync(path.join(markdownDir, `${area.id}.md`), lines.join('\n'))
  }
}

if ((!jsonOut && !markdownDir && !baselinePath) || args.has('--summary')) {
  console.table(summary.map(({ id, files, strings, user, agent, developer, lowConfidence }) => ({ id, files, strings, user, agent, developer, lowConfidence })))
  console.log(`total: ${entries.length}`)
}

// Ratchet: a file may not gain user-facing literals beyond its baseline.
// Extraction PRs run --update-baseline to lock in the lower counts.
if (baselinePath) {
  const counts = {}
  for (const e of entries) if (e.audience === 'user') counts[e.file] = (counts[e.file] ?? 0) + 1
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
  if (args.has('--update-baseline')) {
    fs.writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + '\n')
    console.log(`baseline: ${Object.values(sorted).reduce((a, b) => a + b, 0)} user-facing strings in ${Object.keys(sorted).length} files`)
  } else {
    const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
    const failures = Object.entries(sorted).filter(([file, count]) => count > (baseline[file] ?? 0))
    for (const [file, count] of failures) {
      console.error(`${file}: ${count} hardcoded user-facing strings (baseline ${baseline[file] ?? 0})`)
      for (const e of entries.filter((x) => x.file === file && x.audience === 'user')) console.error(`  ${e.line}: ${e.text.slice(0, 100)}`)
    }
    const stale = Object.entries(baseline).filter(([file, count]) => (sorted[file] ?? 0) < count)
    if (failures.length) {
      console.error('\nMove new copy into apps/desktop/src/shared/i18n/locales/en/ and use t(). See docs/i18n/contributing.md.')
      process.exitCode = 1
    } else if (stale.length) {
      console.log(`${stale.length} files dropped below baseline; run pnpm i18n:baseline to lock it in.`)
    }
  }
}
