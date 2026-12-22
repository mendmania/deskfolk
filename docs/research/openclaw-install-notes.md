# OpenClaw install and platform facts (documentation research)

Fetched 2026-12-21 from docs.openclaw.ai, github.com/openclaw/openclaw and the npm registry.
**Documentation research only — nothing here was executed on a machine.** Items marked
NOT VERIFIED could not be confirmed from the docs.

## Version, licence, runtime
- Latest stable at research time: **v2026.12.17** (npm `latest`, published 2026-12-21). `extended-stable` = 2026.11.34, `beta` = 2026.12.18-beta.3.
- Calendar versioning `vYYYY.M.PATCH`; stable releases ship almost daily → **pin a version**.
- Licence: MIT, © OpenClaw Foundation. Redistribution/trademark policy beyond MIT: NOT VERIFIED.
- Node: `>=24.16.0 <25 || >=26.1.0` (24.24.0+/26.15.1+ recommended). **Node 22, 23, 25 unsupported.**
- Standalone single-executable builds: macOS and Linux only, **not Windows**.

## Install
- macOS/Linux/WSL2: `curl -fsSL https://openclaw.ai/install.sh | bash` (`-s -- --no-onboard`, `--version <ver>`).
- Local prefix, private Node, no root: `curl -fsSL https://openclaw.ai/install-cli.sh | bash -s -- --prefix <path> --version <ver>` (not Windows).
- Windows PowerShell: `iwr -useb https://openclaw.ai/install.ps1 | iex` (`-Tag <version>`, `-NoOnboard`).
- npm: `npm install -g openclaw@<version> --allow-scripts=openclaw` (flag needed on npm 11.16+/12).
- Pin on an existing install: `openclaw update --tag <version>`.
- Verify: `openclaw --version`, `openclaw doctor`, `openclaw gateway status`.

## Windows
- Native Windows is supported ("Windows Hub" desktop app, PowerShell installer, or WSL2 for the most Linux-compatible gateway).
- Managed service = Scheduled Task `OpenClaw Gateway` / with profile `OpenClaw Gateway (<profile>)`; falls back to a per-user Startup-folder launcher if task creation is denied.
- Boot start (before login) needs an elevated install; otherwise it starts at login.
- Task Scheduler does not restart a gateway that exits with an error.
- Restricted execution policy: call `openclaw.cmd` rather than changing the policy.
- Docs note the full native installer handoff "remains unproven on native Windows".

## macOS
- Apple Silicon supported. CLI-only needs macOS 13.5+ (via Node 24/26).
- Per-user LaunchAgent: `ai.openclaw.gateway`, with profile `ai.openclaw.<profile>` (`~/Library/LaunchAgents/ai.openclaw.<profile>.plist`). No system LaunchDaemons.
- Service log: `~/Library/Logs/openclaw/gateway-<profile>.log`.
- Use `openclaw gateway restart`, not stop+start. Keep state off iCloud/synced folders.

## Profiles (the isolation mechanism)
- `openclaw --profile <name> <command>` → state under `~/.openclaw-<name>`; own config, service name and base port.
- Service-managed profile names must be lowercase on macOS/Windows; `gateway` and `node` are reserved on macOS.
- Port resolution: `--port` → `OPENCLAW_GATEWAY_PORT` → `gateway.port` → profile default → `18789`. Derivation for named profiles NOT VERIFIED → **always pass `--port`**.
- Leave ≥120 ports between gateways (derived sandbox/browser/CDP ports).
- `OPENCLAW_STATE_DIR` alone does **not** isolate a managed service — use a named profile.
- Documented pattern:
  ```
  openclaw --profile ops setup
  openclaw --profile ops gateway --port 19789
  openclaw --profile ops gateway install --port 19789
  ```
- Config file: default `~/.openclaw/openclaw.json` (JSON5). Inside a profile: use `openclaw --profile <name> config file` (literal filename NOT VERIFIED).
- Env: `OPENCLAW_PROFILE`, `OPENCLAW_STATE_DIR`, `OPENCLAW_CONFIG_PATH`, `OPENCLAW_GATEWAY_PORT`, `OPENCLAW_GATEWAY_TOKEN`, `OPENCLAW_CONFIG_READONLY=1` (immutable config), `OPENCLAW_NO_AUTO_UPDATE=1`.

