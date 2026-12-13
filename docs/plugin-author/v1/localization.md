# Localization

AgentKeeper's UI comes in several languages, and plugins should follow the language
the user picks. Plugins don't use the host's i18n runtime. A plugin ships its own
catalogs, and the host tells it the current language.

## Catalogs

Put one JSON catalog per language in `l10n/<tag>.json` at the package root. The
backend, the renderer and the manifest all share these files:

```text
l10n/en.json      required; the source text and the fallback for every language
l10n/uk.json
l10n/es-419.json
```

Keys are flat strings and values are messages. A message is either a string with
`{name}` placeholders or a plural object keyed by CLDR category. Every plural object
needs an `other` form; languages such as Russian and Ukrainian also use `one`, `few`
and `many`:

```json
{
  "board.title": "Issues",
  "board.summary": { "one": "{count} issue", "other": "{count} issues" },
  "settings.connectedAs": "Connected as {name}."
}
```

`en.json` must be complete. Other languages may be partial. A missing key falls back
from the variant to its base language and then to English, so `fr-CA` → `fr` → `en`.

The packer includes `l10n/` automatically. Bundle the catalogs into your backend and
renderer builds as well, because those builds can't read package files at runtime.
esbuild and Vite both inline JSON imports.

## Translating text

`@agentkeeper/sdk` exports `createPluginTranslator`, which applies the fallback
chain, interpolation and plural selection. Numbers in placeholders are formatted for
the user's region:

```ts
import { createPluginTranslator, DEFAULT_PLUGIN_LOCALE, type PluginLocale } from '@agentkeeper/sdk'
import en from '../l10n/en.json'
import uk from '../l10n/uk.json'

const catalogs = { en, uk }
let translator = createPluginTranslator(catalogs, DEFAULT_PLUGIN_LOCALE)
export const setLocale = (locale: PluginLocale) => { translator = createPluginTranslator(catalogs, locale) }
export const t = (key: keyof typeof en, params?: Record<string, string | number>) => translator.t(key, params)
```

Keys are typed from `en.json`, so a misspelled key fails typecheck. For plural
messages, pass the number as `params.count`.

A `PluginLocale` has two tags:

- `language` is the UI language, such as `en`, `en-GB`, `uk` or `es-419`. Use it to
  choose a catalog.
- `format` is the user's regional format, such as `en-US` or `de-DE`. Use it for
  `Intl` APIs. `formatRelativeTime(value, locale)` from the SDK is a convenience for
  "5 min. ago" labels.

In development builds the host offers a pseudo-locale, `en-XA`. The translator shows
it as bracketed, accented English (`⟦Îššûéš⟧`), which makes hardcoded strings easy
to spot.

## Following language changes

Users can change the language while a plugin is running, so read the locale at
startup and subscribe to changes.

Backend:

```ts
async activate(ctx) {
  setLocale(ctx.locale)
  ctx.onLocaleChanged(setLocale)
}
```

The host sets `ctx.locale` before `activate` runs. Errors thrown from command
handlers reach the renderer as-is, so translate them when you throw them.

Renderer:

```ts
setLocale(api.getLocale())
api.onLocaleChanged((locale) => { setLocale(locale); render() })
```

The host also sets `<html lang>` in the iframe.

## Manifest strings

Manifest display strings can be written as `%key%`. The host resolves them from
`l10n/<tag>.json` along the same fallback chain. If no catalog has the key, the
literal `%key%` is shown. These fields support it:

- `description`
- `contributes.navigation[].label`
- `contributes.settings[].label`
- `settings_schema.properties.*.title`, `description`, and `placeholder`

```json
{
  "description": "%manifest.description%",
  "contributes": { "navigation": [{ "id": "board", "label": "%manifest.navigation%", "route": "board" }] }
}
```

The host reads only plain string values for these, using the same limits as other
manifest display strings: at most 2,048 characters and no control characters.
`agentkeeper pack` fails if `l10n/en.json` doesn't define every `%key%` the manifest
uses. `contributes.settings[].group` is an id, so the host translates it itself.

The GitHub and Jira plugins in this repository are the reference implementation.
