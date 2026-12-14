import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isGeneralProject, type PolicyDecision, type PolicyFileState, type PolicyRule, type PolicyScope, type PolicyTestResult } from '../shared/ipc-contract'
import { t } from './translate'

export const POLICY_FILE = path.join('.agentkeeper', 'policy.json')

export interface PolicyLayer {
  scope: PolicyScope
  source: string
  rules: PolicyRule[]
}

export interface PolicyError {
  scope: PolicyScope
  source: string
  index: number | null
  message: string
}

export interface CommandPolicy {
  layers: PolicyLayer[]
  errors: PolicyError[]
}

export interface PolicyMatch {
  scope: PolicyScope
  source: string
  rule: PolicyRule
  segment: string[]
}

export interface PolicyVerdict {
  /** null: no rule decided it; the harness's normal behavior applies. */
  decision: PolicyDecision | null
  match: PolicyMatch | null
  segments: string[][]
  /** The command used shell features (substitution, process substitution)
   *  whose effect can't be read statically, so it is never auto-allowed. */
  opaque: boolean
}

export const EMPTY_POLICY: CommandPolicy = { layers: [], errors: [] }

// ─── Shell parsing ──────────────────────────────────────────────────────────

const WRAPPERS = new Set(['command', 'nohup', 'time', 'exec', 'builtin'])
// Wrappers whose flags take a value, so the value isn't mistaken for the command.
const ARG_WRAPPERS: Record<string, Set<string>> = {
  sudo: new Set(['-u', '-g', '-h', '-p', '-C', '-U', '-r', '-t', '-D']),
  doas: new Set(['-u', '-C']),
  xargs: new Set(['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a']),
  nice: new Set(['-n']),
  timeout: new Set(['-s', '-k', '--signal', '--kill-after']),
}
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{', '}', 'fi', 'done'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

interface Split {
  segments: string[][]
  opaque: boolean
}

interface Tokens extends Split {
  /** Bodies of `$(…)`, backticks, and `<(…)`; they run too. */
  nested: string[]
}

