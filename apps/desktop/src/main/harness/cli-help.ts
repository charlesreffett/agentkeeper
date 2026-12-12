/** Choices a CLI's `--help` lists for `flag`, in either common format:
 *  commander's `(choices: "a", "b")` or clap's `[possible values: a, b]`.
 *  Help text wraps, so the search spans until the next option line. */
export function cliFlagChoices(help: string, flag: string): string[] {
  const start = help.search(new RegExp(`(^|[\\s,])${flag.replace(/[-]/g, '\\-')}[\\s=<]`, 'm'))
  if (start < 0) return []
  const rest = help.slice(start + 1)
  const nextOption = rest.search(/\n\s*-{1,2}[a-zA-Z]/)
  const block = (nextOption < 0 ? rest : rest.slice(0, nextOption)).replace(/\s+/g, ' ')
  const commander = /\(choices: ([^)]*)\)/.exec(block)
  if (commander) return [...commander[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!)
  const clap = /\[possible values: ([^\]]*)\]/.exec(block)
  if (clap) return clap[1]!.split(',').map((v) => v.trim()).filter(Boolean)
  return []
}
