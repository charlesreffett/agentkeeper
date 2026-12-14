# Internationalization (i18n)

AgentKeeper ships English-only and has no i18n setup. This document records
where the hardcoded strings are and the plan for moving them into catalogs.
English is the primary and default language. Planned language order, with the
regional variants each step includes (§4.2):

1. **English**: US English is the source catalog, shipped with the infrastructure and the string extraction. British English follows at the end of extraction.
2. **Russian** and **Ukrainian**: one variant each.
3. **Spanish**: Spain, and Latin America (`es-419`).
4. **French**: France, and Canada.
5. Each later language gets its own PR, regional variants included.

The iOS companion (`apps/ios`) is out of scope for this pass. See §9.

## 1. Inventory

The full list is in [`inventory/`](inventory/README.md). Regenerate it with:

```
pnpm i18n:inventory
```

The 2026-12-13 snapshot found **2,778 strings in 216 files**:

| Audience | Count | Treatment |
| --- | ---: | --- |
| user | 2,532 | Move into catalogs and translate |
| agent | 178 | Keep in English (§6.6) |
| developer | 68 | Keep in English (`packages/sdk`, `packages/cli`, diagnostics) |

User-facing strings by surface:

| Surface | Strings | Notes |
| --- | ---: | --- |
| Renderer (Vue views, components, composables, stores) | ~1,630 | 752 template text nodes, 136 static attributes (`placeholder`, `title`, `aria-label`), plus bound expressions and script constants |
| Main process | ~620 | Native menus and dialogs (63); errors that reach toasts or inline error states (~490) |
| Shared (`src/shared`) | 58 | Theme preset names, permission-mode labels, transcript grouping labels, voice engine labels |
| GitHub plugin | 95 | Vanilla DOM renderer, plus manifest labels |
| Jira plugin | 146 | Vanilla DOM renderer, plus manifest labels |
| Build config | 4 | macOS usage descriptions (microphone, speech), copyright |

Other localization-sensitive code the string count does not include:

- **28 hand-rolled plurals**, for example `` `${n} commit${n === 1 ? '' : 's'}` ``.
  Russian and Ukrainian have four plural categories (`one`, `few`, `many`,
  `other`), so every one of these must become a real plural message.
- **31 `toLocale*String` / `Intl.*` call sites**. Most use the runtime default
  locale. They should take the app locale instead (§6.4).
- **Hand-rolled relative times**: `just now`, `${m}m ago`, `${h}h ago`, and
  `${d}d ago` in `lib/format.ts`, `PlannerListView.vue`, and the GitHub plugin.
  `UsageLimitBanner.vue` builds `in ${m}m` the same way.
- **About 80 renderer sites** that show `error.message` from IPC. The text
  comes from the main process (§6.5).
- **Sentence concatenation in templates**. For example, `SessionsSidebar.vue:630`
  splits a sentence around a bound name
  (`“{{ name }}” will be removed from AgentKeeper…`). Translators need the whole
  sentence with a placeholder.
- **`electron-builder.yml`** keeps only `en-US` Chromium locale packs
  (`electronLanguages`).
- **`index.html`** hardcodes `lang="en"`.
- **OpenDyslexic** loads only the `latin` subset. It has no Cyrillic glyphs, so
  Cyrillic text falls back to another font (§6.8). Inter already includes
  Cyrillic.

See [extraction-notes.md](extraction-notes.md) for what the extractor misses.

## 2. Goals and non-goals

Goals:

- Every user-visible string in the desktop app and first-party plugins comes from a catalog.
- The first startup picks up the system language as the default. It can be changed in Settings.
- Sessions reply in the app language by default. Each session can override it.
- Changing the language updates the renderer without a restart.
- Native surfaces (menus, dialogs, Chromium built-ins) update on the next launch.
- Plurals, numbers, dates, relative times, and lists are locale-correct.
- New hardcoded strings are caught in CI.
- Third-party plugins get a supported way to localize.

Non-goals for this pass:

