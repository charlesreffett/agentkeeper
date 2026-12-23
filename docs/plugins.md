# Plugin authoring and distribution

AgentKeeper plugins are separately installed packages. A clean desktop installation
contains the plugin host but no provider integrations; the official GitHub and Jira
plugins are built and published as `.akp` artifacts by the release pipeline.

## Package structure

Every plugin has a `manifest.json`, a package metadata file, and self-contained build
outputs. The manifest names the Node entry point and, when the plugin has a UI, its
browser renderer:

```text
manifest.json
package.json
dist/index.js
dist/renderer.js
l10n/en.json        # optional; required when the manifest uses %key% strings
```

Backend output must not depend on workspace packages or undeclared files outside the
archive. Renderer output is a browser bundle loaded in a sandboxed iframe. The packer
rejects entry paths that escape the plugin directory or refer to files that are not
included in the archive.

Plugin backend builds bundle runtime helpers imported from `@agentkeeper/sdk`; the
installed artifact does not load the SDK package from AgentKeeper. The sandbox
bootstrap and host bridge are application-owned and are injected by the host rather
than bundled by plugins.

SDK releases track the AgentKeeper application contract. Plugins use the manifest's
`min_app_version` as their single compatibility declaration and set it to the first
AgentKeeper release that provides every SDK API they use. The host applies this field
when selecting updates and before activation. A separate SDK-version manifest field
would duplicate that contract.

The built-in examples live in `plugins/github` and `plugins/jira`. They import the
host contract only from `@agentkeeper/sdk`; plugins must never import desktop or core
implementation files.

Plugin backends run in a hidden, sandboxed Chromium renderer and Web Worker with Node
integration disabled. They receive capabilities through a narrow host protocol and
have no direct Node.js or filesystem API. Persistent data must use `ctx.storage`,
credentials must use `ctx.secrets`, and project discovery must use `ctx.projects`.
Network access is granted only to plugins declaring `network` and is routed through
the host's allowlisting broker.

Plugins may request selected host environment variables by declaring the
`environment` permission and listing exact uppercase variable names in
`environment.variables`. They read those values through `ctx.environment.get(name)`;
the values are never copied into the plugin process environment, and undeclared names
are rejected by the host. Plugin settings may override a retrieved value locally
without changing the host environment.

Subprocess creation, worker threads, and native addons are denied by default. A
plugin that genuinely needs to execute local programs must declare `nativeProcess`;
this grants arbitrary user-level process execution and is shown as a high-risk
permission during install. Programs launched under that permission execute with the
user's filesystem access, so `nativeProcess` subsumes filesystem isolation in
practice.

See [Plugin trust and isolation](plugins/security.md) for the supported installation
sources, permission lifecycle, update integrity checks, renderer guarantees, and the
limits of the current isolation model.

## Commands

From the repository root:

```bash
pnpm build:plugins
pnpm typecheck:plugins
pnpm verify:plugin-packages
pnpm pack:plugins
```

`pack:plugins` produces a versioned `.akp` beside each plugin. These archives are
ignored by Git. To package one plugin directly, build the CLI and run:

```bash
pnpm --filter @agentkeeper/cli build
pnpm --filter @agentkeeper/cli exec node dist/cli.cjs pack --dir ../../plugins/github
```

During development, open Plugins and choose **Load unpacked**. To test the distributable
artifact, choose **Install from AKP** and select the generated archive. Installation
shows the permissions requested by the manifest before activation.

## Manifest-owned UI

Provider navigation, routes, and settings are manifest contributions. A renderer
registers the view IDs named by `renderer.views`; the desktop maps them through the
generic plugin route. Provider-specific pages must not be added to the desktop router
or compiled as host Vue components.

See [Plugin UI contribution contract](plugins/ui-contributions.md) for the
namespace rules, lifecycle model, and rationale for manifest-owned surfaces.

The iframe receives `window.agentkeeperPlugin` (typed as `PluginRendererApi` in
`@agentkeeper/sdk`), which provides:

