import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other']
const PLUGINS = ['github', 'jira']
const problems = []

function placeholders(text) {
  return [...text.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map(match => match[1]).sort().join(',')
}

for (const plugin of PLUGINS) {
  const root = path.join('plugins', plugin, 'l10n')
  const source = JSON.parse(readFileSync(path.join(root, 'en.json'), 'utf8'))
  for (const file of readdirSync(root).filter(name => name.endsWith('.json') && name !== 'en.json')) {
    const locale = file.slice(0, -5)
    const catalog = JSON.parse(readFileSync(path.join(root, file), 'utf8'))
    const categories = CATEGORIES.filter(category => new Intl.PluralRules(locale).resolvedOptions().pluralCategories.includes(category))
    if (!locale.includes('-')) {
      for (const key of Object.keys(source)) if (!(key in catalog)) problems.push(`${plugin}/${locale}: missing ${key}`)
    }
    for (const [key, message] of Object.entries(catalog)) {
      const english = source[key]
      if (english === undefined) {
        problems.push(`${plugin}/${locale}: unknown ${key}`)
        continue
      }
      if (typeof english === 'string') {
        if (typeof message !== 'string' || placeholders(message) !== placeholders(english)) {
          problems.push(`${plugin}/${locale}: invalid ${key}`)
        }
      } else if (!message || typeof message !== 'object' || Array.isArray(message)) {
        problems.push(`${plugin}/${locale}: invalid plural ${key}`)
      } else {
        for (const category of categories) {
          if (typeof message[category] !== 'string' || placeholders(message[category]) !== placeholders(english[category] ?? english.other)) {
            problems.push(`${plugin}/${locale}: invalid ${key}.${category}`)
          }
        }
      }
      if (JSON.stringify(message).match(/ZXQ|ЗXQ|ЗХQ/)) problems.push(`${plugin}/${locale}: draft token in ${key}`)
    }
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
}
