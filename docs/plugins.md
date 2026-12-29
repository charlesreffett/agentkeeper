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

Plugin backends run in a sandbox without Node.js or filesystem APIs. In the desktop
that is a hidden Chromium renderer and Web Worker; in a runtime it is a locked-down
Node process that offers the same globals. They receive capabilities through a narrow
host protocol. Persistent data must use `ctx.storage`, credentials must use
`ctx.secrets`, and project discovery must use `ctx.projects`.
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

## Where the backend runs

AgentKeeper has a client (the desktop) and a runtime, which runs sessions on this
computer or on a server. `backend_placement` in the manifest says which of them runs
the plugin's backend:

| Value | Backend runs in | Choose it when |
| --- | --- | --- |
| `client` (default) | The desktop | The plugin serves the person, not a repository. An email reader is an example. |
| `runtime` | The runtime of the machine | The plugin needs the checkout, or programs such as `gh` and `git`, on the machine that holds the project. |
| `both` | Both, each with its own state | Each side has its own work. The runtime answers commands first; the desktop answers those the runtime's backend does not register. |

The UI always runs in the desktop and reaches its backend through
`agentkeeperPlugin.invoke` wherever that is. `ctx.placement` tells a backend which side
it is on (`client` or `runtime`). Set `min_app_version` to a release that knows the
field: earlier releases reject the manifest.

- **Projects** are those of the machine the backend runs on. For a plugin that runs in
  the desktop, that is this computer.
- **Programs, environment variables, secrets, storage, and settings** belong to the
  machine and account the backend runs on. Only settings can be copied, and only on
  request; see [Setting up a plugin on another machine](#setting-up-a-plugin-on-another-machine).
- **Every machine** has its own copy of a runtime plugin, and all of them work at the
  same time. A view shows one machine; when several have the plugin, a menu above the
  view switches between them. A session's tabs and pull request use the copy on the
  session's machine, and nothing falls back to another one. The desktop keeps
  the reviewed package. When a server lacks it or has an older version, the Plugins page
  says so and offers to install it there. The package goes over the runtime connection,
  and the server checks its size, SHA-256, manifest, and minimum version again.
- **Removing** a plugin while **Settings for** shows a server removes that server's copy
  only.
- **Load unpacked** works for runtime plugins only with the runtime on this computer,
  since a server cannot read the folder.

### Setting up a plugin on another machine

A setting in `settings_schema` can say what it holds with the optional `kind`:

| `kind` | Meaning | Copied to another machine |
| --- | --- | --- |
| `plain` | Safe to show and to use anywhere, such as a site URL | Offered |
| `machine` | Belongs to one computer, such as a path or program | No |
| `secret` | A credential | Never |
| not declared | Unknown, except that a boolean or a field with an `enum` counts as `plain` | No |

- After an install on a server, the desktop lists the settings this computer has and the
  server lacks, with their values, and copies those the user keeps selected. It names the
  ones it leaves out and why. The same list is in the plugin's menu as **Copy settings from
  this computer**. A value already set on the server is never replaced.
- When the two machines have different versions, the stricter `kind` counts. A `plain`
  value that looks like a credential, a local path, or a loopback address stays behind.
- Everything else a plugin puts in `ctx.storage`, such as project mappings, stays too.
- A `secret` setting must be a string without `default` or `enum`, and needs the `secrets`
  permission. The backend reads it with `ctx.secrets.get('<setting name>')`; it is never in
  `ctx.config`. The settings form shows whether it is set and can replace or remove it, but
  AgentKeeper has no call that reads it back. A value that an earlier release kept in
  `ctx.storage` under the same name moves to the secrets store when the plugin starts.
- `settings.changed` fires after a setting or secret changes. Its `config` has all stored
  settings without secrets, so read secrets again in the handler. Subscribe before the
  first connection attempt: on a new machine the credentials arrive after activation.
- The Plugins page names, for each machine, `required` settings without a value, secrets
  that are not set, and a failed sign-in, with a button that opens the settings on that
  machine. A plugin reports a failed sign-in by emitting `plugin.unhealthy` with the reason
  `auth`, and `plugin.healthy` once it works. A manifest cannot declare a required program.

`kind` is optional and older plugins keep working. AgentKeeper releases from before the
field reject a manifest that has it, so set `min_app_version`.

GitHub and Jira run in the runtime, so on a server they use its repositories and its
`gh` and `jira` logins.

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

### Creating a pull request

Choose **Create pull request** in **Git Changes** when the session has no linked PR.
Base branch, title, description, and draft state are editable.

* The base starts as the branch the worktree was created from, else the default branch.
  The form refuses the default branch and a detached HEAD, and says how many
  uncommitted files stay out of the PR.
* **Suggest title and description** sends the commits, the linked work item's reference
  and title, and at most 40,000 characters of the diff to the session's agent, without
  tools. The answer fills empty fields; text you typed is replaced only when you ask.
* **Push and create** pushes the branch under its own name, sets its upstream if it has
  none or tracks its base, and never forces. The remote is `branch.<name>.pushRemote`,
  `remote.pushDefault`, the branch's own upstream, or `origin`, in that order. As with the
  other push buttons, your click is the approval: `review_push` gates agents only.
* After a failed push or request the text stays, and the button can be used again. The
  text is kept until AgentKeeper's window closes or reloads.
* Git and the plugin run on the project's machine. When the GitHub plugin there is
  missing, off, or too old, the panel says so. The desktop never calls GitHub itself.

### Provider contract

Implement the SDK's `PullRequestProvider` methods as commands named
`<pluginId>.pullRequestProvider.<method>`. The desktop matches the remote's
provider ID to an active plugin registering `list` and `get`. The other
commands are `logs`, `reply`, `resolve`, `requestReview`, and the optional
`create`; without it the panel asks for a plugin update. `create` gets a branch
that is already pushed, with `headRepo` when that is in another repository, and
must emit `pullRequest.opened` once. Providers
must validate repository and PR identity, revision and target IDs before
performing operations. Provider credentials stay in the plugin.

The GitHub implementation reads up to 100 open PRs, 100 checks and 100
review threads, with the last 20 comments per thread. It emits internal
PR events on observed transitions. These snapshots can miss intermediate
changes. The backend looks for them every five minutes without a window; reads
by the desktop share the same state. `reviewReceived` and `changesRequested`
carry a `reviewId`, so a host can handle each review once. Workflows can start
on `merged`, `opened`, `checksFailed`, `reviewReceived`, and
`changesRequested`; see
[Automatic runs](workflows.md#provider-events).