- `getRoute()` and `onRouteChanged()` for plugin-local routing
- `navigate(path)` for navigation within the plugin
- `invoke(command, args)` for commands registered by that plugin
- `openExternal(url)` for an explicit browser handoff
- `startSession(itemId, projectPath?)` to ask the host to compose a session for a
  work item owned by the plugin
- `getWorkItemSessions(itemId?)` for provider-scoped session history
- `openSession(sessionId)` to navigate to a validated provider-owned session
- `getTheme()` and `onThemeChanged(listener)` for the host theme; the same tokens are
  also applied as CSS custom properties on the iframe's `<html>` (see the
  [renderer guide](plugin-author/v1/renderer.md#theming))
- `getLocale()` and `onLocaleChanged(listener)` for the UI language and regional
  format. Plugins ship `l10n/<tag>.json` catalogs, and manifest labels may be
  `%key%` references to them (see the
  [localization guide](plugin-author/v1/localization.md))

The host owns session creation, project/role/agency selection, worktrees, and session
navigation. Plugins supply only the work-item ID and an optional suggested registered
project. Session history is filtered by the plugin's registered work-item provider so a
plugin cannot inspect another provider's sessions.

## Provider capabilities

The GitHub plugin uses the authenticated `gh` CLI and discovers repositories from
registered AgentKeeper projects. It includes PR filtering, detail and Markdown views,
checks, reviews, comments, merge actions, and session workflows. PR diff rendering is
not currently part of the plugin.

The Jira plugin uses the user's `jira` CLI. Its settings page accepts an optional CLI
path and maps Jira projects to registered AgentKeeper projects. It includes board
filtering and grouping, issue detail and Markdown views, transitions, comments, ticket
creation, and session workflows.

## Release pipeline

Release Please treats GitHub and Jira as independent release components. When a plugin
release is created, `.github/workflows/publish-plugin.yml` builds and packs it, uploads
the versioned `.akp` and update manifest to that release, and updates a stable feed
release. Each plugin's `update_url` points at its stable feed rather than at the desktop
release.

Before publishing a plugin change, run:

```bash
pnpm typecheck
pnpm -r test
pnpm build
pnpm verify:plugin-packages
pnpm pack:plugins
```

Keep plugin versions and release configuration aligned whenever the package format or
feed location changes.

## Pull request feedback

Open **Git Changes** in a project session and choose **Link a pull request**.
Select the repository and an open PR. The link is local to this desktop session
and follows the session across restarts. Unlinking removes the association
without changing the remote PR. Projects without a matching active provider
keep their usual Git controls.

* **Investigate failures** and **Fix failed checks** append a draft to chat.
  Select specific failed checks or leave them unchecked to include all failures.
  Use **Load log** first to include an excerpt. Review the draft for sensitive
  content before sending. The GitHub plugin uses the GitHub CLI for Actions
  logs and needs Actions read access. Other CI providers may only supply links.
* **Address review comments** includes selected current threads or all current
  unresolved threads by default. The selected PR must still match the working
  branch by name. Verify the checkout and commit before applying changes,
  especially for forks. The app does not switch branches or pull revisions.
* **Post reply**, **Resolve thread**, and **Request review** send separate
  confirmed requests. Reviewer usernames are comma-separated. Drafting a fix
  does not post feedback, push commits, or resolve a discussion.
* Linked PRs refresh every five minutes while the desktop query is active.
  Failed checks and current unresolved threads appear in **Inbox**. Refresh
  manually after a push to inspect new results. Closed or merged PRs leave
  the Inbox but stay linked until removed.

### Provider contract

Implement the SDK's `PullRequestProvider` methods as commands named
`<pluginId>.pullRequestProvider.<method>`. The desktop matches the remote's
provider ID to an active plugin registering `list` and `get`. The other
commands are `logs`, `reply`, `resolve`, and `requestReview`. Providers
must validate repository and PR identity, revision and target IDs before
performing operations. Provider credentials stay in the plugin.

The GitHub implementation reads up to 100 open PRs, 100 checks and 100
review threads, with the last 20 comments per thread. It emits internal
PR events on observed transitions. These snapshots can miss intermediate
changes. The events do not by themselves start workflows.
