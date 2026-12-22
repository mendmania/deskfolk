# Setting up an employee's dedicated OpenClaw gateway

For IT. Deskfolk uses one **dedicated, loopback-only OpenClaw gateway per employee**, on that employee's computer and
OS account. Deskfolk never installs, starts, reconfigures or reads an OpenClaw installation; it only calls the gateway's
HTTP endpoint with a token you enrol.

> **Verification status.** Everything below comes from the official OpenClaw documentation and repository for
> **v2026.12.17** (read 21 December 2026; notes in `docs/research/`). It has **not** yet been run against a real
> gateway. Treat the first pilot installation as the test: run every check in step 7 and record the results in STATUS.md.
> OpenClaw releases almost daily — **pin the version** you validate.

## Why a dedicated gateway
OpenClaw's trust model is one trusted operator per gateway; a bearer token is full operator access and also unlocks
`/tools/invoke`. A gateway that already serves someone's personal agent, messaging channels or code repositories must
not be reused. The Deskfolk profile below denies every model-directed tool, so the token cannot be turned into shell,
file or browser access through the model.

## 1. Requirements
- Node.js **24.16+ (24.x) or 26.1+**. Node 22, 23 and 25 are not supported by OpenClaw. (Deskfolk itself bundles its
  own runtime and needs nothing.)
- macOS 13.5+ on Apple Silicon, or Windows 11 x64 (native PowerShell install).
- An approved model: a company-approved cloud provider account, a company model endpoint, or a local model (e.g. Ollama).

