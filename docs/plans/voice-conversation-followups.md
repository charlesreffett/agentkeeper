# Voice conversation follow-ups

Improvements found during the defect review of both voice phases. None of these block either PR.

- **Review edits disable spoken "send".** When the composer text differs from the last transcript, saying "send" restarts listening without feedback. Add a short cue that tells the user to press ⌘↩.
- **Engine check is configuration-only.** The settings Check button reports whether an engine has its address or key. It does not test reachability or credentials. Add an optional live probe.
- **One Whisper model.** Local Whisper offers only multilingual Tiny. Add larger models, each with a pinned hash.
- **Generic mobile errors.** The mobile transcribe and synthesize endpoints return one generic message. Forward the resolver's user-readable reason.
- **Other bindings on a reopened macOS window.** Voice IPC now rebinds to a recreated main window. The plugin event relay and plugin activation still target the first window's webContents. This predates voice and needs its own fix.
- **Hardware verification.** Signed-build microphone and Speech consent, physical iPhone routes, interruptions, and background audio still need manual testing. See the verification report.
- **Apple Speech server disclosure.** When a user selects Apple Speech on a Mac without on-device support, recognition may use Apple's servers. Fallback already requires on-device recognition. Label the explicit selection accordingly.
- **Packaged Whisper check.** Confirm `nodejs-whisper` native transcription runs from the packaged, signed app. `asarUnpack` covers `*.node`, but any helper binary it spawns needs checking.
