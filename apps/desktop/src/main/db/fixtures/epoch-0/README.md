# Epoch-0 historical fixtures

These SQL dumps were produced by the released migration runner and migrations
`001` through `008` at commit `f6b85bd`, not by the consolidated epoch-0
compatibility module that the tests exercise.

- `revision-N.sql` is a database migrated through revision `N`, with
  representative rows inserted after each revision became available.
- `prerelease-unjournaled.sql` is a revision-8 schema without `app_migrations`.
- `expected-revision-8-data.json` is the table data each `revision-N` fixture
  contained after the released runner upgraded it to revision 8.

Do not regenerate these files from the current code. They are evidence of what
released builds wrote. Add new fixtures for new released shapes instead.