- **Right-to-left layout.** None of the planned languages need it. It is deferred until an RTL language is requested.
- **Translating user data.** Role and agency names, plan content, transcripts, branch names, and skill or command bodies stay as written.
- **Translating agent prompts** (§6.6).
- **The iOS companion** (§9).

## 3. Library choice

Use **`vue-i18n` v11** in Composition API mode (`legacy: false`) in both the
renderer and the main process. A single `createAppI18n()` in
`shared/i18n/messages.ts` builds both instances from the same catalogs.

Reasons:

- It is first-party for Vue 3 and integrates with the existing `<script setup>` code.
- It supports custom `pluralRules`. We feed it `Intl.PluralRules`, which covers ru and uk.
- Its JIT message compiler interprets messages without `eval`, so it works under the renderer CSP (`script-src 'self'`) with no build plugin. This was checked against the packaged renderer.
- Catalog types are derived from the English JSON. The app's own typed `t()` (`bindTranslate`) makes a missing or misspelled key fail `vue-tsc`.

i18next with ICU was considered. Its plural and select support is fuller, but it
adds a second reactivity bridge and has no compile step. vue-i18n's linked
messages and plural forms cover every pattern in the inventory.

## 4. Architecture

### 4.1 Catalog layout

```
apps/desktop/src/shared/i18n/
  locales.ts            SUPPORTED_LOCALES, the Locale type, BCP-47 matching, fallback chain
  format.ts             Intl formatter factory (number, currency, date, relative time, list, plural)
  locales/
    en/                 source of truth, split into namespaces
      common.json       buttons, states ("Cancel", "Save", "Loading…"), shared nouns
      shell.json        sidebar, router titles, project manager, pickers
      sessions.json     session view, composer, transcript, context panel
      planner.json
      agencies.json     roles, agencies, graph
      skills.json       skills and commands
      usage.json
      settings.json
      plugins.json      plugin host, install and permission review
      native.json       main-process menus, dialogs, notifications
      errors.json       coded errors (§6.5)
    ru/  uk/  es/  fr/  base catalogs: same files, same keys as en/
    en-GB/  es-ES/  es-419/  fr-CA/
                        regional overlays: only the keys that differ from the base
```

**Regional overlays.** A regional catalog holds only the messages that differ
from its base language: spelling, vocabulary, forms of address, typography. The
lookup order is variant → base → `en`. For example, `fr-CA` falls back to `fr`
and then to `en`.

The base catalogs:

- **`en`** is US English, which matches today's copy.
- **`fr`** is the France variant.
- **`es`** is neutral Spanish that avoids regionalisms, with one overlay each for Spain and Latin America. Neither region is treated as the "default" Spanish.

The catalogs live in `src/shared/` because both main and renderer import them.
That is the only boundary-safe location under the rules in CLAUDE.md.
Namespaces match the PR slices in §7, so each extraction PR mostly touches one file.

**Key style.** Keys are semantic and nested by area and purpose, for example
`sessions.composer.placeholder.firstMessage` and
`common.action.cancel`. Do not use English text as the key. English copy will
keep changing, and a key based on it would change every catalog each time.

**Typing.** Declare vue-i18n's `DefineLocaleMessage` from `en/*.json`. `t()`
then autocompletes keys and rejects unknown ones under `pnpm typecheck`.

### 4.2 Locale resolution

Add two fields to `settingsStore` in `main/settings.ts`:

- `locale: Locale`, which holds a concrete supported variant (`en`, `en-GB`, `ru`, `uk`, `es-ES`, `es-419`, `fr`, `fr-CA`) and is never `'system'`. It chooses the **catalog**.
- `regionalFormat: string | 'match'`, which holds a full BCP-47 tag such as `es-MX`, `fr-CH`, or `en-AU`. It drives **number, date, and currency formatting** (§6.4). The default is `'match'`, which reads the system region on each launch, so a system region change carries over without any action.
- `localeChosen: boolean`, which becomes `true` once the user picks a language in Settings.

Language and format are kept separate because users in many regions get a
shared catalog but still expect their own formatting. For example, a user in
Mexico reads the `es-419` catalog with `es-MX` dates and numbers. A user in
Switzerland reads the `fr` catalog with `fr-CH` formatting.

