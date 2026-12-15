const TOKEN_VARIABLE = 'AGENTKEEPER_TOKEN'

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

export interface SetupCommandInput {
  url: string
  token: string
  /** PEM file to trust when the endpoint uses the self-signed certificate. */
  certificatePath?: string | null
}

export function claudeSetupCommand({ url, token, certificatePath }: SetupCommandInput): string {
  const add = `claude mcp add --transport http agentkeeper ${url} --header "Authorization: Bearer ${token}"` // i18n-ignore: shell command
  return certificatePath ? `export NODE_EXTRA_CA_CERTS=${shellQuote(certificatePath)}\n${add}` : add // i18n-ignore: shell command
}

export function codexSetupCommand({ url, token, certificatePath }: SetupCommandInput): string {
  return [
    ...(certificatePath ? [`export CODEX_CA_CERTIFICATE=${shellQuote(certificatePath)}`] : []), // i18n-ignore: shell command
    `export ${TOKEN_VARIABLE}=${token}`, // i18n-ignore: shell command
    `codex mcp add agentkeeper --url ${url} --bearer-token-env-var ${TOKEN_VARIABLE}`, // i18n-ignore: shell command
  ].join('\n')
}

/** Read by the iOS app's pairing scanner (PairingLink.swift). */
export function pairingLink(input: { url: string; token: string; fingerprint: string | null }): string {
  const params = new URLSearchParams({ url: input.url, token: input.token })
  if (input.fingerprint) params.set('fp', input.fingerprint)
  // iOS URL parsing keeps `+` literal, so spaces must not be encoded as one.
  return `agentkeeper://pair?${params.toString().replaceAll('+', '%20')}`
}

export function formatFingerprint(fingerprint: string): string {
  return fingerprint.toUpperCase().match(/.{1,2}/g)?.join(':') ?? ''
}
