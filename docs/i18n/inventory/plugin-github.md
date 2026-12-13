# Plugin — GitHub

95 strings in 5 files. [Back to index](README.md)

## `plugins/github/manifest.json` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 7 | manifest:description | user | GitHub work items via the GitHub REST API |
| 40 | manifest:navigation.label | user | GitHub |
| 49 | manifest:settings.label | user | GitHub |
| 52 | manifest:settings.group | user | Integrations |

## `plugins/github/renderer/index.ts` (47)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 31 | script | user | Provider not available |
| 32 | script | user | ${…}m ago |
| 32 | script | user | ${…}h ago |
| 32 | script | user | ${…}d ago |
| 42 | script | user | Loading pull requests… |
| 51 | script | user | ${…} pull requests · ${…} |
| 51 | script | user | No project selected |
| 51 | script | user | GitHub pull requests |
| 52 | script | user | No GitHub projects |
| 57 | script | user | Search pull requests |
| 59 | script | user | No registered projects have a GitHub remote. |
| 59 | script | user | No pull requests match these filters. |
| 68 | script | user | ← Pull requests |
| 70 | script | user | Refresh |
| 71 | script | user | Start session |
| 72 | script | user | Open on GitHub ↗ |
| 73 | script | user | Merge |
| 74 | script | user | ${…} files |
| 75 | script | user | Conversation |
| 75 | script | user | Checks |
| 75 | script | user | Reviews |
| 83 | script | user | No conversation yet. |
| 84 | script | user | Leave a comment… |
| 84 | script | user | Comment |
| 90 | script | user | No checks reported. |
| 92 | script | user | Details ↗ |
| 96 | script | user | No reviews yet. |
| 98 | script | user | Comment |
| 98 | script | user | Approve |
| 98 | script | user | Request changes |
| 99 | script | user | Review summary… |
| 99 | script | user | Submit review |
| 103 | script | user | Loading pull request… |
| 104 | script | user | Loading work item… |
| 104 | error | user | Work item not found |
| 104 | script | user | Start session |
| 104 | script | user | *No description.* |
| 107 | script | user | A GitHub token is stored in the OS keychain. |
| 107 | script | user | Connect GitHub directly with a fine-grained access token. |
| 108 | script | user | Enter a new token to replace the stored token |
| 108 | script | user | GitHub fine-grained access token |
| 109 | script | user | Test connection |
| 109 | script | user | Save token |
| 109 | script | user | Remove saved token |
| 109 | script | user | Create token ↗ |
| 114 | script | user | Plugin settings |
| 114 | script | user | GitHub connection |

## `plugins/github/src/github-cli.ts` (20)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | error | user | Add a GitHub access token in GitHub settings. |
| 39 | script | user | Bearer ${…} |
| 47 | error | user | GitHub API ${…}: ${…} |
| 64 | error | user | Enter a GitHub access token. |
| 74 | error | user | GitHub API ${…}: ${…} |
| 77 | script | user | GitHub user |
| 216 | script | user | /repos/${…}/${…}/issues?${…} |
| 222 | script | user | /repos/${…}/${…}/issues/${…} |
| 246 | script | user | /repos/${…}/${…}/issues/${…} |
| 254 | script | user | /repos/${…}/${…}/pulls?${…} |
| 272 | script | user | /repos/${…}/${…}/pulls/${…} |
| 275 | script | user | /repos/${…}/${…}/pulls/${…}/reviews |
| 329 | error | user | Add a GitHub access token in GitHub settings. |
| 330 | script | user | Bearer ${…} |
| 331 | error | user | GitHub API ${…}: ${…} |
| 337 | script | user | /repos/${…}/${…}/pulls/${…} |
| 357 | script | user | /repos/${…}/${…}/issues/${…}/comments |
| 367 | script | user | /repos/${…}/${…}/pulls/${…}/reviews |
| 376 | script | user | /repos/${…}/${…}/pulls/${…}/merge |
| 381 | script | user | /repos/${…}/${…}/pulls |

## `plugins/github/src/github-provider.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 25 | script | user | Closed |
| 25 | script | user | Open |
| 35 | script | user | Merged |
| 35 | script | user | Closed |
| 35 | script | user | Open |
| 36 | prop:label | user | GitHub pull request |
| 72 | error | user | Unknown GitHub work item |

## `plugins/github/src/index.ts` (17)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 53 | error | user | Select an AgentKeeper project with a GitHub repository |
| 61 | prop:label | user | Get GitHub connection settings |
| 62 | prop:label | user | Test GitHub access token |
| 67 | prop:label | user | Save GitHub access token |
| 69 | error | user | A GitHub access token is required |
| 76 | prop:label | user | Remove saved GitHub token |
| 82 | prop:label | user | List AgentKeeper projects with GitHub repositories |
| 87 | prop:label | user | List GitHub pull requests |
| 93 | prop:label | user | Get GitHub pull request |
| 94 | prop:label | user | Get GitHub pull request diff |
| 95 | prop:label | user | Get GitHub pull request checks |
| 96 | prop:label | user | Get GitHub pull request comments |
| 97 | prop:label | user | Comment on GitHub pull request |
| 98 | prop:label | user | Review GitHub pull request |
| 99 | prop:label | user | Merge GitHub pull request |
| 100 | prop:label | user | Create GitHub pull request |
| 101 | prop:label | user | Get GitHub issue |
