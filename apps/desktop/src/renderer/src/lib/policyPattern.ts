import type { PolicyRule } from '@shared/ipc-contract'

// Editing format: argv tokens separated by spaces, alternatives for one
// position separated by `|`, e.g. `git push --force|-f`.
export function patternToText(pattern: PolicyRule['pattern']): string {
  return pattern.map(token => Array.isArray(token) ? token.join('|') : token).join(' ')
}

export function textToPattern(text: string): PolicyRule['pattern'] {
  return text.trim().split(/\s+/).filter(Boolean).map(word => {
    const options = word.split('|').filter(Boolean)
    return options.length > 1 ? options : options[0] ?? word
  })
}

/** Leading words of a command for an "always allow" rule. Stops at the first
 *  flag or path-like argument so the rule covers the subcommand rather than
 *  this exact invocation. Compound or substituted commands get none. */
const SHELL_WRAPPER = /^(?:\S*\/)?(?:ba|z|da|k)?sh\s+-[a-z]*c[a-z]*\s+(['"])([\s\S]*)\1\s*$/

const UNSUGGESTED = new Set(['browser_eval', 'sudo', 'doas', 'env', 'eval', 'exec', 'xargs', 'command', 'nohup', 'time', 'timeout', 'nice', 'builtin', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])

export function suggestPrefix(command: string, maxWords = 2): string[] {
  // Codex runs everything as `bash -lc '<command>'`; suggest for the inner command.
  const wrapped = command.trim().match(SHELL_WRAPPER)
  if (wrapped) return suggestPrefix(wrapped[2]!, maxWords)
  // Evaluation strips assignments and matches the program's basename, so the
  // rule has to be written the same way to ever match.
  const words = command.trim().split(/\s+/).filter(Boolean)
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words.shift()
  if (words[0]) words[0] = words[0].replace(/^.*\//, '')
  if (words.some(word => /[&|;<>()`]|\$\(/.test(word))) return []
  // A one-click rule must not allow whatever runs under a privilege or exec wrapper.
  if (UNSUGGESTED.has(words[0] ?? '')) return []
  const prefix: string[] = []
  for (const word of words) {
    if (word.startsWith('-') || (prefix.length > 0 && /[/\\.=]/.test(word))) break
    prefix.push(word)
    if (prefix.length >= maxWords) break
  }
  return prefix
}
