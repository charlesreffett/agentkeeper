import { t } from './l10n.js'
import type { PluginContext } from '@agentkeeper/sdk'

export type AccountSettings = { mode: 'tokens' | 'ghx'; rules: Record<string, string>; ghxPath?: string }
export const defaultSettings: AccountSettings = { mode: 'tokens', rules: {} }

export function matchingAccount(rules: Record<string, string>, repo: string): string | undefined {
  const normalized = new Map(Object.entries(rules).map(([key, value]) => [key.toLowerCase(), value]))
  const slug = repo.toLowerCase()
  return normalized.get(slug) ?? normalized.get(slug.split('/')[0]!) ?? normalized.get('*')
}

export function validateSettings(value: AccountSettings): AccountSettings {
  if (!value || !['tokens', 'ghx'].includes(value.mode) || !value.rules || typeof value.rules !== 'object' || Array.isArray(value.rules)) throw new Error(t('accounts.invalidSettings'))
  const rules: Record<string, string> = Object.create(null)
  for (const [pattern, account] of Object.entries(value.rules)) {
    if (!/^(\*|[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)$/.test(pattern) || typeof account !== 'string' || !/^[A-Za-z0-9-]+$/.test(account)) throw new Error(t('accounts.invalidRule'))
    rules[pattern.toLowerCase()] = account
  }
  if (value.ghxPath !== undefined && (typeof value.ghxPath !== 'string' || !value.ghxPath.trim() || /[\0\r\n]/.test(value.ghxPath))) throw new Error(t('accounts.invalidPath'))
  return { mode: value.mode, rules, ghxPath: value.ghxPath }
}

let credentialQueue: Promise<unknown> = Promise.resolve()

export async function resolveCredential(ctx: PluginContext, repo: string): Promise<string> {
  const settings = await ctx.storage.get<AccountSettings>('accounts') ?? defaultSettings
  if (settings.mode === 'ghx') {
    if (!repo) throw new Error(t('accounts.selectRepo'))
    const operation = credentialQueue.then(async () => {
      const result = await ctx.process.execFile(settings.ghxPath ?? 'gh', ['account', 'which', '--for', repo, '--json'], { timeoutMs: 15000 })
      const { account } = JSON.parse(result.stdout) as { account?: string }
      if (!account || !/^[A-Za-z0-9-]+$/.test(account)) throw new Error(t('accounts.noAccount'))
      const token = await ctx.process.execFile(settings.ghxPath ?? 'gh', ['auth', 'token', '--hostname', 'github.com', '--user', account], { timeoutMs: 15000 })
      if (!token.stdout.trim()) throw new Error(t('accounts.noToken'))
      return token.stdout.trim()
    })
    credentialQueue = operation.catch(() => undefined)
    return operation
  }
  const account = matchingAccount(settings.rules, repo)
  const token = await ctx.secrets.get(account ? `account:${account.toLowerCase()}` : 'accessToken')
  if (!token) throw new Error(account ? t('accounts.missingToken', { account }) : t('accounts.noDefault'))
  return token
}
