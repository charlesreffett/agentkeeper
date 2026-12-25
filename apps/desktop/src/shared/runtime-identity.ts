/**
 * A connection to one runtime, as this desktop knows it. `local` is the
 * runtime on this computer; saved connections are `rt-` plus eight characters.
 */
export type RuntimeId = string

/** `<runtimeId>~<raw id or path>`. Opaque to the renderer: compare it, key by it, pass it back. */
export type RuntimeRef = string

/** A project ref, or a runtime's "no project" scope. Never null, so a call always names its runtime. */
export type ProjectScope = RuntimeRef

export const LOCAL_RUNTIME_ID: RuntimeId = 'local'

const RUNTIME_ID = /^(?:local|rt-[a-z0-9]{8})$/
const REF = /^(local|rt-[a-z0-9]{8})~/

export class RuntimeRefError extends Error {
  override name = 'RuntimeRefError'
}

export function isRuntimeId(value: unknown): value is RuntimeId {
  return typeof value === 'string' && RUNTIME_ID.test(value)
}

export function isRuntimeRef(value: unknown): value is RuntimeRef {
  return typeof value === 'string' && REF.test(value)
}

export function runtimeRef(runtimeId: RuntimeId, raw: string): RuntimeRef {
  if (!isRuntimeId(runtimeId)) throw new RuntimeRefError(`Not a runtime id: ${runtimeId}`) // i18n-ignore: programming error
  if (isRuntimeRef(raw)) throw new RuntimeRefError(`Already a runtime ref: ${raw}`) // i18n-ignore: programming error
  return `${runtimeId}~${raw}`
}

export function parseRef(value: RuntimeRef): { runtimeId: RuntimeId; raw: string } {
  const match = typeof value === 'string' ? REF.exec(value) : null
  if (!match) throw new RuntimeRefError(`Not a runtime ref: ${String(value)}`) // i18n-ignore: programming error
  return { runtimeId: match[1]!, raw: value.slice(match[0].length) }
}

export function runtimeOf(value: RuntimeRef): RuntimeId {
  return parseRef(value).runtimeId
}

export function rawOf(value: RuntimeRef): string {
  return parseRef(value).raw
}

/** For text shown to people; accepts paths that never had a prefix, such as ones in a transcript. */
export function displayPath(value: string | null | undefined): string {
  if (!value) return ''
  return isRuntimeRef(value) ? rawOf(value) : value
}

/** The scope of a project, or of the runtime's sessions without a project. */
export function scopeRef(runtimeId: RuntimeId, project: RuntimeRef | null | undefined): ProjectScope {
  if (!project) return `${runtimeId}~`
  if (runtimeOf(project) !== runtimeId) throw new RuntimeRefError(`${project} is not on ${runtimeId}`) // i18n-ignore: programming error
  return project
}

/** The project of a scope, or null for the "no project" scope. */
export function scopeProject(scope: ProjectScope): RuntimeRef | null {
  return rawOf(scope) ? scope : null
}