**First startup.** Settings are a JSON file, so they can be read before
`app.whenReady`. On startup, if `locale` is missing from the file, the main
process detects the system language and saves it:

1. It checks `app.getPreferredSystemLanguages()` in order.
2. It takes the first entry whose language is supported and maps it to a catalog variant (table below).
3. If nothing matches, it uses `en`.

It saves the catalog variant as `locale`, leaves `regionalFormat` as `'match'`,
and sets `localeChosen: false`.

| System tag | Catalog (`locale`) | Formatting |
| --- | --- | --- |
| `en-US`, `en-CA`, `en`, other `en-*` | `en` | system tag |
| `en-GB`, `en-AU`, `en-NZ`, `en-IE`, `en-IN`, `en-ZA` | `en-GB` | system tag |
| `ru-*` (`ru-RU`, `ru-BY`, `ru-KZ`, …) | `ru` | system tag |
| `uk-*` | `uk` | system tag |
| `es-ES`, `es` | `es-ES` | system tag |
| `es-419`, `es-MX`, `es-AR`, `es-CO`, `es-US`, any other `es-*` | `es-419` | system tag |
| `fr-CA` | `fr-CA` | system tag |
| `fr-FR`, `fr-BE`, `fr-CH`, `fr-LU`, other `fr-*` | `fr` | system tag |

The mapping lives in `shared/i18n/locales.ts` as data. A variant that ships
later only adds rows.

"Missing" includes installs upgrading from a version without i18n. Their first
launch after the upgrade is also a first startup for language purposes.

**Later startups.** After that, the saved `locale` wins. There is one exception:
while `localeChosen` is `false`, each startup runs detection again. If the
system language is now supported, for example a Spanish-system user who got
`en` before the Spanish PR shipped, the setting moves to it. Once the user picks
a language, detection stops.

There is no live "follow the system" mode. The system language only seeds the
initial default.

The fallback chain is **variant → base → `en`**, for example
`es-419 → es → en`. Ukrainian must never fall back to Russian.

**Delivery.** Add `i18n.getLocale()`, `i18n.setLocale()`, and an
`i18n:locale-changed` event, following the four-file IPC path. The renderer's
`useLocale()` composable sets `i18n.global.locale` and the fallback chain,
updates `document.documentElement.lang` to the variant (`es-419`, `fr-CA`), and invalidates any Vue Query data that holds
formatted text.

**Chromium.** Before `app.whenReady`, call
`app.commandLine.appendSwitch('lang', chromiumLocale)`. Chromium has packs for
`en-US`, `en-GB`, `es`, `es-419`, `fr`, `ru`, and `uk`. `fr-CA` uses the `fr` pack. This localizes Chromium's own UI:
context menus, spellchecker suggestions, and `<input type=date>`. It only takes
effect at startup, so the Settings picker should say "Some menus update after
restart" and offer to relaunch.

### 4.3 Session language

A session's replies use the app language by default. Each session can override
this. The setting is model input, so it is stored and applied separately from
UI translation.

**Settings.** Add `defaultSessionLanguage: 'app' | Locale | 'none'` to
`settingsStore`, defaulting to `'app'`. It appears in Settings → General as
"Session language", with these options:

- "Same as app language"
- Each supported variant, for example "Español (Latinoamérica)"
- "No instruction": the model decides, which is today's behavior

**Per session.** Add a nullable `response_language` column to the sessions
table, created with `pnpm db:new-migration`.

- **At launch** the value is resolved to a concrete `Locale` or `'none'` and saved. Changing the app language later does not silently change running or past sessions.
- **Launch surfaces** set the value: the session launch flow, plugin "Start session", the planner, agencies, and the mobile server. The default comes from `defaultSessionLanguage`.
- **The session control** sits next to the model and effort pickers in the composer and in the context panel. It shows the current value and allows changing it mid-session.

**Applying it.** Every harness already supports `systemPromptAppend` (Claude
Code, Codex, OpenCode, ACP). At session start, `agent.ts` adds one line to the
appended prompt:

