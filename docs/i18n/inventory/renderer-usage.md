# Renderer — usage

137 strings in 7 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/components/usage/UsageBreakdownTable.vue` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | prop:label | user | Cost / API value |
| 50 | prop:label | user | Tokens |
| 51 | prop:label | user | Requests |
| 57 | template-text | user | Breakdown |
| 68 | template-text | user | Share |
| 69 | attr:title | user | Cache reads as a share of all input |
| 69 | template-text | user | Cache hit |
| 74 | template-text | user | No usage in this period. |
| 106 | bind:aria-label | user | Details for ${…} |
| 111 | attr:title | user | No published price for this model |
| 111 | template-text | user | unpriced |
| 125 | template-text | user | Total |

## `apps/desktop/src/renderer/src/components/usage/UsageLimitsStrip.vue` (15)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 27 | script | user | Reset ${…} · no newer reading |
| 28 | script | user | ${…}% used |
| 29 | script | user | resets ${…} |
| 30 | script ⚠︎ | user | limit reached |
| 31 | script | user | at this rate, limit ~${…} |
| 32 | script | user | on pace for ~${…}% |
| 43 | template-text | user | Plan limits |
| 43 | template-text | user | · right now |
| 50 | template-text | user | Refresh limits |
| 61 | template-text | user | Reading… |
| 62 | template-text | user | Updated |
| 71 | template-text | user | Over pace |
| 73 | template-text | user | On pace |
| 90 | bind:title | user | ${…}% of the window has passed |
| 98 | template-text | user | The tick on each bar marks how much of the window has passed; usage left of it is on pace. |

## `apps/desktop/src/renderer/src/components/usage/UsageModelSheet.vue` (27)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 36 | script | user | Unpriced |
| 37 | prop:label | user | Processed tokens |
| 38 | prop:label | user | Effective $ / 1M tokens |
| 39 | prop:label | user | Cache hit rate |
| 40 | prop:label | user | Requests |
| 41 | prop:label | user | Output tokens |
| 54 | script | user | Input |
| 54 | script | user | Cache read |
| 54 | script | user | Cache write |
| 54 | script | user | Output |
| 70 | script | user | codex resume ${…} |
| 70 | script | user | claude --resume ${…} |
| 71 | script | user | cd ${…} && ${…} |
| 77 | toast | user | Resume command copied |
| 79 | toast | user | Could not copy to the clipboard |
| 86 | script | user | /sessions/${…} |
| 113 | bind:label | user | Cost by token type |
| 113 | bind:label | user | Tokens by type (no published price) |
| 116 | template-text | user | Top projects |
| 128 | template-text | user | Sessions using this model |
| 129 | template-text | user | · session totals, most costly first |
| 131 | template-text | user | No sessions in this period. |
| 137 | template-text | user | outside |
| 149 | template-text | user | Open |
| 158 | template-text | user | Resume command |
| 163 | template-text | user | more |
| 163 | template-text | user | with smaller totals. |

## `apps/desktop/src/renderer/src/components/usage/UsageStackedChart.vue` (17)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 74 | template-expr | user | Hourly |
| 74 | template-expr | user | Daily |
| 74 | template-expr ⚠︎ | user | processed tokens |
| 82 | template-expr | user | Show chart |
| 82 | template-expr | user | Show as table |
| 86 | attr:aria-label | user | Legend |
| 103 | bind:aria-label | user | ${…} per ${…} by series; use Show as table for values |
| 103 | bind:aria-label | user | Cost |
| 103 | bind:aria-label | user | Tokens |
| 152 | template-text | user | Total |
| 155 | template-text | user | No usage |
| 162 | template-expr | user | Cost |
| 162 | template-expr | user | Processed tokens |
| 162 | template-text | user | per |
| 165 | template-expr | user | Hour |
| 165 | template-expr | user | Day |
| 167 | template-text | user | Total |

## `apps/desktop/src/renderer/src/lib/usageFormat.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 1 | script | user | USD |
| 2 | script | user | USD |
| 43 | constant | user | Estimated cost / API value |
| 44 | constant | user | API-key sessions: estimated spend. Subscription sessions: API-equivalent value, not an additional charge. History may include both. Amounts use reported costs where available, otherwise published API rates, and may differ from your bill. |

## `apps/desktop/src/renderer/src/lib/usagePace.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 62 | script | user | ${…} wk |
| 63 | script | user | Week |

## `apps/desktop/src/renderer/src/views/UsageView.vue` (60)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 47 | prop:title | user | Past 24 hours |
| 48 | prop:title | user | Past 7 days |
| 49 | prop:title | user | Past 30 days |
| 50 | prop:title | user | Past 90 days |
| 51 | prop:title | user | Past year |
| 63 | prop:label | user | Cost |
| 64 | prop:label | user | Tokens |
| 67 | prop:label | user | Model |
| 68 | prop:label | user | Harness |
| 69 | prop:label | user | Project |
| 70 | prop:label | user | Source |
| 71 | prop:label | user | Role |
| 72 | prop:label | user | Agency |
| 78 | script | user | Group |
| 102 | prop:label | user | Other |
| 110 | prop:label | user | Input |
| 111 | prop:label | user | Cache read |
| 112 | prop:label | user | Cache write |
| 113 | prop:label | user | Output |
| 140 | script | user | vs prior ${…} |
| 153 | prop:label | user | Processed tokens |
| 156 | prop:label | user | Cache hit rate |
| 157 | prop:hint | user | Cache reads as a share of all input tokens. |
| 160 | script | user | ${…} prior |
| 164 | prop:label | user | Requests |
| 177 | script | user | ${…} tokens are on models with no published price and are excluded from cost. |
| 180 | script | user | History starts ${…}; earlier usage was not kept. |
| 183 | script | user | Before ${…}, only sessions run in AgentKeeper are counted. |
| 191 | script | user | Reading transcripts ${…} / ${…} |
| 191 | script | user | Reading transcripts… |
| 192 | script | user | Last scan failed: ${…} |
| 193 | script | user | Updated ${…} |
| 193 | script | user | Not scanned yet |
| 201 | template-text | user | Usage |
| 203 | attr:label | user | Period |
| 204 | attr:label | user | Metric |
| 205 | template-text | user | Group by |
| 214 | template-text | user | Showing the |
| 214 | template-expr | user |  in ${…} |
| 214 | template-expr ⚠︎ | user |  across all projects |
| 214 | template-text | user | , including sessions run outside AgentKeeper. |
| 221 | attr:aria-label | user | Rescan transcripts |
| 222 | attr:title | user | Rescan transcripts |
| 238 | attr:aria-label | user | Totals |
| 253 | template-text | user | No prior period |
| 268 | attr:aria-label | user | Composition |
| 269 | bind:label | user | ${…} by ${…} |
| 269 | bind:label | user | Cost |
| 269 | bind:label | user | Tokens |
| 270 | attr:label | user | Tokens by type |
| 276 | bind:group-label | user | Harness / model |
| 284 | template-text | user | Estimated cost / API value per task |
| 285 | template-text | user | AgentKeeper sessions linked to a work item; whole-session totals for sessions active in this period. |
| 291 | template-text | user | Task |
| 292 | template-text | user | Cost |
| 293 | template-text | user | Tokens |
| 294 | template-text | user | Sessions |
| 321 | bind:range-label | user | Past ${…}${…} |
| 321 | bind:range-label ⚠︎ | user | 24 hours |
| 321 | bind:range-label | user | ${…} days |
