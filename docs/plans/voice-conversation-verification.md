# Voice conversation verification

Plan `ec6a0b90-1486-49bf-b4df-e89b557949e5`

## Part 1 · Dictation

| Step | Local result |
| --- | --- |
| 1 | Registry selection, fallback, and unavailable reasons passed unit tests. SDK contributions remain deferred. |
| 2 | App-origin audio-only policy tests passed. Entitlements validated with plutil. Real macOS permission prompts and production signing still need verification. |
| 3 | Compared both native bindings with a ten-second WAV and multilingual Tiny on Apple silicon. After warm-up, nodejs-whisper took 202 ms and smart-whisper took 600 ms in one run. The former shipped an arm64 prebuild and supported cancellation. Existing asarUnpack covers native modules. |
| 4 | Built the universal Swift helper and verified its ad hoc signature. Recognition still needs a permission-granted device. |
| 5 | Tested transcription IPC, credential origin isolation, and settings normalization. Only key entry sends a key from the renderer to main. |
| 6 | Electron exercised the worklet with a synthetic MediaStream. Capture tracks ended after stop. |
| 7 | Added Voice settings with review enabled by default and background, auto-send, and auto-read disabled. The check button reports configuration availability. Recording and preview exercise providers. |
| 8 | iOS simulator build passed with native and desktop input strategies. |
| 9 | Workspace checks passed. A synthetic stream backed by a speech WAV reached native Whisper and a mock HTTP endpoint after changing engines without restarting. Publication pending. |

## Part 2 · Speech and conversation

| Step | Local result |
| --- | --- |
| 10 | Shared speech extraction tests passed for filtering, Markdown, paths, and chunk limits. |
| 11 | Mocked OpenAI-shaped and ElevenLabs responses passed. Remote playback decodes one sentence at a time while prefetching the next. |
| 12 | Electron exercised renderer speech and streamed remote audio. |
| 13 | The isolated session passed review, explicit send, opt-in auto-send, blur, Escape, and entry-agent checks. Agent sends were stubbed. |
| 14 | iOS simulator build passed. Physical-device input, interruptions, Bluetooth routing, and background playback still need verification. |
| 15 | Workspace checks and the Electron fixture passed. Live provider and paid-session checks and publication remain open. |

## Repeatable checks

Run `pnpm typecheck`, `pnpm build`, and `pnpm test` at the workspace root. From `apps/desktop`, run `node scripts/voice-e2e.cjs`. The script uses an isolated profile, a generated WAV, a loopback speech server, and an in-memory agency. It exercises system speech when a local voice is installed.

Before release, test the signed app on a clean Mac, including microphone and Speech consent, denial and retry, model download and deletion, dictation at a selection, and interruption during playback. Verify the same session on a paired iPhone with each strategy, including route changes and both background settings.