> Reply to the user in <variant name in English> unless they ask for another
> language. Keep code, identifiers, commit messages, and branch names in the
> project's existing conventions.

The instruction is written in English, like the rest of the agent prompts
(§6.6). It names the variant explicitly, never a locale code alone. Examples:

- "British English"
- "Latin American Spanish"
- "European Spanish"
- "Canadian French"
- "Ukrainian"

The variant matters to the model. It affects spelling, vocabulary, and forms of
address such as *vosotros* or *ustedes*.

- **Changing it mid-session.** The system prompt is fixed once a harness session starts. A change mid-session is sent as a short system note prepended to the next user turn, the same way steering text is delivered, and the column is updated. A resumed session gets the current value in its rebuilt system prompt.
  The note is wrapped in `<agentkeeper-session-note>` tags. `shared/transcript-history.ts` strips it when a transcript is read back, and live transcript events never carry it, so the user sees only what they typed. A message that starts with `/` is sent without the note so slash commands still work. The note goes out with the next plain message.
- **Agencies.** Every agent instance in the session gets the instruction, so peer agents that reply to the user use the same language. Messages between agents follow the same rule, because they are read in the monitor view.
- **Plans.** Plan titles and step text are shown in the UI, so plan agents write them in the session language. Plan *prompts* stay English.
- **Voice.** When the session language is set, read-aloud (TTS) for that session uses it instead of the app locale (§6.7).

### 4.4 Renderer usage

- Templates use `{{ t('…') }}` and `:placeholder="t('…')"`.
- When a sentence contains a link, a `<code>`, or other markup, use `<i18n-t keypath="…">` with slots. Do not split it into concatenated fragments.
- Constants that hold labels, such as `{ id, label: 'Foo' }` tables in views and `lib/settingsSections.ts`, store `labelKey` and translate at render time. Translating at module load would freeze the first locale.
- Toasts call `toast(t('…'))` at the call site.

### 4.5 Main-process usage

Export a `t()` from `main/i18n.ts`. It is built with the same `createAppI18n()`
and catalogs as the renderer, and switches locale in place. Its main uses:

- **Application menu.** Electron's `role:` items have hardcoded English labels on Windows and Linux. Pass `label: t(...)` for every role item as well as the custom ones (View, Zoom, Stop Voice Conversation, Check for Updates…). Rebuild the menu when the locale changes.
- **Dialogs and notifications**: `dialog.showMessageBox`, `dialog.showErrorBox`, `dialog.showOpenDialog` titles, `Notification`, and the tray.
- **The About panel**, plus status strings sent to the renderer as display text.

### 4.6 Plugins

Plugins import only from `@agentkeeper/sdk` and never use host i18n, so localization is a host contract plus a small SDK helper. The author guide is `docs/plugin-author/v1/localization.md`.

- **Locale API.** `PluginRendererApi` has `getLocale()` and `onLocaleChanged(listener)`, which mirror `getTheme()` and `onThemeChanged()`. The backend context has `ctx.locale` and `ctx.onLocaleChanged`. Both receive a `PluginLocale`, `{ language, format }`: the UI language decides the catalog and the regional format decides `Intl` formatting. The host sends the locale over the sandbox protocol (`locale.changed`) before `activate`, and again on every language or region change.
- **One catalog per language.** `l10n/<tag>.json` at the plugin root is used by the manifest, the backend and the renderer. Keys are flat. Values are strings with `{name}` placeholders, or CLDR plural objects (`one`/`few`/`many`/`other`). `en.json` is complete; other languages may be partial and fall back variant → base → `en`.
- **SDK helper.** `createPluginTranslator(catalogs, locale)` handles fallback, interpolation, plurals and regional number formatting, and pseudo-localizes for `en-XA`. `formatRelativeTime` replaces the hand-rolled `relativeTime()` functions. These are the only runtime additions, and they don't pull in zod.
- **Manifest strings.** Manifest values may be `%key%`, following the VS Code `package.nls.json` pattern. The main process resolves them for the current language in `plugins.list`, in `.akp` install previews and in dev-plugin previews, and the renderer refetches the plugin list when the language changes. This covers `description`, `contributes.navigation[].label`, `contributes.settings[].label`, and the `title`, `description` and `placeholder` of `settings_schema` properties. `agentkeeper pack` rejects a `%key%` that `l10n/en.json` doesn't define.
- **Settings group.** `contributes.settings[].group` is an enum id, so the host supplies and translates its label.
- **Command labels** passed to `ctx.commands.register` are never shown by the host, so they stay English and the extractor skips them.

