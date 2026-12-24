// `*` matches everything, `session.*` matches a topic family, anything else
// must match exactly.
export function matchesTopic(patterns: readonly string[], topic: string): boolean {
  for (const pattern of patterns) {
    if (pattern === '*' || pattern === topic) return true
    if (pattern.endsWith('.*') && topic.startsWith(pattern.slice(0, -1))) return true
  }
  return false
}
