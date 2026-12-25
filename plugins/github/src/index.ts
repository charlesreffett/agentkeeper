import { defaultSettings, resolveCredential, validateSettings, type AccountSettings } from './accounts.js'
import type { Plugin, PluginContext } from '@agentkeeper/sdk'
import {
  addComment,
  configureGitHubApi,
  createPR,
  getPR,
  getPRChecks,
  getPRComments,
  getPRDiff,
  listPRs,
  mergePR,
  submitReview,
  testConnectionWith,
} from './github-cli.js'
import { createPullRequestProvider } from './pull-request-provider.js'
import { GitHubWorkItemProvider } from './github-provider.js'
import { setLocale, t } from './l10n.js'

type GitHubProject = { projectPath: string; projectName: string; repo: string }

let cancelPolling: (() => void) | null = null
let pluginCtx: PluginContext | null = null
let activeSource: GitHubWorkItemProvider | null = null
let knownRepos = new Set<string>()
const seenMerged = new Set<string>()
let mergedPrimed = false

async function refreshMergedPullRequests(ctx: PluginContext): Promise<void> {
  const rows = await Promise.allSettled([...knownRepos].map(async (repo) => listPRs(repo, { state: 'merged' })))
  for (const row of rows) {
    if (row.status !== 'fulfilled') continue
    for (const pr of row.value) {
      const key = `${pr.repo}#${pr.number}`
      if (seenMerged.has(key)) continue
      seenMerged.add(key)
      if (mergedPrimed) ctx.events.emit('pullRequest.merged', {
        repo: pr.repo, number: pr.number, headBranch: pr.headRef, baseBranch: pr.baseRef, headSha: pr.headSha,
      })
    }
  }
  if (rows.some((row) => row.status === 'fulfilled')) mergedPrimed = true
}

async function listGitHubProjects(ctx: PluginContext): Promise<GitHubProject[]> {
  const projects = await ctx.projects.list()
  const entries = projects.flatMap((project) => project.remotes
    .filter((remote) => remote.provider === 'github' && remote.repository)
    .map((remote) => ({ projectPath: project.path, projectName: project.name, repo: remote.repository! })))
  const unique = entries.filter((entry, index) => entries.findIndex((candidate) => candidate.repo === entry.repo) === index)
  knownRepos = new Set(unique.map((entry) => entry.repo))
  return unique
}

async function restartWorkItems(ctx: PluginContext): Promise<void> {
  cancelPolling?.()
  cancelPolling = null
  ctx.workItems.unregister('github')
  const repos = (await listGitHubProjects(ctx)).map((project) => project.repo)
  if (!repos.length) {
    activeSource = null
    ctx.logger.info('github plugin active (no GitHub projects registered)')
    return
  }
  const source = new GitHubWorkItemProvider(repos)
  activeSource = source
  ctx.workItems.register(source)
  await refreshMergedPullRequests(ctx)
  cancelPolling = ctx.background.every(5 * 60 * 1000, async () => {
    await source.refresh()
    await refreshMergedPullRequests(ctx)
  })
  ctx.logger.info(`github plugin active (${repos.length} project repositories)`)
}

function requireRepo(repo: unknown): string {
  if (typeof repo !== 'string' || !knownRepos.has(repo)) throw new Error(t('error.selectProject'))
  return repo
}

