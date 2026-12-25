import { parseRef, runtimeRef, RuntimeRefError, type RuntimeId } from '../shared/runtime-identity'

/** Rewrites one id or path, in either direction. */
export type MapRef = (value: string) => string

/**
 * Says where the refs in a value are. The same shape removes prefixes from
 * arguments and adds them to results.
 */
export interface Shape<in T> {
  apply(value: T, map: MapRef): unknown
}

type Primitive = string | number | boolean | bigint | symbol | null | undefined
type AllKeys<T> = T extends unknown ? keyof T : never
type At<T, K> = T extends unknown ? (K extends keyof T ? T[K] : never) : never

type RefLikeName =
  | 'id' | 'path' | 'paths' | 'cwd' | 'agent' | 'parentDir' | 'locations' | 'planCompleted'
  | `${string}Id` | `${string}Ids` | `${string}Path` | `${string}Paths` | `${string}Session` | `${string}Sessions`

/** Fields that must say `ref` or `raw`: names that look like ids or paths, and anything nested. */
type Declared<T, K> = [Exclude<At<T, K>, Primitive>] extends [never]
  ? K extends RefLikeName ? (string extends At<T, K> ? true : Extract<At<T, K>, string> extends never ? false : true) : false
  : true

type Fields<T> =
  & { [K in AllKeys<T> as Declared<T, K> extends true ? K : never]-?: Shape<NonNullable<At<T, K>>> }
  & { [K in AllKeys<T> as Declared<T, K> extends true ? never : K]?: Shape<NonNullable<At<T, K>>> }

export const ref: Shape<string> = { apply: (value, map) => map(value) }

/** Not an identity on its own, or never compared: passed through unchanged. */
export const raw: Shape<unknown> = { apply: (value) => value }

/** A project ref or a runtime's "no project" scope; the runtime expects null for the latter. */
export const scope: Shape<string> = { apply: (value, map) => map(value) || null }

/** A path that may be a ref or may come from a transcript, next to an argument that names the runtime. */
export const looseRef: Shape<string> = {
  apply(value, map) {
    try { return map(value) } catch (error) {
      if (error instanceof RuntimeRefError && !/^(?:local|rt-[a-z0-9]{8})~/.test(value)) return value
      throw error
    }
  },
}

function applyTo<T>(shape: Shape<T>, value: T | null | undefined, map: MapRef): unknown {
  return value === null || value === undefined ? value : shape.apply(value, map)
}

export function list<T>(item: Shape<T>): Shape<readonly T[]> {
  return { apply: (value, map) => value.map((entry) => applyTo(item, entry, map)) }
}

export function obj<T extends object>(fields: Fields<T>): Shape<T> {
  const entries = Object.entries(fields) as Array<[string, Shape<unknown>]>
  return {
    apply(value, map) {
      const out = { ...value } as Record<string, unknown>
      for (const [key, shape] of entries) if (key in out) out[key] = applyTo(shape, out[key], map)
      return out
    },
  }
}

export function addPrefix<T>(shape: Shape<T>, value: T, runtimeId: RuntimeId): unknown {
  return applyTo(shape, value, (text) => runtimeRef(runtimeId, text))
}

/** Removes prefixes from call arguments and reports the one runtime they all belong to. */
export function removePrefixes(shapes: ReadonlyArray<Shape<never>>, args: readonly unknown[], explicit?: RuntimeId): { runtimeId: RuntimeId; args: unknown[] } {
  let runtimeId = explicit
  const map: MapRef = (value) => {
    const parsed = parseRef(value)
    if (runtimeId !== undefined && parsed.runtimeId !== runtimeId) {
      throw new RuntimeRefError(`One call names two runtimes: ${runtimeId} and ${parsed.runtimeId}`) // i18n-ignore: programming error
    }
    runtimeId = parsed.runtimeId
    return parsed.raw
  }
  if (args.length > shapes.length) throw new RuntimeRefError(`Expected at most ${shapes.length} arguments, got ${args.length}`) // i18n-ignore: programming error
  const plain = args.map((value, index) => applyTo(shapes[index] as Shape<unknown>, value, map))
  if (runtimeId === undefined) throw new RuntimeRefError('The call does not name a runtime') // i18n-ignore: programming error
  return { runtimeId, args: plain }
}
