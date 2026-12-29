# Keyboard shortcuts

Open **Settings → Shortcuts** with `Mod+/`. Search for an action, select its
key, and press the new combination. Escape cancels recording. Clear disables
one shortcut. Reset restores the default for one action or the entire list.
Changes apply immediately and stay on this computer across runtime switches.

`Mod` means Command on Mac and Ctrl on Windows and Linux. A literal Ctrl in
the tables means Control everywhere. Alt is Option on Mac.

## Defaults

| General | Keys |
| --- | --- |
| Search chats | `Mod+K` |
| Settings | `Mod+,` |
| Show shortcuts | `Mod+/` |

| Sessions | Keys |
| --- | --- |
| New session | `Mod+N` |
| Next or previous session in sidebar order | `Mod+Shift+]` or `Mod+Shift+[` |
| Next session needing attention | `Mod+Shift+A` |
| Stop the running agent | `Mod+Shift+S` |
| Session details | `Mod+I` |
| Focus the message box | `Mod+L` |
| Use the other delivery option while running (queue or send now) | `Mod+Enter` |
| Hold to talk | `Alt+Space` |

| Layout | Keys |
| --- | --- |
| Show or hide the left sidebar | `Mod+B` |
| Show or hide the right panel | `Mod+Shift+B` |
| Files | `Mod+Shift+E` |
| Diff | `Mod+Shift+D` |
| Focus layout | `Mod+Shift+F` |
| Close file tab or browser page | `Mod+W` |
| Show or hide the terminal | <kbd>Ctrl</kbd> + <kbd>&#96;</kbd> |
| New terminal tab while the terminal has focus | `Mod+T` |

| View | Keys |
| --- | --- |
| Find in the conversation, diff or web page | `Mod+F` |
| Increase, decrease or reset text size (page zoom inside a web page) | `Mod+=`, `Mod+-`, `Mod+0` |

| Browser page | Keys |
| --- | --- |
| Focus address | `Mod+L` |
| Reload page | `Mod+R` |
| Back or forward | `Mod+[` or `Mod+]` |

The app leaves approval and denial to explicit actions. Standard editing,
window and application commands keep their system bindings. If you previously
chose Ctrl+Space for voice input, that choice carries over.

## Focus and keyboard layouts

- In a terminal on Windows and Linux, plain Ctrl with a letter or punctuation
  goes to the shell, except for the terminal shortcuts above. Ctrl+Shift
  shortcuts still work. On Mac, Command shortcuts work in the terminal and
  Command+W leaves the current file or web page open.
- Inside your own browser page, the address bar takes precedence over the
  message box. The right panel, Find, zoom, terminal toggle, settings,
  shortcut list, new session, session navigation and Stop are also available.
  Agent-owned pages ignore app shortcuts.
- Latin letters follow the typed letter, including AZERTY, QWERTZ and Dvorak.
  Cyrillic letters use the corresponding physical key. For example, the
  Russian and Ukrainian Л key works as K. macOS may already supply a Latin
  character when Command is down.
- Punctuation tries the typed character first, then the physical key. On a
  Russian PC layout the slash key types a period. The default map leaves
  `Mod+.` free so the same key still opens Shortcuts. If you bind both,
  the period binding wins on that layout. Similarly, on a German keyboard
  the same physical key can type a minus sign and zoom out. If the printed
  key takes precedence over an action you want, use Settings → Shortcuts
  to choose another combination.

## Adding a command

Register the action and its default in `apps/desktop/src/shared/shortcuts.ts`.
Choose where the shortcut can run so the recorder can detect competing
bindings. Add translated labels in every desktop catalog. Use the shared
matcher for dispatch and `lib/shortcutKeys.ts` for display. Browser commands
must go through the host's native input handler. Include a matching test
and run `node scripts/shortcuts-e2e.cjs` from `apps/desktop` after building.
