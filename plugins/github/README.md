# GitHub account routing

In GitHub integration settings, choose **Saved tokens** or **Share ghx account
routing**. Existing single-token installations keep their default token.

Saved-token rules contain one `pattern login` pair per line. Exact repositories
win over owners, which win over `*`; matching ignores case. Save a token for each
referenced login. An unavailable mapped token fails instead of using another
identity. Unmatched repositories use the existing default token.

In ghx mode, AK uses `ghx account which --for owner/repo --json` for every target
repository and retrieves that login's stored credential through `ghx auth token`.
This requires the enhanced wrapper and accounts previously authenticated through
`gh auth login`. The default executable is `gh` (ghx installed as gh). Set the executable path
if your wrapper has another name or is not on the desktop app's PATH.
The plugin requires the nativeProcess permission for this integration.

The wrapper's account mappings are the source of truth in ghx mode; AK's saved
rules and tokens are ignored. Neither mode changes gh's global active account.
The Check account buttons show the authenticated login for registered repositories.
Credentials stay out of renderer responses and account resolution JSON.

For shell commands against another repository, pass
`ghx --target-repo owner/repo <command>`. This selects credentials only; also pass
`gh`'s own repository argument when needed to select the command's destination.
Plain gh commands use ghx only when the wrapper is installed as gh. AK does not
modify agent shell environments or install credential helpers.