## Gateway lifecycle
- Foreground: `openclaw gateway run --port N --bind loopback [--verbose]`. Refuses to start unless `gateway.mode=local`. Auth required by default; bind default `loopback`.
- Service: `openclaw gateway install [--port N] [--force]`, `start`, `stop [--force]`, `restart`, `status [--deep] [--require-rpc] [--json]`, `uninstall` (keeps config/state).
- Config commands: `openclaw config get|set|patch|unset|file|schema|validate`.
- Token: `openclaw doctor --generate-gateway-token`; reveal with `openclaw gateway auth-token --show` (interactive TTY only).
- Logs: `~/.openclaw-<profile>/logs/openclaw-<profile>-YYYY-MM-DD.log` (JSONL, pruned after 24h); `openclaw logs --follow`.

## Onboarding (non-interactive)
```
openclaw onboard --non-interactive --accept-risk --mode local \
  --auth-choice apiKey --anthropic-api-key "$KEY" --secret-input-mode plaintext \
  --gateway-bind loopback --gateway-port N --install-daemon --daemon-runtime node \
  --skip-bootstrap --skip-skills --skip-channels --skip-search --skip-ui --skip-hooks
```
`--non-interactive` requires `--accept-risk`. `openclaw setup --baseline` creates folders without onboarding.

## Diagnostics
- `openclaw doctor --lint` / `--json` are read-only; plain `doctor` may migrate state.
- `openclaw health --json`, `openclaw status --all`, `openclaw gateway status --deep --require-rpc`, `openclaw gateway probe --json`.
- `openclaw security audit [--deep] [--json]`; `--fix` tightens file permissions only.
- `openclaw models status [--json] [--check]`, `openclaw models list --provider <id>`.

## Provider credentials
- Stored in SQLite (`~/.openclaw/state/openclaw.sqlite`), **not** `auth-profiles.json` (legacy). Use supported commands, never write the store directly.
- `printf "%s\n" "$KEY" | openclaw models auth paste-api-key --provider <id>`; `openclaw models set <provider/model>`.
- Provider API keys may also live in `<stateDir>/.env`.
- Ollama: native API, `baseUrl: "http://host:11434"` (**no `/v1`**), `api: "ollama"`, model ref `ollama/<model>`, `apiKey: "ollama-local"`.
- Custom OpenAI-compatible: `models.providers.<id>.{baseUrl, apiKey, api: "openai-completions", models:[{id,name}]}`.

## Update / uninstall
- `openclaw update --tag <version>`; channels stable / extended-stable / beta / dev. Auto-update off by default; daily update *check* on by default (`update.checkOnStart: false` to disable).
- With several profiles sharing one install: stop the other profile's gateway before updating, then `doctor --fix` and start it.
- `openclaw uninstall --service|--state|--workspace|--all [--yes --non-interactive] [--dry-run]`; `npm rm -g openclaw` removes the CLI.

## Security guidance
- Trust model: **one trust boundary per gateway**; not a multi-tenant boundary. Recommended: one user per host, one gateway per user.
- Default exec posture for the trusted operator is permissive (host exec allowed without prompts) → tools must be denied explicitly.
- Loopback clients holding the shared gateway token can make control-plane RPCs → the token is an operator credential.
- Permissions: state dir `700`, `openclaw.json` `600`. Transcripts are stored in per-agent SQLite and can contain pasted content.
- Same port also serves `/v1/models`, `/v1/chat/completions`, `/v1/responses`, `/tools/invoke` under the same operator auth.
- Documented hardened baseline (docs.openclaw.ai/gateway/security/hardened-baseline):
  `gateway.mode "local"`, `gateway.bind "loopback"`, `gateway.auth {mode:"token"}`, `tools.profile "messaging"`,
  `tools.deny ["group:automation","group:runtime","group:fs","sessions_spawn","sessions_send"]`,
  `tools.fs.workspaceOnly true`, `tools.exec {security:"deny", ask:"always"}`, `tools.elevated.enabled false`,
  `tools.sessions.visibility "agent"`, `tools.agentToAgent.enabled false`.
