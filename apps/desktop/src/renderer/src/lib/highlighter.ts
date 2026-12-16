import { bundledLanguages, createHighlighter, type BundledLanguage, type GrammarState, type Highlighter } from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { createCssVariablesTheme } from 'shiki/core'

export interface Token { content: string; color?: string }

const CHUNK_LINES = 200
const theme = createCssVariablesTheme({ name: 'agentkeeper-code', variablePrefix: '--shiki-', fontStyle: true })
let highlighter: Promise<Highlighter> | null = null

function languageOf(file: string): BundledLanguage | null {
  const name = file.slice(file.lastIndexOf('/') + 1).toLowerCase()
  const language = name.slice(name.lastIndexOf('.') + 1)
  return Object.hasOwn(bundledLanguages, language) ? language as BundledLanguage : null
}

/** Yields each line's tokens in order, a chunk at a time. Tokenizing is synchronous,
 *  so the app gets to paint between chunks. Yields nothing for unknown languages. */
export async function* highlightLines(lines: readonly string[], file: string): AsyncGenerator<Token[][]> {
  const lang = languageOf(file)
  if (!lang) return
  // The renderer's CSP blocks the default WASM engine.
  highlighter ??= createHighlighter({ themes: [theme], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) })
  const shiki = await highlighter
  await shiki.loadLanguage(lang)
  let grammarState: GrammarState | undefined
  for (let start = 0; start < lines.length; start += CHUNK_LINES) {
    const result = shiki.codeToTokens(lines.slice(start, start + CHUNK_LINES).join('\n'), { lang, theme: theme.name!, grammarState, tokenizeMaxLineLength: 1000 })
    grammarState = result.grammarState
    yield result.tokens
    await new Promise((resolve) => setTimeout(resolve))
  }
}