## 2. Install a pinned OpenClaw for the employee's user
macOS:
```bash
npm install -g openclaw@2026.12.17 --allow-scripts=openclaw
```
Windows (PowerShell, as the employee's user; leave the execution policy unchanged):
```powershell
& ([scriptblock]::Create((iwr -useb https://openclaw.ai/install.ps1))) -Tag 2026.12.17 -NoOnboard
```
Check: `openclaw --version`. If the user already has OpenClaw, do **not** replace it: the Deskfolk profile is isolated
(step 3), but both share one installation and `openclaw update` affects both. Agree the version with the user.

## 3. Create the isolated profile
Every command takes `--profile deskfolk`; state goes to `~/.openclaw-deskfolk`, separate from any default gateway.
```bash
openclaw --profile deskfolk setup --baseline
openclaw --profile deskfolk config file
```
The second command prints the config path used by this profile.

## 4. Generate and review the configuration
On an admin machine with this repository:
```bash
node tools/prepare-gateway.mjs --model "PROVIDER/MODEL" --port 19789 --out private/deskfolk.patch.json
```
Replace `PROVIDER/MODEL` with the approved model, e.g. `anthropic/claude-sonnet-5-5` or `ollama/qwen3:32b` (add
`--ollama-url http://127.0.0.1:11434` for a local Ollama). This writes the patch and `…review.md` explaining every key.
It applies nothing.

Validate the keys against the exact version you deploy:
```bash
openclaw --profile deskfolk config schema --json > private/openclaw-schema.json
```
```bash
node tools/prepare-gateway.mjs --model "PROVIDER/MODEL" --port 19789 --schema private/openclaw-schema.json --out private/deskfolk.patch.json --force
```
The tool fails and lists any key the schema does not define. OpenClaw refuses to start on unknown keys, so this matters.

What the patch sets (summary): loopback bind on port 19789; token auth from `OPENCLAW_GATEWAY_TOKEN`; failed-auth
lockout also on loopback; only `POST /v1/responses` enabled, no URL fetching; control UI, terminal, CLI agents,
Tailscale off; one model, `fallbacks: []`, `utilityModel: ""`, embedded runtime pinned; no context injection, bootstrap
files, skills or memory plugin; `tools.profile minimal` and `tools.deny ["*"]`, exec denied, elevated off; cron, hooks,
mDNS and update checks off; transcripts pruned after 7 days. No `channels` block, so no messaging channel starts.

## 5. Apply it
```bash
openclaw --profile deskfolk config patch --file private/deskfolk.patch.json --dry-run
```
```bash
openclaw --profile deskfolk config patch --file private/deskfolk.patch.json
```
```bash
openclaw --profile deskfolk config validate --json
```

## 6. Credentials and service
Generate the gateway token, then enrol the model credential (cloud providers only):
```bash
openclaw --profile deskfolk doctor --generate-gateway-token
```
```bash
printf "%s\n" "$PROVIDER_API_KEY" | openclaw --profile deskfolk models auth paste-api-key --provider <provider-id>
```
Install and start the per-user service on the chosen port:
```bash
openclaw --profile deskfolk gateway install --port 19789
```
- macOS: a LaunchAgent `ai.openclaw.deskfolk`; logs in `~/Library/Logs/openclaw/gateway-deskfolk.log`.
- Windows: Scheduled Task `OpenClaw Gateway (deskfolk)`; without elevation it starts at login, which is what we want.
  Task Scheduler does not restart a gateway that exits with an error — fix the cause, then
  `openclaw --profile deskfolk gateway start`.

The token must reach the service as `OPENCLAW_GATEWAY_TOKEN`. Where `doctor --generate-gateway-token` stored it, and how
the service receives it, must be confirmed on the pilot machine (`openclaw --profile deskfolk gateway status --json`).
Show it once with `openclaw --profile deskfolk gateway auth-token --show` (interactive terminal only).

## 7. Check it
```bash
openclaw --profile deskfolk gateway status --deep --require-rpc
```
```bash
openclaw --profile deskfolk security audit --deep
```
```bash
curl -s http://127.0.0.1:19789/health
```
Expected: `{"ok":true,"status":"live"}`. Record for STATUS.md: OpenClaw version, OS, status output, audit summary, and
whether the following hold on this version (not verifiable from documentation alone):
- the response when `/v1/responses` is disabled (expected 404);
- that `tools.deny: ["*"]` leaves the agent with no tools (ask it to list files: it must refuse or return text only);
- how long transcripts remain under `session.maintenance`.

## 8. Connect Deskfolk
On the employee's computer: Deskfolk → **Settings → AI connection → Connection settings**:
- Assistant runtime: *Dedicated OpenClaw gateway*; address `http://127.0.0.1:19789`; agent `deskfolk`.
- Model and location: what you configured (shown to the employee; the app cannot read them from the gateway).
- Paste the gateway token → **Store token**. It is encrypted by the OS and never displayed again.
- **Check again**. Each line says whether the app verified it or it needs IT confirmation.

## Troubleshooting
| Deskfolk says | Do |
|---|---|
| The gateway address must be on this computer | Use `http://127.0.0.1:<port>` or `http://localhost:<port>`. |
| Nothing answered on … | `openclaw --profile deskfolk gateway status`; start it; check the port and logs. |
| The gateway rejected the enrolled token | Re-enrol the current token; after 10 wrong attempts the gateway locks out for 5 minutes. |
| The HTTP endpoint is not enabled | `gateway.http.endpoints.responses.enabled` must be `true`; restart the gateway. |
| Agent "deskfolk" is missing | The patch was not applied to this profile, or `--agent` differs. |
| The AI tried to use a tool | Tool policy is not as configured. Stop and review the profile; do not continue the pilot. |
| The AI returned an answer in an unexpected shape | The model is not following JSON instructions; try a stronger model. |
| Today's limit … has been reached | Raise *Requests per day* in Settings if appropriate. |

Exit code 78 from the gateway means invalid configuration: run `openclaw --profile deskfolk config validate --json`.

## Updating safely
1. Validate the new version on a test machine (steps 4–7 with `--schema` from that version).
2. On each computer: `openclaw --profile deskfolk gateway stop --force`, `openclaw update --tag <version>`,
   `openclaw --profile deskfolk doctor --fix`, `openclaw --profile deskfolk gateway start`, then Deskfolk → *Check again*.
3. Downgrading does not reverse OpenClaw's migrations; keep `openclaw backup create` before updating.

## Removing
`openclaw --profile deskfolk gateway uninstall` removes the service (state is kept);
`openclaw uninstall --state --workspace` with the profile removes data. See `docs/EMPLOYEE-ONBOARDING.md` for offboarding.
