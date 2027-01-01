import path from 'node:path'
import { registerSecret } from './remote/redact'
import { runtimePaths } from './runtime/environment'
import { FileSecretsBackend } from './secrets-file'

const SERVICE = 'orchestral-ai'
const HARNESS_PREFIX = 'harness:'

export interface SecretsBackend {
  get(account: string): Promise<string | null>
  set(account: string, value: string): Promise<void>
  delete(account: string): Promise<void>
  accounts(): Promise<string[]>
}

export type SecretsBackendKind = 'keychain' | 'encrypted-file'

/** Forces a backend; `file` is how a headless server avoids probing a keyring it lacks. */
export const SECRETS_BACKEND_ENV = 'AGENTKEEPER_SECRETS_BACKEND'

type Keytar = typeof import('keytar')

// keytar is loaded lazily: on a server without libsecret its native module
// cannot even be loaded, and that must not take the runtime down.
let keytarModule: Promise<Keytar | null> | null = null

function loadKeytar(): Promise<Keytar | null> {
  keytarModule ??= openKeytar()
  return keytarModule
}

async function openKeytar(): Promise<Keytar | null> {
  try {
    const loaded = await import('keytar') as Keytar & { default?: Keytar }
    const keytar = loaded.default ?? loaded
    // Linux needs a Secret Service on the session bus; a headless login has none.
    if (process.platform === 'linux') await keytar.findCredentials(SERVICE)
    return keytar
  } catch (error) {
    console.warn('[secrets] the OS keychain is not usable; using the encrypted secrets file:', error instanceof Error ? error.message : error)
    return null
  }
}

function keytarBackend(keytar: Keytar): SecretsBackend {
  return {
    get: (account) => keytar.getPassword(SERVICE, account),
    set: (account, value) => keytar.setPassword(SERVICE, account, value),
    async delete(account) {
      await keytar.deletePassword(SERVICE, account)
    },
    async accounts() {
      return (await keytar.findCredentials(SERVICE)).map((entry) => entry.account)
    },
  }
}

let selected: Promise<{ kind: SecretsBackendKind; backend: SecretsBackend }> | null = null

function fileBackend(): FileSecretsBackend {
  return new FileSecretsBackend({ dir: path.join(runtimePaths().userData, 'runtime') })
}

async function select(): Promise<{ kind: SecretsBackendKind; backend: SecretsBackend }> {
  const forced = process.env[SECRETS_BACKEND_ENV]
  if (forced !== 'file') {
    const keytar = await loadKeytar()
    if (keytar) return { kind: 'keychain', backend: keytarBackend(keytar) }
    if (forced === 'keytar') throw new Error('AGENTKEEPER_SECRETS_BACKEND=keytar, but the OS keychain is not usable') // i18n-ignore: startup misconfiguration
  }
  return { kind: 'encrypted-file', backend: fileBackend() }
}

function current(): Promise<{ kind: SecretsBackendKind; backend: SecretsBackend }> {
  selected ??= select()
  return selected
}

export async function secretsBackendKind(): Promise<SecretsBackendKind> {
  return (await current()).kind
}

const backend: SecretsBackend = {
  get: async (account) => (await current()).backend.get(account),
  set: async (account, value) => (await current()).backend.set(account, value),
  delete: async (account) => (await current()).backend.delete(account),
  accounts: async () => (await current()).backend.accounts(),
}

export const SECRET_KEYS = {
  anthropicApiKey: 'anthropic-api-key',
  /** Private key and certificate of the self-signed remote-access identity. */
  remoteTlsIdentity: 'remote-tls-identity',
  /** The relay's link, and the seed of this runtime's name there. */
  remoteRelay: 'remote-relay',
} as const

export type SecretKey = `voice:${string}` | (typeof SECRET_KEYS)[keyof typeof SECRET_KEYS]

// Any value this process has handled could end up in a log line or tool result
// served to a remote client, so each one is masked by its exact text.
async function readSecret(account: string): Promise<string | null> {
  const value = await backend.get(account)
  registerSecret(value)
  return value
}