const githubPlugin: Plugin = {
  async activate(ctx) {
    pluginCtx = ctx
    setLocale(ctx.locale)
    ctx.onLocaleChanged((locale) => {
      setLocale(locale)
      void activeSource?.refresh()
    })
    const configure = () => configureGitHubApi(ctx.fetch, undefined, (repo) => resolveCredential(ctx, repo))
    configure()
    const { provider, opened } = createPullRequestProvider(ctx, requireRepo)
    for (const [method, handler] of Object.entries(provider)) {
      ctx.commands.register({
        id: `github.pullRequestProvider.${method}`,
        label: `GitHub pull request ${method}`,
        handler: handler as (args: unknown) => Promise<unknown>,
      })
    }
    ctx.commands.register({ id: 'github.accounts.get', label: 'Get GitHub account routing', handler: async () => await ctx.storage.get<AccountSettings>('accounts') ?? defaultSettings })
    ctx.commands.register({ id: 'github.accounts.save', label: 'Save GitHub account routing', handler: async (args) => {
      await ctx.storage.set('accounts', validateSettings(args as AccountSettings))
      configure()
      await restartWorkItems(ctx)
    } })
    ctx.commands.register({ id: 'github.accounts.token', label: 'Save GitHub account token', handler: async (args) => {
      const { account, token } = args as { account: string; token: string }
      if (typeof account !== 'string' || !/^[A-Za-z0-9-]+$/.test(account) || typeof token !== 'string') throw new Error(t('accounts.invalidAccount'))
      const user = await testConnectionWith(ctx.fetch, token)
      if (user.login.toLowerCase() !== account.toLowerCase()) throw new Error(t('accounts.wrongAccount'))
      await ctx.secrets.set(`account:${account.toLowerCase()}`, token.trim())
      return { login: user.login }
    } })
    ctx.commands.register({ id: 'github.accounts.removeToken', label: 'Remove GitHub account token', handler: async (args) => {
      const account = (args as { account: string }).account
      if (typeof account !== 'string' || !/^[A-Za-z0-9-]+$/.test(account)) throw new Error(t('accounts.invalidAccount'))
      await ctx.secrets.delete(`account:${account.toLowerCase()}`)
    } })
    ctx.commands.register({ id: 'github.accounts.resolve', label: 'Test repository account', handler: async (args) => {
      const repo = requireRepo((args as { repo: string }).repo)
      return testConnectionWith(ctx.fetch, await resolveCredential(ctx, repo))
    } })
    ctx.commands.register({ id: 'github.settings.get', label: 'Get GitHub connection settings', handler: async () => ({ connected: Boolean(await ctx.secrets.get('accessToken')) }) })
    ctx.commands.register({ id: 'github.settings.test', label: 'Test GitHub access token', handler: async (args) => {
      const entered = String((args as { token?: unknown })?.token ?? '').trim()
      const token = entered || (await ctx.secrets.get('accessToken') ?? '')
      return testConnectionWith(ctx.fetch, token)
    } })
    ctx.commands.register({ id: 'github.settings.save', label: 'Save GitHub access token', handler: async (args) => {
      const token = String((args as { token?: unknown })?.token ?? '').trim()
      if (!token) throw new Error(t('error.tokenRequired'))
      await ctx.secrets.set('accessToken', token)
      configure()
      await restartWorkItems(ctx)
      ctx.events.emit('plugin.healthy', { pluginId: 'github' })
      return { connected: true }
    } })
    ctx.commands.register({ id: 'github.settings.removeToken', label: 'Remove saved GitHub token', handler: async () => {
      await ctx.secrets.delete('accessToken')
      configure()
      await restartWorkItems(ctx)
    } })
    ctx.events.on('settings.changed', async ({ pluginId }) => {
      if (pluginId === 'github') await restartWorkItems(ctx)
    })
    ctx.commands.register({
      id: 'github.projects.list',
      label: 'List AgentKeeper projects with GitHub repositories',
      handler: () => listGitHubProjects(ctx),
    })
    ctx.commands.register({
      id: 'github.pulls.list',
      label: 'List GitHub pull requests',
      handler: (args) => {
        const input = (args ?? {}) as Parameters<typeof listPRs>[1] & { repo?: string }
        return listPRs(requireRepo(input.repo), input)
      },
    })
    ctx.commands.register({ id: 'github.pulls.get', label: 'Get GitHub pull request', handler: (args) => { const input = args as { repo?: string; number: number }; return getPR(requireRepo(input.repo), input.number) } })
    ctx.commands.register({ id: 'github.pulls.diff', label: 'Get GitHub pull request diff', handler: (args) => { const input = args as { repo?: string; number: number }; return getPRDiff(requireRepo(input.repo), input.number) } })
    ctx.commands.register({ id: 'github.pulls.checks', label: 'Get GitHub pull request checks', handler: (args) => { const input = args as { repo?: string; number: number }; return getPRChecks(requireRepo(input.repo), input.number) } })
    ctx.commands.register({ id: 'github.pulls.comments', label: 'Get GitHub pull request comments', handler: (args) => { const input = args as { repo?: string; number: number }; return getPRComments(requireRepo(input.repo), input.number) } })
    ctx.commands.register({ id: 'github.pulls.comment', label: 'Comment on GitHub pull request', handler: (args) => { const input = args as { repo?: string; number: number; body: string }; return addComment(requireRepo(input.repo), input.number, input.body) } })
    ctx.commands.register({ id: 'github.pulls.review', label: 'Review GitHub pull request', handler: (args) => { const input = args as Parameters<typeof submitReview> extends [string, number, infer E, string] ? { repo?: string; number: number; event: E; body: string } : never; return submitReview(requireRepo(input.repo), input.number, input.event, input.body) } })
    ctx.commands.register({ id: 'github.pulls.merge', label: 'Merge GitHub pull request', handler: async (args) => {
      const input = args as Parameters<typeof mergePR> extends [string, number, infer M] ? { repo?: string; number: number; method: M } : never
      const repo = requireRepo(input.repo)
      const pr = await getPR(repo, input.number)
      await mergePR(repo, input.number, input.method)
      seenMerged.add(`${repo}#${input.number}`)
      ctx.events.emit('pullRequest.merged', { repo, number: input.number, headBranch: pr.headRef, baseBranch: pr.baseRef, headSha: pr.headSha })
    } })
    ctx.commands.register({ id: 'github.pulls.create', label: 'Create GitHub pull request', handler: async (args) => {
      const input = args as Parameters<typeof createPR>[1] & { repo?: string }
      const pr = await createPR(requireRepo(input.repo), input)
      opened({ repo: pr.repo, number: pr.number, headBranch: pr.headRef, baseBranch: pr.baseRef, headSha: pr.headSha })
      return pr
    } })
    ctx.commands.register({ id: 'github.workItems.get', label: 'Get GitHub issue', handler: (args) => activeSource?.get(String((args as { itemId?: unknown })?.itemId ?? '')) })

    await restartWorkItems(ctx)
  },

  async deactivate() {
    cancelPolling?.()
    cancelPolling = null
    pluginCtx?.workItems.unregister('github')
    activeSource = null
    knownRepos.clear()
    seenMerged.clear()
    mergedPrimed = false
    pluginCtx = null
  },
}

export default githubPlugin
