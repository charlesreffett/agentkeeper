import { pluginSettingKind, type PluginSettingProperty } from '@agentkeeper/sdk'
import type { PluginRecord, PluginSettingLeftOut, PluginSettingsOffer } from '../shared/ipc-contract'
import type { PluginManager } from './plugin-manager'
import { redactText } from './remote/redact'

type SettingsHost = Pick<PluginManager, 'list' | 'getConfig' | 'setConfig'>
type SettingValue = string | number | boolean

const LOCAL_PATH = /^(?:[/~\\]|\.{1,2}[/\\]|[A-Za-z]:[/\\]|file:)/
const LOOPBACK = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:[/?#]|$)/i

const isSet = (value: unknown): boolean => value !== undefined && value !== null && value !== ''

function fits(property: PluginSettingProperty, value: unknown): value is SettingValue {
  return typeof value === property.type && (!property.enum || property.enum.includes(value))
}

/** Null when the value may be copied. The two machines can have different versions, and the stricter declaration counts. */
function reasonToLeaveOut(properties: PluginSettingProperty[], value: unknown): PluginSettingLeftOut | null {
  const kinds = properties.map(pluginSettingKind)
  if (kinds.includes('secret')) return 'secret'
  if (kinds.includes('machine')) return 'machine'
  if (kinds.includes('unknown') || !properties.every((property) => fits(property, value))) return 'unknown'
  if (typeof value !== 'string') return null
  // A plugin can call a value plain and the user can still have typed something else into it.
  if (redactText(value) !== value) return 'secret'
  return LOCAL_PATH.test(value.trim()) || LOOPBACK.test(value.trim()) ? 'machine' : null
}

const hasCopy = (plugin: PluginRecord | undefined): plugin is PluginRecord => plugin?.setup !== undefined

/** Settings the source has and the target lacks. Never names a value that stays behind. */
export async function offerSettings(source: SettingsHost, target: SettingsHost, pluginId: string): Promise<PluginSettingsOffer> {
  const offer: PluginSettingsOffer = { copy: [], leftOut: [] }
  if (source === target) return offer
  const [from, to] = await Promise.all([source, target].map(async (host) => (await host.list()).find((plugin) => plugin.id === pluginId)))
  // A plugin that runs only in the desktop is the same copy on every machine's list.
  if (!hasCopy(from) || !hasCopy(to) || to.placement === 'client') return offer
  const [values, existing] = await Promise.all([source.getConfig(pluginId), target.getConfig(pluginId)])
  const known = from.manifest.settings_schema?.properties ?? {}
  for (const [key, property] of Object.entries(to.manifest.settings_schema?.properties ?? {})) {
    const original = Object.hasOwn(known, key) ? known[key] : undefined
    if (!original) continue
    const title = property.title ?? key
    const value = values[key]
    if (from.setup?.secrets[key]) {
      if (!to.setup?.secrets[key]) offer.leftOut.push({ key, title, reason: 'secret' })
      continue
    }
    if (!isSet(value) || isSet(existing[key]) || to.setup?.secrets[key]) continue
    const reason = reasonToLeaveOut([original, property], value)
    if (reason) offer.leftOut.push({ key, title, reason })
    else offer.copy.push({ key, title, value: value as SettingValue })
  }
  return offer
}

export async function copySettings(source: SettingsHost, target: SettingsHost, pluginId: string, keys: readonly string[]): Promise<void> {
  const { copy } = await offerSettings(source, target, pluginId)
  const chosen = copy.filter(({ key }) => keys.includes(key))
  if (chosen.length) await target.setConfig(pluginId, Object.fromEntries(chosen.map(({ key, value }) => [key, value])))
}
