# Shared — labels and messages crossing main ↔ renderer

98 strings in 10 files. [Back to index](README.md)

## `apps/desktop/src/shared/file-mentions.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | script | user | ${…}⏎⏎Referenced file paths relative to the session cwd (contents are not included): ${…} |

## `apps/desktop/src/shared/i18n/catalog-check.ts` (11)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 58 | script ⚠︎ | developer | missing en catalog |
| 65 | script | developer | ${…}: unknown catalog directory |
| 70 | script | developer | ${…}: overlay has no ${…} base catalog |
| 74 | script | developer | ${…}: missing ${…} |
| 80 | script | developer | ${…}: unknown key ${…} |
| 84 | script | developer | ${…}: ${…} does not compile: ${…} |
| 87 | script | developer | en: ${…} has ${…} plural branches; English uses one \| other |
| 91 | script | developer | ${…}: ${…} placeholders {${…}} differ from {${…}} |
| 96 | script | developer | ${…}: ${…} has ${…} plural branches; expected ${…} |
| 98 | script | developer | ${…}: ${…} repeats the ${…} text; delete it from the overlay |
| 100 | script | developer | ${…}: ${…} is still English; translate it or add it to the untranslated allowlist |

## `apps/desktop/src/shared/i18n/format.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 69 | script | developer | USD |
| 95 | script | developer | du\|${…}\|${…} |

## `apps/desktop/src/shared/i18n/locales.ts` (27)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 22 | script | developer | English (US) |
| 22 | script | developer | American English |
| 23 | script | developer | English (UK) |
| 23 | script | developer | British English |
| 24 | script | developer | Russian |
| 25 | script | developer | Ukrainian |
| 26 | script | developer | Español (España) |
| 26 | script | developer | European Spanish |
| 27 | script | developer | Español (Latinoamérica) |
| 27 | script | developer | Latin American Spanish |
| 28 | script | developer | Français (France) |
| 28 | script | developer | French |
| 29 | script | developer | Français (Canada) |
| 29 | script | developer | Canadian French |
| 39 | script | developer | GB |
| 39 | script | developer | UK |
| 39 | script | developer | AU |
| 39 | script | developer | NZ |
| 39 | script | developer | IE |
| 39 | script | developer | IN |
| 39 | script | developer | ZA |
| 39 | script | developer | SG |
| 39 | script | developer | HK |
| 39 | script | developer | MT |
| 39 | script | developer | PK |
| 39 | script | developer | NG |
| 39 | script | developer | KE |

## `apps/desktop/src/shared/session-context.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | script | user | Image description:  |
| 51 | script | user | Requirements and decisions |
| 52 | script | user | Progress and open work |
| 53 | script | user | Recent conversation |

## `apps/desktop/src/shared/theme.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | constant | user | 'Inter Variable', InterVariable, Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif |
| 50 | constant | user | ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace |
| 54 | prop:label | user | Default (Inter) |
| 55 | prop:label | user | Match system |
| 57 | prop:label | user | Dyslexia-friendly (OpenDyslexic) |

## `apps/desktop/src/shared/themePresets.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 15 | prop:label | user | Graphite |
| 20 | prop:label | user | Paper |
| 28 | prop:label | user | Forest |
| 36 | prop:label | user | Dusk |
| 44 | prop:label | user | High contrast |

## `apps/desktop/src/shared/transcript-grouping.ts` (40)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 117 | script | user | ${…}-phase-0 |
| 149 | script | user | ${…}-phase-${…} |
| 256 | script | user | Thinking… |
| 312 | script | user | Read |
| 312 | script | user | Reading |
| 313 | script | user | Created |
| 313 | script | user | Creating |
| 314 | script | user | Wrote |
| 314 | script | user | Writing |
| 315 | script | user | Edited |
| 315 | script | user | Editing |
| 316 | script | user | Deleted |
| 316 | script | user | Deleting |
| 318 | script | user | Ran |
| 318 | script | user | Running |
| 320 | script | user | Fetched |
| 320 | script | user | Fetching |
| 323 | script | user | for ${…}${…} |
| 323 | script | user |  in ${…} |
| 324 | script | user | Searched |
| 324 | script | user | Searching |
| 324 | script | user | Ran |
| 326 | script | user | Listed |
| 326 | script | user | Listing |
| 329 | script | user | Delegated |
| 329 | script | user | Delegating |
| 332 | script | user | Called |
| 332 | script | user | Calling |
| 344 | script ⚠︎ | user | system event |
| 344 | script ⚠︎ | user | system events |
| 348 | script | user | Changed |
| 348 | script | user | Changing |
| 348 | script | user | Ran |
| 348 | script | user | Running |
| 349 | script | user | Ran |
| 349 | script | user | Running |
| 349 | script | user | Received |
| 349 | script | user | Receiving |
| 349 | script | user | Called |
| 349 | script | user | Calling |

## `apps/desktop/src/shared/transcript-history.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | script | user | Prior conversation for context only. Check the current workspace before continuing. The current request follows the closing tag. |

## `apps/desktop/src/shared/voice-settings.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 30 | script | user | Control+Space |
| 30 | script | user | Alt+Space |