## 5. Guardrails

- **The inventory script stays in the repo.** `pnpm i18n:inventory` regenerates `docs/i18n/inventory/`. Each extraction PR regenerates it, so the docs always show what is left.
- **CI ratchet.** `pnpm i18n:check` runs the extractor against `docs/i18n/baseline.json`. It fails when a file's user-audience count goes above its baseline. Extraction PRs lower the baseline, and a cleaned file's baseline is 0. Run it in `ci.yml` next to typecheck. The repo has no ESLint, so this avoids introducing it just for `@intlify/eslint-plugin-vue-i18n/no-raw-text`.
- **Catalog parity.** `shared/i18n/catalogs.test.ts` runs with `pnpm test`. It checks these things, and also that every message compiles:
  - Every non-`en` locale has exactly the `en` keys, with no missing or extra keys.
  - Placeholders (`{name}`) match per key.
  - Plural messages have the branch count the locale needs: ru and uk need 4 (`one | few | many | other`), es and fr need 2 or 3.
  - No message is still identical to English unless it is allowlisted. Brand names and terms that stay in English are allowlisted.
- **Pseudo-locale.** In dev builds only, add `en-XA`. It wraps each message as `⟦Ŝéššîöñ šţåŕţéð·····⟧`, about 35% longer, with accents. It shows unextracted strings, because they appear without brackets, and it shows truncation before real translations exist. Russian runs about 30% longer than English and French about 20%.

## 6. Decisions

### 6.1 Default and fallback

The default and fallback language is English. A missing key renders the English
message and logs a warning once per key in dev builds. Production never shows a
raw key.

### 6.2 Language picker

Add a picker to Settings → General → Language. It starts on the language
detected at first startup (§4.2). Changing it sets `localeChosen: true`.

Show each option's name in its own language (endonym), so a user stuck in the
wrong language can still find their own. Variants show the region in the same
language:

- English (US)
- English (UK)
- Русский
- Українська
- Español (España)
- Español (Latinoamérica)
- Français (France)
- Français (Canada)

A second control, **Regional format**, sits below the picker. Its default is
"Match system (<tag>)", and it offers a searchable list of `Intl`-supported
regions. A preview line shows a sample date, number, and currency in the chosen
format.

Before the first translation ships the picker lists only English (US). It ships with the infrastructure, so the setting and
IPC are exercised early.

### 6.3 Terminology

Before the first non-English PR, create `docs/i18n/glossary.md`. It lists each
product term and, per language, whether it is translated or kept in English.
Terms to decide:

- Session, Agency, Role, Job, Plan, Step, Worktree, Harness, Skill, Command
- Work item, Composer, Steer, Queue, Handoff, Effort, Context window

Brand and protocol names stay in English and go on the parity allowlist: Claude,
Codex, OpenCode, GitHub, Jira, MCP, Git, Markdown, API.

### 6.4 Formatting

`shared/i18n/format.ts` returns cached `Intl` formatters for the
`regionalFormat` tag (§4.2), not the catalog variant.
It replaces the 31 `toLocale*` and `Intl` call sites and the hand-rolled
relative times:

