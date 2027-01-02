// Native layouts supported by the package copier. Sources are discovered from files.
export const packageProviders = { codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode', cursor: 'Cursor', grok: 'Grok' } as const // i18n-ignore: product names
export type PackageProvider = keyof typeof packageProviders
export interface SkillPackageInstall {
  token: string
  approved: boolean
  providers: PackageProvider[]
  hooks: boolean
}
export interface PackageFile {
  path: string
  exists: boolean
}
export interface ProviderPreview {
  id: PackageProvider
  skills: (PackageFile & { name: string; description: string; version: string; files: PackageFile[] })[]
  agents: (PackageFile & { description: string })[]
  commands: PackageFile[]
  hook?: PackageFile & { events: string[]; content: string; files: PackageFile[] }
  review: import('./ipc-contract').SkillPreview['files']
  findings: import('./ipc-contract').SkillPreview['findings']
  blocked: boolean
  conflict: boolean
}
export interface SkillPackagePreview {
  token: string
  source: string
  name: string
  version: string
  commands: { name: string; description: string }[]
  dependencies: string[]
  providers: ProviderPreview[]
}