async function writeSecret(account: string, value: string): Promise<void> {
  registerSecret(value)
  await backend.set(account, value)
}

export const secrets = {
  async get(key: SecretKey): Promise<string | null> {
    return readSecret(key)
  },
  async set(key: SecretKey, value: string): Promise<void> {
    await writeSecret(key, value)
  },
  async has(key: SecretKey): Promise<boolean> {
    const v = await readSecret(key)
    return v !== null && v.length > 0
  },
  async delete(key: SecretKey): Promise<void> {
    await backend.delete(key)
  },
}

export const harnessSecrets = {
  get(harnessId: string, fieldId: string): Promise<string | null> {
    return readSecret(`${HARNESS_PREFIX}${harnessId}:${fieldId}`)
  },
  set(harnessId: string, fieldId: string, value: string): Promise<void> {
    return writeSecret(`${HARNESS_PREFIX}${harnessId}:${fieldId}`, value)
  },
  async has(harnessId: string, fieldId: string): Promise<boolean> {
    return Boolean(await this.get(harnessId, fieldId))
  },
  async delete(harnessId: string, fieldId: string): Promise<void> {
    await backend.delete(`${HARNESS_PREFIX}${harnessId}:${fieldId}`)
  },
  async deleteAll(): Promise<void> {
    const accounts = await backend.accounts()
    await Promise.all(accounts
      .filter((account) => account.startsWith(HARNESS_PREFIX))
      .map((account) => backend.delete(account)))
  },
}

export type ClaudeAuthResolution =
  | { type: 'api-key'; key: string }
  | { type: 'cli' }

/**
 * Determine which auth path to use for a Claude invocation.
 * Console users get a direct SDK call with their keychain key.
 * Pro/Max users get the subprocess path which picks up `claude login`.
 */
export async function resolveClaudeAuth(): Promise<ClaudeAuthResolution> {
  const key = await secrets.get(SECRET_KEYS.anthropicApiKey)
  if (key) return { type: 'api-key', key }
  return { type: 'cli' }
}

export interface PluginSecrets {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
  /** Removes everything stored for the plugin, so its ID can be reused safely. */
  clear(): Promise<void>
  /** Moves values from the plugin's own keychain service, used before plugins shared this backend. */
  adoptLegacy(): Promise<void>
}

const PLUGIN_PREFIX = 'plugin:'
const legacyPluginService = (pluginId: string): string => `agentkeeper:${pluginId}`

async function legacyKeytar(): Promise<Keytar | null> {
  // `file` is set where probing a keyring is unwanted; nothing was ever stored there.
  return process.env[SECRETS_BACKEND_ENV] === 'file' ? null : loadKeytar()
}

export function createPluginSecrets(pluginId: string): PluginSecrets {
  const prefix = `${PLUGIN_PREFIX}${pluginId}:`
  return {
    async get(key) {
      return (await readSecret(`${prefix}${key}`)) ?? undefined
    },
    async set(key, value) {
      await writeSecret(`${prefix}${key}`, value)
    },
    async delete(key) {
      await backend.delete(`${prefix}${key}`)
    },
    async clear() {
      const accounts = await backend.accounts()
      await Promise.all(accounts.filter((account) => account.startsWith(prefix)).map((account) => backend.delete(account)))
      const keytar = await legacyKeytar()
      if (!keytar) return
      const service = legacyPluginService(pluginId)
      await Promise.all((await keytar.findCredentials(service)).map(({ account }) => keytar.deletePassword(service, account)))
    },
    async adoptLegacy() {
      const keytar = await legacyKeytar()
      if (!keytar) return
      const service = legacyPluginService(pluginId)
      // The old entry was the live one until now, so it wins over anything an
      // even older version left under the new name. It goes only once the copy
      // reads back.
      for (const { account, password } of await keytar.findCredentials(service)) {
        await writeSecret(`${prefix}${account}`, password)
        if (await backend.get(`${prefix}${account}`) !== password) throw new Error(`Could not move the stored credential "${account}" of plugin ${pluginId}`) // i18n-ignore: logged, not shown
        await keytar.deletePassword(service, account)
      }
    },
  }
}
