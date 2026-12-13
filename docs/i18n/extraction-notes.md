# String extractor: coverage and known gaps

`scripts/i18n/extract-strings.mjs` builds [`inventory/`](inventory/README.md).
It parses source files instead of matching text with regular expressions:

- **`.ts` files** are parsed with the TypeScript compiler API.
- **`.vue` files** are parsed with `@vue/compiler-sfc`.
- **Plugin manifests and build config** are read directly.

## What it scans

| Source | Captured |
| --- | --- |
| Vue templates | Text nodes; static attributes except non-UI ones (`class`, `id`, `type`, `variant`, …); string literals inside `{{ }}` and `:bound` expressions |
| `<script>` / `.ts` | String and template literals that read as prose |
| `plugins/*/manifest.json` | `description`, navigation labels, settings labels and groups |
| `electron-builder*.yml`, `native/speech-helper/Info.plist` | macOS usage descriptions, copyright |
| `renderer/index.html` | `<title>` |

**Scanned roots:**

- `apps/desktop/src`
- `plugins/{github,jira}/{src,renderer}`
- `packages/{core,sdk,cli}/src`

**Excluded:**

- `*.test.ts` and `*.test-d.ts`
- Test setup files
- `.d.ts` files
- Database migrations and epoch tooling
- `apps/ios`

### Literals it skips

- Imports
- Type positions, such as union literal types
- Object keys
- Element-access indexes
- `===` / `!==` / `case` operands
- Logging calls
- Already-translated calls (`t()`, `$t()`)
- Arguments to APIs that take identifiers rather than copy: IPC channels, DOM queries, `cn()`/`cva()` class lists, `fs`/`path`/`child_process`, Drizzle, `localStorage`

### Heuristics that drop non-copy

- Tailwind class lists, CLI arguments, ids, and enum values. These are recognized as all-lowercase token runs containing `-`, `:`, `/` or `[`.
- URLs, paths, SQL, CSS, HTML and JS blobs, colors, and `camelCase`, `PascalCase`, and `CONSTANT` identifiers.
- HTTP verbs.

### How entries are labeled

**Kind** says where the string sits in the code:

| Kind | Where the string sits |
| --- | --- |
| `template-text` | Template text node |
| `attr:<name>` | Static template attribute |
| `bind:<name>` | Bound template attribute |
| `template-expr` | `{{ }}` interpolation |
| `toast` | Toast call |
| `native-dialog` | Native dialog call |
| `error` | `throw` / `new Error` |
| `prop:<key>` | Object property named `label`, `title`, `description`, … |
| `script` | Other script literals |

**Audience** decides how the plan treats the string:

| Audience | Rule |
| --- | --- |
| `agent` | Lives in `shared/prompts/`, matches prompt patterns or names an MCP tool, or is a non-error string in the agent-facing main-process files |
| `developer` | Is in `packages/`, or carries a `[tag]` log prefix |
| `user` | Everything else |

**Confidence** `low` (marked ⚠︎) means a multi-word string that is entirely
lowercase. Most of these are real copy, such as `git pull failed` and
`just now`. A few may be identifiers.

## Known gaps: review these by hand during extraction PRs

1. **Enum values rendered raw.** Some single lowercase words are shown to the user as-is. Examples:
   - GitHub PR state badges, which show `pull.state` (`open`, `merged`) and `checksState`
   - Merge method options (`squash`, `merge`, `rebase`)
   - Jira priority text
   - Session status words in some badges

   The extractor drops single lowercase words, because most of them are identifiers. Each extraction PR should grep its templates for `{{ x.status }}`, `{{ x.state }}`, and `textContent = value` and map those values to `t('…status.<value>')`.
2. **Capitalization done in code.** One example is ``value[0].toUpperCase() + value.slice(1)`` in the GitHub plugin's state filter. These look like identifiers to the extractor but produce copy.
3. **Strings built from fragments.** Plurals (`'s'` suffix), `·` separators, and sentences split around a `{{ }}` binding show up as separate entries. The fix is a single message with placeholders, not a translation of each fragment.
4. **Text from third parties shown verbatim.** This text cannot be localized at the source and is not counted:
   - Harness CLI output and SDK error text (Claude Code, Codex, OpenCode)
   - `git`, `gh`, and `jira` CLI output
   - Jira status names
   - Model display names from `getSupportedModels()`
5. **Strings from user and plugin data** are never in the inventory:
   - Role, agency, skill, and command names
   - Plugin manifest `name`
6. **Line numbers for bound expressions** point at the start of the expression, which can span several lines.
7. **`main-other` mixes user-facing and internal errors.** Plugin sandbox, broker, and protocol violations are listed as `user` but should stay in English (README §6.5). PR 2h does that triage.

## Planner extraction (PR 2d)

Planner UI text lives in `locales/en/planner.json`. Its remaining scanner hits
are routes and generated `TASK-` / `PL-` identifiers. Shared ScopeBar labels
and provider-unavailable text remain for PR 2g. Plan titles, step content,
agent identifiers, and provider status labels remain user or provider data.

The creation, execution, resume, revision, and job prompts now live in
`shared/prompts/planner.ts`; their output is unchanged and remains English.

## Agencies, roles, skills, and commands (PR 2e)

UI copy lives in the English `agencies`, `skills`, and `commands` catalogs.
Scope badges use translated labels while persisted scope values remain unchanged.
The role editor's example system-prompt placeholder is UI guidance, so it is
translated; saved prompts, command bodies, skill contents, and user names are not.

The remaining agency scanner hits are internal icon names (`Layers`), graph IDs,
pixel values, and the Unicode normalization form (`NFKD`). There are no remaining
scanner hits in the skills/commands area. Shared ScopeBar text and harness/model
labels, including dynamically reported effort values, remain for PRs 2g/2h.
