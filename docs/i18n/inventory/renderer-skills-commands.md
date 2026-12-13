# Renderer — skills and commands

98 strings in 2 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/views/CommandsView.vue` (33)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 68 | script | user | Describe the command first. |
| 138 | script | user | ID is required. |
| 142 | script | user | ID must be lowercase letters, digits, and dashes. |
| 167 | native-dialog | user | Remove command "/${…}" (${…})? |
| 218 | template-text | user | New command |
| 223 | template-text | user | Loading… |
| 227 | template-text | user | No commands yet. Create one — they live in |
| 229 | template-text | user | (project) or |
| 231 | template-text | user | (global). |
| 255 | template-text | user | read-only |
| 256 | template-text | user | shared |
| 257 | template-text | user | conflict |
| 276 | template-text | user | Contributed by an installed Claude Code plugin. Available in all AgentKeeper sessions — use it by typing |
| 278 | template-text | user | in the session input. |
| 285 | template-text | user | Select a command to edit, or create a new one. |
| 290 | template-text | user | ID (slash command name) |
| 294 | attr:placeholder | user | my-command |
| 301 | template-text | user | Harness registrations: |
| 301 | template-expr | user | AgentKeeper only |
| 302 | template-text | user | Make shared |
| 303 | template-text | user | Resolve the same-ID conflict before sharing. |
| 307 | template-text | user | Generate with AI |
| 312 | attr:placeholder | user | Describe what this command should do… |
| 322 | template-expr | user | Generating… |
| 322 | template-expr | user | Generate |
| 328 | template-text | user | Body (markdown) |
| 332 | attr:placeholder | user | # My Command⏎⏎Describe what this command does… |
| 335 | template-text | user | First H1 heading becomes the display name. Use |
| 337 | template-text | user | to capture input after the slash command. |
| 362 | template-text | user | Delete |
| 367 | template-text | user | Cancel |
| 369 | template-expr | user | Saving… |
| 369 | template-expr | user | Save |

## `apps/desktop/src/renderer/src/views/SkillsView.vue` (65)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 205 | script | user | Describe the skill first. |
| 236 | script | user | Skill ID is required. |
| 240 | script | user | Skill name is required. |
| 295 | script | user | Source is required. |
| 409 | script | user | Removed ${…}; ${…} failed. ${…} |
| 410 | script | user | ${…} failed. ${…} |
| 461 | template-text | user | Install skill |
| 465 | template-text | user | Create with AI |
| 470 | template-text | user | Loading… |
| 474 | template-text | user | No skills installed. AgentKeeper-managed skills live in |
| 494 | template-text | user | Open |
| 498 | template-text | user | Select skills… |
| 506 | template-text | user | Remove all |
| 526 | template-text | user | Select |
| 536 | attr:aria-label | user | Select all skills in this group |
| 540 | template-text | user | selected |
| 549 | template-text | user | Remove |
| 556 | attr:aria-label | user | Exit selection |
| 576 | bind:aria-label | user | Select ${…} |
| 592 | template-text | user | managed |
| 593 | template-text | user | conflict |
| 600 | template-text | user | Open |
| 605 | template-expr | user | Deselect |
| 605 | template-expr | user | Select |
| 612 | template-text | user | Make available everywhere |
| 616 | template-text | user | Copy path |
| 624 | template-expr | user | Remove ${…} selected skills… |
| 625 | template-expr | user | Remove… |
| 652 | template-text | user | Registered for: |
| 653 | template-expr ⚠︎ | user | canonical store only |
| 655 | template-text | user | Another harness-specific skill uses this ID. AgentKeeper has preserved both versions. |
| 667 | template-text | user | Make available everywhere |
| 675 | template-text | user | Remove |
| 688 | template-text | user | Install skill |
| 693 | attr:placeholder | user | e.g. anthropics/skills or owner/repo |
| 699 | template-expr | user | Previewing… |
| 699 | template-expr | user | Preview skills |
| 706 | template-text | user | ← Back |
| 707 | template-text | user | Select skills from |
| 715 | template-text | user | Could not detect skills in this source — install all? |
| 719 | template-expr | user | Installing… |
| 719 | template-expr | user | Install all |
| 731 | template-expr | user | Deselect all |
| 732 | template-expr | user | Select all |
| 765 | template-expr | user | Installing… |
| 765 | template-expr | user | Install selected (${…}) |
| 780 | template-text | user | Generate a skill with AI |
| 784 | attr:placeholder | user | Describe what this skill should do… |
| 790 | template-expr | user | Generating… |
| 790 | template-expr | user | Generate |
| 799 | template-text | user | Name |
| 808 | template-text | user | ID (slug) |
| 818 | template-text | user | Description |
| 827 | template-text | user | Body |
| 837 | template-expr | user | Saving… |
| 837 | template-expr | user | Save skill |
| 855 | template-text | user | Select a skill to preview, or install a new one. |
| 863 | template-text | user | Remove |
| 864 | template-expr | user | skill "${…}" |
| 864 | template-expr | user | ${…} skills |
| 866 | template-text | user | Deletes the skill files and every harness registration that points to them. This cannot be undone. |
| 883 | template-text | user | Cancel |
| 885 | template-expr | user | Removing… |
| 885 | template-expr | user | Retry |
| 885 | template-expr | user | Remove |