- **`formatNumber`** and **`formatCompact`** for token counts. Use `Intl.NumberFormat` with `notation: 'compact'` instead of hand-built `k`/`M` suffixes.
- **`formatCurrency`**. Values stay in **USD**, because provider prices are USD. Only the number format changes: `fr` renders `12,50 $US`, `fr-CA` renders `12,50 $ US`, and `es-MX` renders `USD 12.50`.
- **`formatDate`**, **`formatTime`**, and **`formatDateTime`**. Use the region's 12- or 24-hour default (12-hour for `en-US` and `es-MX`, 24-hour for `en-GB` and `fr-CA`) and drop hardcoded `hour: '2-digit'` assumptions.
- **`formatRelative`** uses `Intl.RelativeTimeFormat` with `numeric: 'auto'`. It renders "just now", "5 minutes ago", and «5 минут назад».
- **`formatList`** uses `Intl.ListFormat` for joins like "Claude, Codex and OpenCode".
- **`formatDuration`** uses `Intl.DurationFormat` where Electron's Chromium supports it, and plural messages otherwise.

### 6.5 Errors that cross IPC

The main process has its own vue-i18n instance on the same catalogs and knows
the UI language, so it translates errors when it throws them. Electron passes
only `error.message` across IPC, and the renderer already shows that message,
so no error-code plumbing is needed.

- Main modules import `t` from `main/translate.ts`. That module does not
  import `electron`, so unit tests can load it; they get English.
  `main/i18n.ts` registers the real instance at startup.
- User-visible messages live in the `errors` namespace, grouped by module
  (`errors.pluginManager.*`, `errors.voice.*`). Harness display text
  (permission modes, settings fields, sign-in status, limit windows) lives in
  `harness`.
- Internal invariants throw `InternalError` from `main/translate.ts` and stay
  in English. They are not user-actionable, and English keeps bug reports
  searchable. The extractor skips them.
- The plugin runtime (host, brokers, sandbox, protocol policies, path checks)
  answers plugin authors over the protocol, so it stays English. The
  extractor classifies those files as developer audience.
- Harness errors wrap third-party text: the wrapper is translated and the
  inner text stays verbatim (`Usage limit reached — {detail}`).
- Text built at module load would freeze the launch language, so adapters
  expose labels through getters or message keys resolved on read.

### 6.6 Agent prompts stay in English

These 178 strings are model input, not UI:

- System prompts and peer-message framing in `orchestrator.ts`
- MCP tool descriptions
- Plan execution, revision, and review prompts in `plan-orchestration.ts` and `shared/prompts/planner.ts`
- The role generator prompt in `roles.ts`
- The commit grouping prompt in `git-ai.ts`

Translating them would change agent behavior and is not needed. The reply
language is controlled by one English instruction line instead (§4.3).

The planner prompt builders now live in `shared/prompts/planner.ts`. The
extractor records this module as agent-facing text, outside the user-string
ratchet, to keep the deliberately English prompts visible in the inventory.

### 6.7 Voice

When the user has not set a voice language, STT and TTS follow the app locale.
Phase 1b adds the session-language preference ahead of that fallback. Map each
variant to Apple Speech and TTS voice codes, preferring the user's region when
the engine has it:

- `en` → `en-US`
- `en-GB` → `en-GB`
- `ru` → `ru-RU`
- `uk` → `uk-UA`
- `es-ES` → `es-ES`
- `es-419` → `es-MX`, or `es-US`
- `fr` → `fr-FR`
- `fr-CA` → `fr-CA`

Whisper takes only the language code (`en`, `es`, `fr`). `shared/speakable.ts` already uses `Intl.Segmenter`. Pass it the
app locale.

### 6.8 Fonts and layout

- Inter covers Cyrillic.
- OpenDyslexic is Latin-only. Document that it falls back to Inter for Cyrillic.
- Import `latin-ext` for the accessibility font. The `latin` subset already covers Spanish and French accents.
- Audit fixed-width UI (`w-[…px]`, the sidebar, pill buttons, table columns, the plugin grid columns) with the pseudo-locale. Prefer `min-w-*` plus truncation with a `title` tooltip.
- `uppercase tracking-*` labels are safe for these languages.

### 6.9 macOS and Windows packaging

- **`electronLanguages`**: `en-US`, `en-GB`, `ru`, and `uk` ship now. Add `es`, `es-419`, and `fr` as those catalogs ship.
- **Usage descriptions.** `mac.extendInfo` keeps the English fallback. `build/ru.lproj/InfoPlist.strings` and `build/uk.lproj/InfoPlist.strings` supply localized microphone and speech-recognition prompts through `mac.extraResources`. The main and speech-helper plists declare the shipped localizations. The three English fallback descriptions remain documented in the inventory.
- **The copyright line** ("Copyright © 2024") stays untranslated.

