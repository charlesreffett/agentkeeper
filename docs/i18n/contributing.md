# Working with translations

This guide covers adding user-facing text and adding a language. The plan and
the decisions behind it are in [README.md](README.md).

## Where things live

| Path | Purpose |
| --- | --- |
| `apps/desktop/src/shared/i18n/locales/<dir>/<namespace>.json` | Catalogs. `en/` is the source of truth. |
| `apps/desktop/src/shared/i18n/locales.ts` | Supported variants, system-language matching, fallback chain, regional format resolution |
| `apps/desktop/src/shared/i18n/messages.ts` | Catalog loading, the typed `MessageKey`, `createAppI18n()` |
| `apps/desktop/src/shared/i18n/format.ts` | Locale-aware number, currency, date, relative-time, and list formatters |
| `apps/desktop/src/main/i18n.ts` | Main-process `t()`, first-startup detection, language IPC |
| `apps/desktop/src/renderer/src/i18n/index.ts` | Renderer `t()` and `formatters` |
| `docs/i18n/baseline.json` | Per-file count of hardcoded strings that still need extraction |

## Adding or changing text

1. **Add the English message** to the namespace that matches the area, for example `locales/en/sessions.json`. If you need a new namespace file, also add it to `EN_MESSAGES` in `shared/i18n/messages.ts`.
2. **Use a semantic, nested key**, such as `sessions.composer.placeholder.firstMessage`. Never use the English text as the key.
3. **Call `t()`.**
   - Renderer: `import { t } from '@/i18n'`, then `{{ t('…') }}`, `:placeholder="t('…')"`, or `toast(t('…'))`. It reads the active locale, so templates update when the language changes.
   - Main process: `import { t } from './i18n'` for menus, dialogs, and notifications.
   - Unknown keys fail `pnpm typecheck`.
4. **Keep sentences whole.** Write one message with placeholders, `"Remove {name} from AgentKeeper?"`, not fragments joined in the template. When a sentence contains markup or a link, use `<i18n-t keypath="…">` with slots.
5. **Plurals use `|`.**
   - English writes `one | other`: `"{count} file | {count} files"`.
   - Call it as `t('key', {}, count)`. `{count}` is filled in automatically.
   - Russian and Ukrainian need four branches: `one | few | many | other`.
   - French and Spanish may use two branches.
6. **Translate labels at render time.** A table such as `[{ id, label: 'Foo' }]` stores `labelKey`, and the template calls `t(item.labelKey)`. Translating at module load freezes the first language.
7. **Format numbers and dates through the formatters.**
   - Use `formatters.value.number()`, `.currency()`, `.date()`, `.relative()`, and `.list()` from `@/i18n`, or `format` from `useLocale()`.
   - Do not call `toLocaleString()`, and do not hand-build `"5m ago"` or `"1.2k"`.
8. **Run `pnpm i18n:baseline`** after removing hardcoded strings from a file. This locks in the lower count.

### Message syntax gotchas

vue-i18n reserves some characters in messages:

- `{name}` is a placeholder.
- `@:key` links another message.
- `|` separates plural branches.

To write these characters literally, quote them: `{'@'}`, `{'{'}`, `{'|'}`. An email address such as `user{'@'}example.com` is the usual case. `catalogs.test.ts` fails on messages that do not compile.

### What not to translate

Leave these alone:

- **Model-facing text:** prompts, MCP tool descriptions, and the session reply-language instruction. These stay in English.
- **Logs and internal invariant errors.**
- **User data:** role and agency names, plans, transcripts, branch names.
- **Brand names inside messages:** Claude, GitHub, Git, MCP, and similar. Keep them as written.

## Checks

| Command | What it does |
| --- | --- |
| `pnpm i18n:check` | Fails when a file has more hardcoded user-facing strings than `docs/i18n/baseline.json` allows. Runs in CI. |
| `pnpm i18n:baseline` | Rewrites the baseline after an extraction. |
| `pnpm i18n:inventory` | Regenerates `docs/i18n/inventory/`. |
| `pnpm test` | Runs `shared/i18n/catalogs.test.ts`, described below. |

`catalogs.test.ts` checks every catalog:

- Each base catalog has exactly the English keys.
- Placeholders match the English message.
- Plural messages have the number of branches the language needs.
- Every message compiles.
- Overlays only override keys that exist in their base and differ from it.
- No message in a translated catalog is still the English text, unless `shared/i18n/untranslated-allowlist.json` lists it.

**Pseudo-locale.** In development builds, Settings → General → Language offers
**Ƥšéûðö (en-XA)**:

- Extracted text appears accented, padded, and wrapped in `⟦…⟧`.
- Text that is still hardcoded stays plain English.
- The padding shows where longer translations would clip.

## Adding a language or regional variant

1. **Add catalogs.**
   - A base language gets `locales/<base>/` with every namespace file: `ru/`, `uk/`, `fr/`, `es/`.
   - A regional variant gets `locales/<variant>/` with only the keys that differ: `en-GB/`, `es-ES/`, `es-419/`, `fr-CA/`.
   - A variant ships as soon as its directory exists. For Spanish, add an `es-ES/` and an `es-419/` directory alongside `es/`. Each needs at least one JSON file, which may be `{}`.
2. **Register a new variant.** If the variant is not listed in `LOCALE_DEFINITIONS` (`shared/i18n/locales.ts`), add it there and extend `variantForTag()`.
3. **Packaging.** Add the Chromium pack to `electronLanguages` in `apps/desktop/electron-builder.yml`. Add `build/<lang>.lproj/InfoPlist.strings` when native permission wording differs or a new language is added.
4. **Plugins.** Add plugin `l10n/<locale>.json` files when plugin copy differs from English, then register them in the plugin's `src/l10n.ts`. A regional variant with no plugin-specific wording falls back to the base catalog (README §4.6).
5. **Review.** Update `glossary.md`, check every screen in the new language, and get a native-speaker review before merging.

The Russian and Ukrainian terminology draft is in [glossary.md](glossary.md).
