# Kokoro speech output

Kokoro is an optional self-hosted output engine. System speech remains the
default. Selecting it alone does not install or launch a server.

Open Settings → Voice → Output and choose **Kokoro (self-hosted)**. You can
connect an existing [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI)
server or use the local setup controls.

Defaults:

- Server: `http://127.0.0.1:8880/v1`
- Model: `kokoro`
- Voice: `af_bella`
- Speed: 1

Use **Check configuration** to request the server's voice list, then **Preview
voice** to verify synthesis and playback. The check does not generate speech.
Voice discovery fills the voice selector. An API key is optional for servers
behind authentication; keys use the existing credential store.

Text goes to the configured server. Keep a local server bound to loopback unless
you deliberately want network access. A remote URL is resolved from the desktop,
including when the mobile companion uses desktop output.

The advertised languages are English, Spanish, French, Hindi, Italian, Japanese,
Brazilian Portuguese, and Mandarin Chinese. Select a voice appropriate for the
text. Russian and Ukrainian are not advertised as supported; use system speech
for those languages. Automatic language-based provider switching is not included.

Audio is transported in chunks, but the player buffers each speakable text chunk
before decoding. This integration does not add incremental audio playback.

## Local setup controls

Install and start Docker first. AgentKeeper requires a local Docker context
(Unix socket or Windows named pipe); remote Docker daemons are rejected.

- **Set up local Kokoro** pulls the CPU image, creates the container, starts it,
  and waits for voice discovery. The download can take several minutes.
Setup shows its current stage, elapsed time, and per-layer Docker download
progress. After creation, a checked **Set up** label replaces the setup button.

- **Start** restarts an existing managed container and waits for the voice API.
- **Stop** stops the managed container, preserving its image and configuration.
- **Refresh status** checks Docker and the container state.
- **Use local server** sets the Kokoro endpoint and model after startup succeeds.
  This explicit action preserves custom endpoints until you choose to replace them.

The image is Kokoro-FastAPI v0.10.0, pinned by its multi-platform registry digest.
The container is named `agentkeeper-kokoro`, labeled for ownership, and publishes
only `127.0.0.1:8880`. AgentKeeper refuses to start or stop a container whose
ownership, image, or port configuration differs. If port 8880 is occupied,
resolve that conflict before starting. Use Docker to view container logs or
remove the container/image.

Setup does not install Docker, use GPU acceleration, or start automatically at
login. The server keeps running when AgentKeeper closes; stop it explicitly
when finished. Docker's restart policy is disabled. CPU inference supports both
amd64 and arm64. Apple Silicon GPU acceleration requires a separately managed
native UV/MPS installation.

If the container starts but readiness times out, it remains available for
inspection in Docker. Check logs, stop it if needed, then retry Start. Running
status reports the container process; Preview voice verifies actual synthesis.

Sources:
- [Deployment and API examples](https://github.com/remsky/Kokoro-FastAPI#readme)
- [v0.10.0 release](https://github.com/remsky/Kokoro-FastAPI/releases/tag/v0.10.0)


## Mobile companion

The iOS Setup screen includes **Kokoro on desktop** for paired devices. Status,
setup progress, Start, and Stop operate on the paired computer's managed
container. **Use Kokoro for desktop speech output** selects Kokoro on the
desktop and enables desktop speech output on the phone. Audio is synthesized on
the desktop and returned over the authenticated companion connection; Docker
is not needed on the phone. Read-only pairings can view status but cannot change
the service or desktop settings.
