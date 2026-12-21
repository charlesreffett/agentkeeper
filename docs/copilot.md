# GitHub Copilot adapter

Install GitHub Copilot CLI (`npm install -g @github/copilot`) and run
`copilot login`, or use Authenticate in AgentKeeper's harness settings.
Select GitHub Copilot when creating a session. An organization may need to
allow Copilot CLI access.

AgentKeeper launches `copilot --acp --stdio`. A custom binary can be selected
in harness settings or through `COPILOT_BIN`. Authentication stays with the
CLI; AgentKeeper does not start an interactive login over the ACP connection.

The adapter uses ACP model discovery, streaming text, reasoning and tool
updates, permission requests, and session loading for resume and history.
Configured stdio, HTTP, SSE, and in-process SDK MCP servers are forwarded;
SDK servers use a session-scoped loopback bridge.

Reasoning-effort controls, skill installation, custom model IDs, agency
assignment, and usage reporting are not advertised by this adapter. Model
and permission choices come from the CLI. ACP support remains a GitHub
public preview; compatibility should be checked against the installed CLI.

References:
- https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server
- https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli
