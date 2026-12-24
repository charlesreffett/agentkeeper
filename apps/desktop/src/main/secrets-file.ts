import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from './atomic-file'

export const SECRETS_KEY_ENV = 'AGENTKEEPER_SECRETS_KEY_FILE'
/** systemd `LoadCredential=agentkeeper-secrets-key:...` lands in $CREDENTIALS_DIRECTORY. */
export const SECRETS_CREDENTIAL = 'agentkeeper-secrets-key'

interface Entry { iv: string; tag: string; data: string }
interface Vault { version: 1; entries: Record<string, Entry> }

export class InsecureKeyFileError extends Error {
  override name = 'InsecureKeyFileError'
}

function checkPrivate(file: string): void {
  if (process.platform === 'win32') return
  const stat = fs.statSync(file)
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid() && stat.uid !== 0) {
    throw new InsecureKeyFileError(`Secrets key ${file} is owned by uid ${stat.uid}, not the current user`) // i18n-ignore: operator-facing startup error
  }
  if ((stat.mode & 0o077) !== 0) throw new InsecureKeyFileError(`Secrets key ${file} is readable by other users; run chmod 600 on it`) // i18n-ignore: operator-facing startup error
}

function parseKey(text: string, file: string): Buffer {
  const trimmed = text.trim()
  const key = /^[0-9a-f]{64}$/i.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64')
  if (key.length !== 32) throw new InsecureKeyFileError(`Secrets key ${file} must hold 32 bytes (64 hex characters)`) // i18n-ignore: operator-facing startup error
  return key
}

export interface FileSecretsLocation {
  /** 0700 directory for the vault and the generated key. */
  dir: string
  env?: NodeJS.ProcessEnv
}

/** Where the key comes from, strongest first: an explicit key file, a systemd credential, a generated 0600 file. */
export function resolveKeyFile(location: FileSecretsLocation): { file: string; generated: boolean } {
  const env = location.env ?? process.env
  if (env[SECRETS_KEY_ENV]) return { file: env[SECRETS_KEY_ENV]!, generated: false }
  if (env['CREDENTIALS_DIRECTORY']) {
    const credential = path.join(env['CREDENTIALS_DIRECTORY'], SECRETS_CREDENTIAL)
    if (fs.existsSync(credential)) return { file: credential, generated: false }
  }
  return { file: path.join(location.dir, 'secrets.key'), generated: true }
}

/**
 * Secrets for machines without a usable keychain: AES-256-GCM, one IV per
 * value, the account name bound as associated data. Values never touch disk
 * in plaintext.
 */
export class FileSecretsBackend {
  private key: Buffer | null = null
  readonly vaultFile: string

  constructor(private readonly location: FileSecretsLocation) {
    this.vaultFile = path.join(location.dir, 'secrets.enc.json')
  }

  get keySource(): string {
    return resolveKeyFile(this.location).file
  }

  private loadKey(): Buffer {
    if (this.key) return this.key
    const { file, generated } = resolveKeyFile(this.location)
    if (generated && !fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
      try {
        fs.writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    checkPrivate(file)
    this.key = parseKey(fs.readFileSync(file, 'utf8'), file)
    return this.key
  }

  private read(): Vault {
    try {
      const vault = JSON.parse(fs.readFileSync(this.vaultFile, 'utf8')) as Vault
      return vault?.version === 1 && vault.entries ? vault : { version: 1, entries: {} }
    } catch {
      return { version: 1, entries: {} }
    }
  }

  private write(vault: Vault): void {
    fs.mkdirSync(this.location.dir, { recursive: true, mode: 0o700 })
    writeFileAtomic(this.vaultFile, JSON.stringify(vault, null, 2), 0o600)
  }

  async get(account: string): Promise<string | null> {
    const entry = this.read().entries[account]
    if (!entry) return null
    const decipher = createDecipheriv('aes-256-gcm', this.loadKey(), Buffer.from(entry.iv, 'base64'))
    decipher.setAAD(Buffer.from(account))
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]).toString('utf8')
  }

  async set(account: string, value: string): Promise<void> {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.loadKey(), iv)
    cipher.setAAD(Buffer.from(account))
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    const vault = this.read()
    vault.entries[account] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }
    this.write(vault)
  }

  async delete(account: string): Promise<void> {
    const vault = this.read()
    if (!(account in vault.entries)) return
    delete vault.entries[account]
    this.write(vault)
  }

  async accounts(): Promise<string[]> {
    return Object.keys(this.read().entries)
  }
}