## 7. Delivery plan

Every PR runs `pnpm typecheck`, `pnpm build`, and `pnpm test`. Every PR
regenerates the inventory and lowers the ratchet baseline. Phases 1 and 2 do not
change any English copy.

### Phase 1: Foundation (`feat/i18n-foundation`)

- Add `vue-i18n`, using JIT message compilation.
- Add `shared/i18n/` with `locales.ts`, `format.ts`, an `Intl.PluralRules`-backed `pluralRules`, and typed `en` catalogs.
- Add the `locale` setting, resolution, IPC, `useLocale()`, `<html lang>`, and the `--lang` switch.
- Add first-startup system language detection, the region-to-variant table, `regionalFormat: 'match'`, and the `localeChosen` re-detection (§4.2).
- Add overlay catalog loading and the variant → base → `en` fallback, tested with a dev-only `en-XB` overlay.
- Add the Settings → General → Language picker, with English (US) only at first, and the Regional format control.
- Add `main/i18n.ts`. Move the application menu, About panel, and native dialogs in `main/index.ts` and `main/ipc.ts` to `t()`. This proves the main path end to end.
- Add the extractor ratchet (`pnpm i18n:check`), the catalog parity test, the pseudo-locale (development builds only), and the CI step.
- Add `docs/i18n/contributing.md`, covering how to add a string and how to add a language.

### Phase 1b: Session language (`feat/session-language`)

**Status: shipped.** The code is in `shared/session-language.ts`, migration 011 (`sessions.response_language`), and `agent.ts` (`startSession`, `setResponseLanguage`). Sessions that existed before this migration have `null` and get no instruction until the user picks a language.

This can ship in parallel with Phase 2. It is useful before any translation
lands, because the models already speak these languages.

- Add the `defaultSessionLanguage` setting and the `response_language` migration, plus a DB fixture update (`pnpm db:fixture`).
- Resolve the value at every launch surface, including agencies, the planner, plugin launches, and the mobile server.
- Inject the instruction into `systemPromptAppend` for all harnesses.
- Deliver mid-session changes as a system note with the next turn, and rebuild the instruction on resume.
- Add the composer and context-panel control, and the Settings → General default.
- Make voice TTS follow the session language.
- Add tests: resolving launch defaults, prompt injection for each harness, and resume.

Before any translation ships, the language list for this control can include
every planned locale. Model replies do not depend on UI catalogs.

### Phase 2: English extraction, one PR per slice

The order puts the most visible strings first. Each PR is
`refactor(i18n): extract <area> strings`.

| PR | Inventory areas | User strings |
| --- | --- | ---: |
| 2a | `renderer-shell`, `renderer-ui-primitives`, `common` namespace, `lib/format.ts` relative times | ~100 |
| 2b | `renderer-sessions` (composer, transcript, context panel, git panels) | ~336 |
| 2c | `renderer-settings` | ~329 |
| 2d | `renderer-planner`; also move planner prompts out of the renderer (§6.6) | ~161 |
| 2e | `renderer-agencies`, `renderer-skills-commands` | ~251 |
| 2f | `renderer-usage`, including the formatter migration | ~137 |
| 2g | `renderer-plugins`, `renderer-other`, `shared` | ~358 |
| 2h | `main-native` remainder, main-process errors translated at throw time (§6.5) for `main-other` and the user-facing part of `main-llm`, voice engine messages | ~620 |
| 2i | Plugin SDK contract (locale API, manifest `%key%` + `l10n/`, `createPluginTranslator`), then the GitHub and Jira plugins | ~241 |
| 2j | `en-GB` overlay: spelling and vocabulary differences only (*colour*, *customised*, *recognise*) | small |

At the end of Phase 2 the ratchet baseline is 0 for desktop and plugin
user-audience files. The three native permission descriptions remain until
Phase 3 adds localized `InfoPlist.strings`. CI keeps the ratchet until then.

