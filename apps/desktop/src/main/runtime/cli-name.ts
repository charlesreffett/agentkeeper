/** Hints repeat the name somebody typed: the short one may not be linked on every machine. */
export const cliName = (env: NodeJS.ProcessEnv = process.env): 'ak' | 'agentkeeperd' => (env['AGENTKEEPERD_NAME'] === 'ak' ? 'ak' : 'agentkeeperd')

export const CLI = cliName()
