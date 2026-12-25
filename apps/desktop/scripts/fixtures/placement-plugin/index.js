// Fixture backend for plugin-placement-e2e.cjs: reports what it can reach
// from wherever it runs. %ID% is replaced when the package is built.
var AgentKeeperPluginModule = { default: {
  async activate(ctx) {
    const id = '%ID%'
    const attempt = async (run) => { try { return await run() } catch (error) { return `refused: ${error.message}` } }
    ctx.commands.register({ id: `${id}.report`, label: 'Report', handler: async () => ({
      placement: ctx.placement,
      language: ctx.locale.language,
      user: (await ctx.process.execFile('id', ['-un'])).stdout.trim(),
      host: (await ctx.process.execFile('hostname')).stdout.trim(),
      projects: (await ctx.projects.list()).map((project) => project.path),
      secret: await ctx.secrets.get('token'),
      undeclaredNetwork: await attempt(() => ctx.fetch('https://example.com/').then(() => 'reached')),
      nodeAccess: typeof process === 'undefined' || !process.versions ? 'none' : 'process',
    }) })
    ctx.commands.register({ id: `${id}.remember`, label: 'Remember', handler: (args) => ctx.secrets.set('token', args.token) })
    // Enough to recognize a secret without returning it.
    ctx.commands.register({ id: `${id}.holds`, label: 'Holds', handler: async () => {
      const token = await ctx.secrets.get('token')
      return { length: token ? token.length : 0, tail: token ? token.slice(-3) : '', url: await ctx.storage.get('url'), inConfig: 'token' in ctx.config }
    } })
    ctx.workItems.register({
      id,
      label: id,
      list: async () => [{ id: '1', source: id, externalRef: `${id}-1`, title: `From the ${ctx.placement}`, body: '', status: 'open', links: [] }],
      get: async (itemId) => ({ id: itemId, source: id, externalRef: `${id}-${itemId}`, title: `From the ${ctx.placement}`, body: '', status: 'open', links: [] }),
    })
    ctx.ui.contribute('session.detail.tabs', { id: `${id}-tab`, label: id, view: 'main' })
  },
} }
