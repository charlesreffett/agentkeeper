# Packages — core, sdk, cli (developer-facing)

61 strings in 6 files. [Back to index](README.md)

## `packages/cli/src/cli.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 8 | script | developer | AgentKeeper plugin toolchain |

## `packages/cli/src/commands/dev.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 38 | error ⚠︎ | developer | invalid response |
| 46 | script | developer | Load a plugin into a running AgentKeeper instance for development |
| 47 | script | developer | Plugin directory (default: cwd) |
| 48 | script | developer | Unload a dev plugin by id |

## `packages/cli/src/commands/pack.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 45 | error | developer | ${…} must stay inside the plugin directory: ${…} |
| 48 | error | developer | ${…} does not exist. Build the plugin before packing: ${…} |
| 60 | error | developer | l10n/en.json is missing manifest strings: ${…} |
| 79 | script | developer | Pack a plugin directory into a .akp file |
| 80 | script | developer | Plugin directory (default: cwd) |
| 108 | script | developer | Plugin entry |
| 109 | script | developer | Renderer entry |

## `packages/core/src/harness/types.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 408 | error | developer | No harness registered |
| 410 | error | developer | Default harness '${…}' not found |
| 415 | error | developer | Harness '${…}' not registered |

## `packages/sdk/src/manifest.ts` (23)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 6 | script ⚠︎ | developer | control characters are not allowed |
| 8 | script | developer | NFC |
| 8 | script | developer | must use NFC normalization |
| 9 | script ⚠︎ | developer | control characters are not allowed |
| 26 | prop:message ⚠︎ | developer | too many settings fields |
| 27 | prop:message | developer | reserved settings key: ${…} |
| 51 | script | developer | Integrations |
| 61 | script ⚠︎ | developer | must be a relative path without traversal |
| 77 | script | developer | must use HTTPS |
| 102 | script | developer | NFC |
| 152 | script | developer | must be a canonical HTTP(S) origin pattern without a path (HTTP is limited to loopback) |
| 157 | script | developer | invalid plugin ID |
| 158 | script ⚠︎ | developer | control characters are not allowed |
| 159 | script ⚠︎ | developer | invalid semantic version |
| 160 | script ⚠︎ | developer | must be a relative path without traversal |
| 161 | script | developer | must be a package-relative PNG, JPEG, or WebP path |
| 167 | script ⚠︎ | developer | invalid semantic version |
| 182 | prop:message ⚠︎ | developer | duplicate entries are not allowed |
| 190 | prop:message ⚠︎ | developer | environment permission and declared variables must be provided together |
| 199 | prop:message ⚠︎ | developer | network permission and one or more origin patterns must be provided together |
| 204 | prop:message | developer | unknown renderer view: ${…} |
| 205 | prop:message | developer | unknown route: ${…} |
| 206 | prop:message | developer | UI declarations require ui permission |

## `packages/sdk/src/protocol.ts` (23)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 46 | error | developer | Payload exceeds ${…} bytes |
| 58 | error | developer | Payload exceeds maximum depth ${…} |
| 65 | error | developer | Payload contains a non-finite number |
| 74 | error | developer | Payload contains a circular reference |
| 77 | error | developer | Payload contains a non-plain object |
| 83 | error | developer | Payload contains too many collection entries |
| 90 | error | developer | Payload contains too many collection entries |
| 99 | error | developer | Payload contains unsupported ${…} value |
| 101 | error | developer | Payload exceeds ${…} bytes |
| 105 | script | developer | Payload |
| 118 | script | developer | Control characters are not allowed |
| 135 | prop:message | developer | Too many custom fields |
| 213 | script | developer | Network body is too large |
| 219 | prop:message | developer | Too many environment entries |
| 257 | script | developer | Invalid message |
| 261 | script | developer | Plugin message |
| 269 | script | developer | Stored value |
| 272 | error | developer | Stored value must be valid JSON |
| 277 | script | developer | Event payload |
| 283 | script | developer | Log metadata |
| 286 | script | developer | UI contribution |
| 289 | script | developer | Command result |
| 296 | script | developer | Host message |