// Index of the `)` closing a `$(`/`<(` opened just before `start`, or -1.
function closingParen(command: string, start: number): number {
  let depth = 1
  let quote: '"' | "'" | null = null
  for (let i = start; i < command.length; i++) {
    const c = command[i]!
    if (quote) {
      if (c === quote) quote = null
      else if (c === '\\' && quote === '"') i++
      continue
    }
    if (c === '\\') { i++; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

function tokenize(command: string): Tokens {
  const segments: string[][] = []
  const nested: string[] = []
  let opaque = false
  let words: string[] = []
  let word = ''
  let inWord = false
  let quote: '"' | "'" | null = null
  let dropNext = false

  const endWord = () => {
    if (inWord) {
      if (dropNext) dropNext = false
      else words.push(word)
    }
    word = ''
    inWord = false
  }
  const endSegment = () => {
    endWord()
    if (words.length) segments.push(words)
    words = []
  }
  // Substituted output can't be read statically, so the command is opaque,
  // but the body still runs and is checked like any other command.
  const substitution = (i: number): number => {
    opaque = true
    if (command[i] === '`') {
      let end = i + 1
      while (end < command.length && command[end] !== '`') end += command[end] === '\\' ? 2 : 1
      nested.push(command.slice(i + 1, end))
      word += command.slice(i, end + 1)
      inWord = true
      return end
    }
    const end = closingParen(command, i + 2)
    const stop = end < 0 ? command.length : end
    nested.push(command.slice(i + 2, stop))
    word += command.slice(i, stop + 1)
    inWord = true
    return stop
  }

  for (let i = 0; i < command.length; i++) {
    const c = command[i]!
    const next = command[i + 1]
    if (quote === "'") {
      if (c === "'") quote = null
      else word += c
      continue
    }
    if (c === '\\' && next !== undefined) {
      if (next !== '\n') { word += next; inWord = true }
      i++
      continue
    }
    if (quote === '"') {
      if (c === '"') quote = null
      else if ((c === '$' && next === '(') || c === '`') i = substitution(i)
      else word += c
      continue
    }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue }
    if ((c === '$' && next === '(') || c === '`') { i = substitution(i); continue }
    if ((c === '<' || c === '>') && next === '(') {
      endSegment()
      opaque = true
      const end = closingParen(command, i + 2)
      const stop = end < 0 ? command.length : end
      nested.push(command.slice(i + 2, stop))
      i = stop
      continue
    }
    if (c === '#' && !inWord) {
      while (i < command.length && command[i] !== '\n') i++
      endSegment()
      continue
    }
    if (c === ' ' || c === '\t') { endWord(); continue }
    if (c === '\n' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')') {
      // `2>&1`/`&>` are redirections, not separators.
      if (c === '&' && (command[i - 1] === '>' || next === '>')) continue
      endSegment()
      continue
    }
    if (c === '<' || c === '>') {
      // A bare fd number before the operator belongs to the redirection.
      if (inWord && /^\d+$/.test(word)) { word = ''; inWord = false }
      endWord()
      while (command[i + 1] === '>' || command[i + 1] === '<') i++
      if (command[i + 1] === '&') {
        i++
        while (/\d|-/.test(command[i + 1] ?? '')) i++
        continue
      }
      dropNext = true
      continue
    }
    word += c
    inWord = true
  }
  endSegment()
  return { segments, nested, opaque }
}

function skipFlags(words: string[], valued: Set<string> | undefined, start = 1): number {
  let i = start
  while (i < words.length && words[i]!.startsWith('-') && words[i] !== '--') i += valued?.has(words[i]!) ? 2 : 1
  return words[i] === '--' ? i + 1 : i
}

function unwrap(segment: string[]): string[] {
  let words = segment
  for (;;) {
    while (words.length && (ASSIGNMENT.test(words[0]!) || KEYWORDS.has(words[0]!))) words = words.slice(1)
    const head = words[0]
    if (!head) return words
    const base = path.basename(head)
    if (base === 'env') {
      let i = 1
      while (i < words.length && (words[i]!.startsWith('-') || ASSIGNMENT.test(words[i]!))) i++
      words = words.slice(i)
    } else if (base === 'timeout') {
      // The duration comes before the command.
      words = words.slice(skipFlags(words, ARG_WRAPPERS.timeout) + 1)
    } else if (ARG_WRAPPERS[base]) {
      words = words.slice(skipFlags(words, ARG_WRAPPERS[base]))
    } else if (WRAPPERS.has(base)) {
      words = words.slice(1)
    } else {
      return [base, ...words.slice(1)]
    }
  }
}

/** Splits a shell command into the argv of every simple command it runs.
 *  `bash -c '…'`, `eval`, and substitution bodies are parsed too, so a
 *  wrapper can't hide a command. */
export function splitCommand(command: string, depth = 0): Split {
  const { segments, nested, opaque } = tokenize(command)
  const out: string[][] = []
  let hidden = opaque
  const parseInner = (body: string) => {
    if (depth >= 3) { hidden = true; return }
    const inner = splitCommand(body, depth + 1)
    hidden ||= inner.opaque
    out.push(...inner.segments)
  }
  for (const raw of segments) {
    const words = unwrap(raw)
    if (!words.length) continue
    if (words[0] === 'eval') {
      hidden = true
      parseInner(words.slice(1).join(' '))
      continue
    }
    if (SHELLS.has(words[0]!)) {
      const flagIndex = words.findIndex((w, i) => i > 0 && /^-[a-z]*c[a-z]*$/.test(w))
      if (flagIndex > 0 && words[flagIndex + 1] !== undefined) {
        if (depth >= 3) { hidden = true; out.push(words); continue }
        parseInner(words[flagIndex + 1]!)
        continue
      }
      // No script to read, so it runs whatever arrives on stdin.
      if (words.slice(1).every(w => w.startsWith('-'))) hidden = true
    }
    out.push(words)
  }
  for (const body of nested) parseInner(body)
  return { segments: out, opaque: hidden }
}

// ─── Matching ───────────────────────────────────────────────────────────────

export function ruleMatches(rule: PolicyRule, segment: string[]): boolean {
  if (segment.length < rule.pattern.length) return false
  return rule.pattern.every((token, i) => {
    const word = segment[i]!
    return Array.isArray(token) ? token.includes(word) : token === word
  })
}

const SCOPE_RANK: Record<PolicyScope, number> = { role: 3, project: 2, global: 1 }
const DECISION_RANK: Record<PolicyDecision, number> = { forbidden: 3, prompt: 2, allow: 1 }

// Forbidden wins from any scope: a project or role can tighten the global
// policy but never loosen a forbidden rule. Otherwise the narrowest scope,
// then the longest pattern, then the stricter decision.
function pick(matches: PolicyMatch[]): PolicyMatch | null {
  const forbidden = matches.filter(m => m.rule.decision === 'forbidden')
  const pool = forbidden.length ? forbidden : matches
  return [...pool].sort((a, b) =>
    SCOPE_RANK[b.scope] - SCOPE_RANK[a.scope]
    || b.rule.pattern.length - a.rule.pattern.length
    || DECISION_RANK[b.rule.decision] - DECISION_RANK[a.rule.decision],
  )[0] ?? null
}

export function evaluateCommand(command: string, policy: CommandPolicy): PolicyVerdict {
  const { segments, opaque } = splitCommand(command)
  const picks = segments.map(segment => pick(policy.layers.flatMap(layer =>
    layer.rules.filter(rule => ruleMatches(rule, segment)).map(rule => ({ scope: layer.scope, source: layer.source, rule, segment })),
  )))
  const forbidden = picks.find(p => p?.rule.decision === 'forbidden')
  if (forbidden) return { decision: 'forbidden', match: forbidden, segments, opaque }
  const prompt = picks.find(p => p?.rule.decision === 'prompt')
  if (prompt) return { decision: 'prompt', match: prompt, segments, opaque }
  // Every part of the command must be allowed for the whole to be.
  if (!opaque && segments.length && picks.every(p => p?.rule.decision === 'allow')) {
    return { decision: 'allow', match: picks[0]!, segments, opaque }
  }
  return { decision: null, match: null, segments, opaque }
}

const MAX_EXPANSION = 64

/** Every forbidden rule as concrete argv prefixes, alternatives expanded, for
 *  harnesses that enforce deny rules natively. */
export function forbiddenPrefixes(policy: CommandPolicy): string[][] {
  const out: string[][] = []
  const seen = new Set<string>()
  for (const layer of policy.layers) {
    for (const rule of layer.rules) {
      if (rule.decision !== 'forbidden') continue
      let prefixes: string[][] = [[]]
      for (const token of rule.pattern) {
        const options = Array.isArray(token) ? token : [token]
        prefixes = prefixes.flatMap(prefix => options.map(option => [...prefix, option]))
        if (prefixes.length > MAX_EXPANSION) break
      }
      if (prefixes.length > MAX_EXPANSION) {
        console.warn(`[command-policy] ${layer.source}: forbidden rule expands to more than ${MAX_EXPANSION} commands; enforced only when the harness asks`)
        continue
      }
      for (const prefix of prefixes) {
        const key = JSON.stringify(prefix)
        if (!seen.has(key)) { seen.add(key); out.push(prefix) }
      }
    }
  }
  return out
}

// ─── Validation + loading ───────────────────────────────────────────────────

const DECISIONS = new Set<PolicyDecision>(['allow', 'prompt', 'forbidden'])

function isToken(value: unknown): value is string | string[] {
  if (typeof value === 'string') return value.length > 0
  return Array.isArray(value) && value.length > 0 && value.every(v => typeof v === 'string' && v.length > 0)
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every(v => typeof v === 'string') ? value as string[] : undefined
}

export function validateRule(raw: unknown): PolicyRule | string {
  const value = raw as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return t('errors.policy.notAnObject')
  if (!Array.isArray(value.pattern) || !value.pattern.length || !value.pattern.every(isToken)) {
    return t('errors.policy.badPattern')
  }
  if (!DECISIONS.has(value.decision as PolicyDecision)) return t('errors.policy.badDecision')
  const pattern = (value.pattern as Array<string | string[]>).map((token, i) =>
    // The program is matched by basename, so `/usr/bin/git` rules mean `git`.
    i === 0 ? (Array.isArray(token) ? token.map(v => path.basename(v)) : path.basename(token)) : token)
  const rule: PolicyRule = {
    pattern,
    decision: value.decision as PolicyDecision,
    ...(typeof value.justification === 'string' && value.justification.trim() ? { justification: value.justification.trim() } : {}),
    ...(strings(value.match) ? { match: strings(value.match) } : {}),
    ...(strings(value.notMatch) ? { notMatch: strings(value.notMatch) } : {}),
  }
  for (const example of rule.match ?? []) {
    if (!splitCommand(example).segments.some(segment => ruleMatches(rule, segment))) {
      return t('errors.policy.exampleShouldMatch', { example })
    }
  }
  for (const example of rule.notMatch ?? []) {
    if (splitCommand(example).segments.some(segment => ruleMatches(rule, segment))) {
      return t('errors.policy.exampleShouldNotMatch', { example })
    }
  }
  return rule
}

export function buildLayer(scope: PolicyScope, source: string, raw: unknown, errors: PolicyError[]): PolicyLayer {
  const list = Array.isArray(raw) ? raw : (raw as { rules?: unknown } | null)?.rules
  if (!Array.isArray(list)) {
    errors.push({ scope, source, index: null, message: t('errors.policy.notAList') })
    return { scope, source, rules: [] }
  }
  const rules: PolicyRule[] = []
  list.forEach((entry, index) => {
    const result = validateRule(entry)
    if (typeof result === 'string') errors.push({ scope, source, index, message: result })
    else rules.push(result)
  })
  return { scope, source, rules }
}

async function readLayer(scope: PolicyScope, file: string, errors: PolicyError[]): Promise<PolicyLayer | null> {
  let text: string
  try {
    text = await fs.readFile(file, 'utf8')
  } catch {
    return null
  }
  try {
    return buildLayer(scope, file, JSON.parse(text), errors)
  } catch (error) {
    errors.push({ scope, source: file, index: null, message: error instanceof Error ? error.message : String(error) })
    return null
  }
}

export function globalPolicyPath(): string {
  return path.join(os.homedir(), POLICY_FILE)
}

export function projectPolicyPath(projectPath: string): string {
  return path.join(projectPath, POLICY_FILE)
}

// The role is passed in rather than looked up: roles.ts reaches the harness
// registry, which imports the broker, which imports this module.
export async function loadCommandPolicy(options: {
  projectPath?: string | null
  role?: { path: string; policy?: unknown[] } | null
}): Promise<CommandPolicy> {
  const errors: PolicyError[] = []
  const layers: PolicyLayer[] = []
  const projectPath = options.projectPath && !isGeneralProject(options.projectPath) ? options.projectPath : null
  const global = await readLayer('global', globalPolicyPath(), errors)
  if (global) layers.push(global)
  if (projectPath) {
    const project = await readLayer('project', projectPolicyPath(projectPath), errors)
    if (project) layers.push(project)
  }
  if (options.role?.policy) layers.push(buildLayer('role', options.role.path, options.role.policy, errors))
  for (const error of errors) {
    console.warn(`[command-policy] ${error.source}${error.index != null ? ` rule ${error.index + 1}` : ''}: ${error.message}`)
  }
  return { layers, errors }
}

// ─── Editing ────────────────────────────────────────────────────────────────

export type EditableScope = Exclude<PolicyScope, 'role'>

function policyPathFor(scope: EditableScope, projectPath: string | null | undefined): string {
  if (scope === 'global') return globalPolicyPath()
  if (!projectPath || isGeneralProject(projectPath)) throw new Error(t('errors.policy.projectRequired'))
  return projectPolicyPath(projectPath)
}

export async function readPolicyFile(scope: EditableScope, projectPath?: string | null): Promise<PolicyFileState> {
  const file = policyPathFor(scope, projectPath)
  const errors: PolicyError[] = []
  const layer = await readLayer(scope, file, errors)
  return {
    scope,
    path: file,
    exists: layer !== null || errors.length > 0,
    rules: layer?.rules ?? [],
    errors: errors.map(({ index, message }) => ({ index, message })),
  }
}

/** Replaces the file's rules. Every rule must validate; nothing is written otherwise. */
let policyChanged: (() => Promise<void>) | null = null

/** Lets running sessions reload before a policy write resolves. */
export function setPolicyChangeHandler(handler: () => Promise<void>): void {
  policyChanged = handler
}

export async function notifyPolicyChanged(): Promise<void> {
  await policyChanged?.().catch(() => {})
}

export async function writePolicyFile(scope: EditableScope, projectPath: string | null | undefined, rules: unknown[]): Promise<PolicyFileState> {
  const file = policyPathFor(scope, projectPath)
  const valid: PolicyRule[] = []
  rules.forEach((raw, index) => {
    const result = validateRule(raw)
    if (typeof result === 'string') throw new Error(t('errors.policy.ruleInvalid', { index: index + 1, message: result }))
    valid.push(result)
  })
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, `${JSON.stringify({ rules: valid }, null, 2)}\n`, 'utf8')
  await notifyPolicyChanged()
  return readPolicyFile(scope, projectPath)
}

export async function addPolicyRule(scope: EditableScope, projectPath: string | null | undefined, rule: unknown): Promise<PolicyFileState> {
  const current = await readPolicyFile(scope, projectPath)
  // Rewriting from the parsed rules would silently drop the ones that failed.
  if (current.errors.length) throw new Error(t('errors.policy.fileHasErrors', { file: current.path }))
  return writePolicyFile(scope, projectPath, [...current.rules, rule])
}

export function toTestResult(verdict: PolicyVerdict, policy: CommandPolicy): PolicyTestResult {
  return {
    decision: verdict.decision,
    match: verdict.match ? { scope: verdict.match.scope, source: verdict.match.source, rule: verdict.match.rule } : null,
    segments: verdict.segments,
    opaque: verdict.opaque,
    errors: policy.errors.map(({ scope, source, index, message }) => ({ scope, source, index, message })),
  }
}
