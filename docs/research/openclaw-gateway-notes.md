# OpenClaw gateway API and configuration facts (documentation research)

Read 2026-12-21 from docs.openclaw.ai (`D/`), the repo at tag `v2026.12.17` (`S/`) and npm.
**Documentation and source reading only — nothing was executed.** "SOURCE-ONLY" = seen in repo
source at v2026.12.17 but not stated in docs, so it may change between releases.
"NOT VERIFIED" = could not be confirmed; test against the pinned version.

## Findings that changed our assumptions
1. `agents.list[]` is legacy → roster is `agents.entries.<agentId>`; per-agent tools at `agents.entries.<id>.tools`.
2. `agents.defaults.heartbeat` is retired; the schema is strict, so do not write it. Use `cron.enabled: false`.
3. A bearer token on `/v1/responses` is **full owner/operator access** and also unlocks the always-on `POST /tools/invoke`. Tool policy, not the token, is the containment.
4. There is an official "Embedding OpenClaw" guide (D/gateway/embedding): spawn with a real Node (never Electron's `process.execPath`), do not flatten/vendor the package, do not read or mutate the state dir. Deskfolk does not spawn the gateway at all; IT runs it as a managed per-profile service.

## POST /v1/responses (D/gateway/openresponses-http-api)
- **Disabled by default.** Enable: `gateway.http.endpoints.responses.enabled: true`. Same port as the gateway.
- Enabling it also serves `GET /v1/models`, `GET /v1/models/{id}`, `POST /v1/embeddings`. `/v1/chat/completions` is separate, off by default.
- Body: `model` (required; an **agent target**, not a provider model), `input` (string or item array), `instructions` (merged into OpenClaw's system prompt, which always remains), `tools`, `tool_choice`, `stream`, `max_output_tokens` (best effort), `temperature`, `top_p`, `user` (stable session routing), `previous_response_id`. Accepted but ignored: `max_tool_calls`, `reasoning`, `metadata`, `store`, `truncation`.
- SOURCE-ONLY: body schema is strict (unknown top-level fields → 400); `text` accepts only `{format:{type:"text"}}` → **no `json_schema` structured output**.
- Agent selection: `model: "openclaw/<agentId>"` (also `"openclaw"`, `"openclaw/default"`, `"openclaw:<agentId>"`) or header `x-openclaw-agent-id`.
- Header `x-openclaw-model: <provider/model>` overrides the backend model for shared-secret callers → **Deskfolk never sends it**.
- Non-streaming response (SOURCE-ONLY shape):
  `{ id:"resp_…", object:"response", created_at, status:"completed"|"failed"|"cancelled"|"incomplete"|"in_progress", model, output:[{type:"message", role:"assistant", content:[{type:"output_text", text}]}, {type:"function_call", …}], usage?:{input_tokens, output_tokens, total_tokens, …}, error?:{code,message}, incomplete_details?:{reason:"max_output_tokens"} }`
  - Text is at `output[i].content[j].text` where `type == "output_text"`; no top-level `output_text`.
  - An empty reply is the literal text `No response from OpenClaw.`
  - `usage` is omitted (not zeroed) when the provider reports no counts.
- Streaming: SSE, events `response.created` … `response.output_text.delta` … `response.completed|incomplete|failed`, ends `data: [DONE]`.
- Errors: `{ "error": { "message", "type" } }`. 400 invalid body; 401 `Unauthorized`; 403 forbidden / `UPLOADS_DISABLED`; 405 wrong method; 408 slow body; 409 archived session; 413 too large (SOURCE-ONLY); 429 failed-auth lockout with `Retry-After`; 500 failed/cancelled run; 502 tool choice not honoured; 503 `Retry-After: 1`, code `agent_database_starting` just after start.
- Status when the endpoint is disabled: NOT VERIFIED (presumably 404).
- Client disconnect cancels the agent run.
- Limits: 20 MB body, 60 s body read (not documented as configurable). `…responses.files.allowUrl`, `…responses.images.allowUrl` default true → set false.

## Authentication
- `Authorization: Bearer <token>`.
- `gateway.auth.mode`: `none|token|password|trusted-proxy`; `gateway.auth.token` or env `OPENCLAW_GATEWAY_TOKEN`; `${VAR}` substitution is documented.
- Shared-secret callers get the full operator scope set regardless of any scope header.
- `gateway.auth.rateLimit {maxAttempts:10, windowMs:60000, lockoutMs:300000, exemptLoopback:true}` — **loopback is exempt by default**; set `exemptLoopback: false`.

## Sessions and injected context
- Stateless per request by default (new session key per call). `user`, `x-openclaw-session-key` or `previous_response_id` opt into reuse → Deskfolk sends none of them.
- **Even stateless calls create a session and transcript on disk** (`$STATE/agents/<agentId>/agent/openclaw-agent.sqlite`). No documented switch disables this for HTTP runs (NOT VERIFIED). Mitigate with `session.maintenance.pruneAfter` / `maxEntries`.
- OpenClaw always owns the system prompt. Minimise injection with: `agents.defaults.contextInjection: "never"`, `skipBootstrap: true`, `startupContext.enabled: false`, `agents.entries.<id>.skills: []`, `skills.allowBundled: []`, `plugins.slots.memory: "none"`, and denying all tools.

## Health / status
- Unauthenticated `GET /health` → `200 {"ok":true,"status":"live"}` (no model call). `/ready`,`/readyz` = readiness (`ready`, `coreReady`, `failing`). `/startup`,`/startupz`.
- Version over HTTP: detailed readiness/startup responses may include `version` for local/authenticated callers — exact layout NOT VERIFIED.
- **Configured backend model is not available over HTTP.** `GET /v1/models` (authenticated) lists agent targets (`openclaw/<agentId>`), not provider models. Use CLI `openclaw config get agents.defaults.model --json`.
- Gateway exit code 78 = invalid config.

## Bind
- `gateway.bind` default `loopback`; values `auto|loopback|lan|tailnet|custom`. Set explicitly.
- Also set: `gateway.controlUi.enabled:false`, `gateway.terminal.enabled:false`, `gateway.cliAgents.enabled:false`, `gateway.tailscale.mode:"off"`.

## Tool policy (D/gateway/config-tools/tool-policy)
- `tools.profile`: `minimal|coding|messaging|full` (unset = unfiltered; onboarding writes `full`).
- `tools.allow` / `tools.deny`: deny wins, case-insensitive, `*` wildcards supported. Literal `["*"]` is not shown as a doc example but wildcard support is stated.
- `tools.gatewayPolicy.allow: []` permits no model-directed tools (restart needed).
- `tools.exec {security:"deny", ask:"always"}`, `tools.elevated.enabled:false`, `tools.fs.workspaceOnly:true`, `tools.sessions.visibility`, `tools.agentToAgent.enabled:false`.
- Per agent: `agents.entries.<id>.tools.{profile,allow,deny}`.
- Sandbox: `agents.defaults.sandbox.mode` `off` (default) | `non-main` | `all`; needs Docker/Podman. With every tool denied there is nothing to contain.
- Client-supplied `tools` on `/v1/responses` are returned as `function_call` items, never executed by the gateway. Whether `deny:["*"]` filters them: NOT VERIFIED → send none and reject any `function_call` in a response.

## Runtime
- Pin the embedded runtime per model: `agents.defaults.models["provider/model"].agentRuntime.id: "openclaw"`. Unset/`auto` may select a CLI/Codex harness implicitly.
- CLI backends bypass OpenClaw exec policy and `contextInjection` → not used.

## Models, fallbacks, timeouts
- `agents.defaults.model: { primary: "provider/model", fallbacks: [] }` → empty chain surfaces the error instead of switching model.
- Also: `agents.defaults.utilityModel: ""`, `agents.defaults.compaction.memoryFlush.enabled: false`.
- `agents.defaults.timeoutSeconds` default is 48 h → set it.
- `x-openclaw-model` vs `modelPolicy.allow`: NOT VERIFIED.

## Disabling background surfaces
- Skills: `skills.allowBundled: []`, `agents.entries.<id>.skills: []`.
- Channels: omit `channels` entirely; env `OPENCLAW_SKIP_CHANNELS=1`.
- Automation: `cron.enabled:false`, `cron.triggers.enabled:false`.
- Memory: `plugins.slots.memory: "none"`.
- **Do not** set `plugins.enabled:false` — providers ship as plugins; effect NOT VERIFIED.
- `hooks.enabled:false`, `discovery.mdns.mode:"off"`, `update.checkOnStart:false`, `update.auto.enabled:false`.

## Config file
- `~/.openclaw-<profile>/openclaw.json`, JSON5, **strict**: unknown keys make the gateway refuse to start.
- `openclaw config patch --file <path> [--dry-run]` (recursive merge, arrays/scalars replace, `null` deletes), `config validate [--json]`, `config schema [--json]`, `config get <path> --json`.
- `OPENCLAW_CONFIG_READONLY=1` makes config immutable to OpenClaw writers.

## Retention
- `session.maintenance`: `mode` (`enforce`), `pruneAfter` (`30d`), `maxEntries` (5000), `maxDiskBytes`.
- CLI `openclaw sessions cleanup --dry-run --enforce`.

## Still to test against a real pinned gateway
- Status code when `/v1/responses` is disabled.
- Where `version` appears in health responses.
- Whether `tools.deny:["*"]` filters client-supplied HTTP tools.
- Whether stateless HTTP sessions can avoid transcript persistence.
- `agents.defaults.skills: []` semantics; per-profile LaunchAgent/Task names on a real machine.
