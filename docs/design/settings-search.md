# Settings search

Comparison checked December 19, 2026:

- T3 Code searches settings across categories and includes keybindings. Its reported exact-row-title search regression reinforces that visible setting names must be searchable: https://github.com/pingdotgg/t3code/pull/27540
- Claude Code's `/config` opens a settings list with search focused, favoring immediate keyboard filtering: https://www.heropy.dev/en/p/VTowf9 . The official settings documentation confirms the configuration entry point: https://code.claude.com/docs/en/settings
- Codex desktop exposes “Search settings…” beside category navigation (screenshots in https://downloads.flaviocopes.com/books/codex-handbook.pdf). Public documentation describes settings entry points but does not establish its matching or ranking algorithm: https://learn.chatgpt.com/docs/developer-settings?surface=cli

AgentKeeper searches translated titles, descriptions, and category names across sections. All query words must match; title phrases rank first. Matching ignores case and accents. Enabled plugin settings pages participate by page name; plugin-owned fields and dynamically generated harness configuration fields are not indexed.

`settingsSearchEntries.json` lists stable translation keys and section paths. Each indexed heading or label has a corresponding `data-setting-key` anchor. Add entries and anchors together when adding settings; the search test checks their connection. Results navigate with a URL hash, preserve the settings return destination, and scroll, focus, and highlight the target after async content arrives. Conditional controls remain conditional; selecting one while it is hidden opens its section without changing settings.

## Expanded matching

Search vocabulary is curated in `settings.searchTerms` in each locale catalog, with English aliases available alongside localized phrases. `settingsSearchConcepts.ts` connects this vocabulary to stable setting keys. These concepts provide synonyms and rule-based semantic intent matching (for example, “make text bigger” → font size or “stop making noise” → notification sound). This is a bounded, offline semantic layer, not an embedding model or general natural-language understanding. Unsupported paraphrases may return no results.

Ranking favors exact titles, title phrases, and literal description/category matches over keyword and fuzzy matches. Every query term must still match. Typo tolerance uses optimal-string-alignment distance, including adjacent transpositions: no fuzzy edits for words shorter than four characters, one edit for four to seven characters, and two for longer words. Literal substring matching remains available. Queries longer than 256 characters return no matches to bound fuzzy work.