### Phase 3: Russian and Ukrainian (`feat/i18n-ru-uk`)

These two languages ship together in one PR. They share the four-category
plural work and the Cyrillic layout pass.

- Add `glossary.md` entries for ru and uk.
- Add the `ru` and `uk` catalogs, including the plugins' `l10n/ru.json` and `l10n/uk.json` (registered in each plugin's `src/l10n.ts`).
- Add `InfoPlist.strings`, `electronLanguages`, and the voice locale mapping.
- No catalog overlays are planned. Check regional formatting with `ru-RU`, `ru-KZ`, `ru-BY`, and `uk-UA`.
- Do a layout pass with screenshots of every top-level view in both languages.
- Get a native-speaker review for each language before merge. Translations may be machine-drafted, but they are not merged without review.

### Phase 4: Spanish (`feat/i18n-es`)

Same checklist, plus:

- **Three catalogs.** A neutral `es` base, plus `es-ES` and `es-419` overlays. Write as much as possible in the base. The overlays carry the real differences:
  - vocabulary, such as *ordenador* / *computadora* and *archivo* / *fichero*
  - plural "you", *vosotros* / *ustedes*
  - terminology in the glossary
- **Reviewers.** Each overlay has its own native reviewer: one from Spain, and one from Latin America.
- **Formatting.** Check `es-ES`, `es-MX`, `es-AR`, and `es-US`.

### Phase 5: French (`feat/i18n-fr`)

Same checklist, plus:

- **Two catalogs.** A `fr` base (France) and a `fr-CA` overlay. The overlay covers Québec terminology, such as *courriel* and *clavarder*, and glossary terms the Office québécois de la langue française (OQLF) translates differently.
- **Typography.** France puts a narrow non-breaking space before `; ! ?` and a non-breaking space before `:`. Canadian French usually keeps only the space before `:`. Both use `« »` quotes. Translators handle all of this in the catalogs, which is one reason the overlay exists. Code must not insert punctuation around interpolations.
- **Reviewers.** One native reviewer from France and one from Québec.
- **Formatting.** Check `fr-FR`, `fr-CA`, `fr-BE`, and `fr-CH`.

### Later languages

One PR each, including that language's regional variants. The steps:

- Add the variants to `SUPPORTED_LOCALES` and the region table.
- Add the catalogs.
- Add the plugin `l10n` files.
- Add the `.lproj` files.
- Add the `electronLanguages` entry.
- Add the voice mapping.
- Update the glossary.
- Run the layout pass.
- Get a native review.

## 8. Definition of done (per language)

These checks apply to every variant in the PR.

- `catalogs.test.ts` passes: full key parity for the base, placeholders match, plural branches complete. Overlays contain only keys that exist in the base and differ from it.
- Every top-level route and every Settings tab has been checked visually. There is no clipped or overflowing text at the default and the largest UI font size.
- Native menus, dialogs, notifications, and macOS permission prompts appear in the language after a restart.
- A fresh profile on an OS set to each variant's region starts in the right catalog with that region's formatting. New sessions reply in that variant.
- Switching one session to another language mid-session takes effect on the next reply.
- Dates, numbers, currency, relative times, and plurals have been checked with counts 0, 1, 2, 5, 11, 21, and 22. These counts exercise the ru and uk plural categories.
- GitHub and Jira plugin views and their settings and nav labels are localized.
- A native speaker has reviewed and approved the catalog.

## 9. Out of scope and later

- **The iOS companion.** It needs its own pass with String Catalogs (`.xcstrings`). The desktop `mobile-timeline.ts` and `mobile-server.ts` send display labels and errors to iOS, which currently follow the desktop UI language. When iOS is localized, those should become codes plus params so they follow the phone's language instead.
- **Translating user-authored content and agent output.**
- **RTL support.**
- **More regional catalogs** beyond those listed (§4.2), for example a separate `es-MX`, `fr-BE`, or `en-AU` catalog. These regions already get their own formatting through `regionalFormat`, and their text through the closest variant.
