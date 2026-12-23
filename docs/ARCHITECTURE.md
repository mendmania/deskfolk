# Architecture

## Shape

```
┌──────────────────────── Electron (one employee, one computer) ────────────────────────┐
│ Renderer (sandboxed, no Node)            │ Main process (trusted)                     │
│  React screens · pixel office (Canvas)   │  window · CSP · IPC sender check           │
│  Zustand UI state · typed API client     │  OS-protected token · dialogs · clipboard  │
│         │  window.deskfolk.invoke(name, input)            notifications · tray     │
│         └──────────── one validated IPC channel ──────────────┐                       │
│                                          │  host commands      ▼                       │
│                                          │  ┌──────────────── packages/core ─────────┐ │
│                                          │  │ Office.execute(name, input)  (Zod)     │ │
│  ◄──── "these projections changed" ───── │  │ services → domain rules → SQLite       │ │
│                                          │  │ RunQueue → AgentRuntime                │ │
│                                          │  └────────────────────┬───────────────────┘ │
└──────────────────────────────────────────┴───────────────────────┼─────────────────────┘
                                                                    │ HTTP, loopback only
                                                      dedicated OpenClaw gateway (IT-managed)
```

## Layers and where they live

| Layer | Location | Responsibility |
|---|---|---|
| Presentation | `apps/desktop/src/renderer` | Screens, forms, navigation, the two views. No business rules. |
| Office renderer | `renderer/office` | Draws `OfficeSceneState`, walks characters on a nav graph, emits room/assistant selections. |
| Transport | `src/preload`, `src/main/index.ts` | One `invoke` channel; sender-frame and origin checked; unknown commands refused. |
| Host | `src/main/host.ts`, `secrets.ts`, `window.ts` | Native dialogs, clipboard, `safeStorage`, backup files, tray, login item. |
| Application | `packages/core/src/services` | Use cases (`WorkflowService`, `IntakeService`, `ApprovalService`, …) and the run queue. |
| Domain | `packages/core/src/domain` | Money, exact matching, time and business days, case/run state machines, policy, claim checks. |
| Infrastructure | `packages/core/src/infra`, `documents`, `runtime` | SQLite, migrations, file readers, AI runtimes. |

`Office` (`services/office.ts`) is the composition root. It builds every service around one `OfficeContext` (db,
clock, policy, runtime, profile, settings, `emit`, `log`, `notify`) and exposes `execute(name, input)`. The command
table and its schemas are `contracts/api.ts`, shared with the interface for types.

## Data flow of a quote

1. The box on the first screen: `capture.glance` says whose message it is while it is still being written (no AI, nothing stored). The
   client is identified by exact e-mail, then exact company name; look-alikes are only suggested. `capture.reply` (`PastedMessages`) finds the
   case it is in already, asks which open case it belongs to, or opens a new one unread and enqueues its first work. The window *New work* goes
   through `capture.analyze` and `capture.start` instead, where the employee chooses what should happen.
2. The case opens at once; `understand` lets the runtime read the message (structured JSON, validated), then `prepare-reply` follows (idempotency
   keys).
3. `RunQueue` (durable rows in `runs`) starts the handler:
   - **Chief of staff** — understanding (model).
   - **Research** — `ResearchService` reads in-scope sources (`DocumentService.sourcesForCase`, policy-checked),
     matches keys exactly, calculates with `domain/money`, opens conflicts through `FactStore.settle`, stores facts
     with row/column evidence.
   - **Communication** — composes from a `ReplyBrief` that contains only facts, directives, confirmed in-scope memory and
     the client's words (model).
   - **Quality** — `domain/claims.checkDraft` compares every amount, number, date, identifier, promise and client name
     with the facts. Blocking findings must be personally acknowledged to approve.
4. `WorkflowService.settle` derives the case status from records and requests an approval bound to a fingerprint.
5. The interface is told which topics changed and re-reads only those projections.

Each step updates `runs.step` and `runs.assistantId`; the office view animates exactly that.

## Persistence
- SQLite through Node's built-in `node:sqlite` (WAL, foreign keys, `busy_timeout`), wrapped by `infra/db.ts` so the
  driver can be swapped. Full-text search via FTS5 (`search_index`).
- One schema migration list (`infra/migrations.ts`), applied in transactions at start-up; a database newer than the
  build is refused.
- Related changes are committed in `db.tx` (nested calls become savepoints).
- Money in integer minor units; instants in UTC with the local intent and IANA zone alongside.
- Imported files are kept as managed snapshots in the workspace `documents/` folder; extracted rows and chunks are in
  the database, versioned (`document_versions`), with SHA-256 fingerprints.
- Data lives in the OS user-data folder (`DESKFOLK_DATA_DIR` overrides it), never in the installation folder. Demo and
  live workspaces are separate folders.

## Workflow engine
- `runs` rows: `queued → running → succeeded | failed | cancelled | waiting_for_input`, `interrupted` on recovery.
  Transitions are enforced by `domain/case-state.ts`.
- Unique `idempotencyKey` per piece of work: double clicks and repeated events collapse.
- At most two runs at once and one per case. Bounded retries for retryable runtime errors only, per-run timeout,
  cooperative cancellation (`guard()` after every await), and recovery of `running` rows on start.
- Case status is separate (`new … completed`), with its own transition table, and is recomputed by `settle` rather than
  set ad hoc.
- A late model result never replaces a draft the employee edited after the run started: it is saved as a side version.

## Scheduling
- `Office.tick()` is idempotent: it claims due reminders in one transaction (`scheduled → due`, exactly once), creates
  one occurrence per recurring slot (missed slots are not replayed), and runs due automation slots
  (unique `(automationId, slot)`).
- The host calls `tick()` every 30 s, on start, and on wake/unlock. Nothing polls a model.

## AI runtime
`AgentRuntime` (`runtime/types.ts`): `checkHealth`, `getCapabilities`, `execute(request, signal, { level })`, `cancel(runId)`,
`getStatus(runId)`. Requests are a closed union of five purposes; outputs are Zod-validated.

- `DemoRuntime` — deterministic rule-based understanding and template composition. Offline. Used for the demo, the
  onboarding example and tests. Selected explicitly; never a fallback.
- `ClaudeRuntime` — the default for real work. Anthropic's SDK with a company API key: one stand-alone request per task, no
  tools, answers held to a JSON schema and validated again. Uses the model level it is given.
- `ClaudeAppRuntime` — the employee's own Claude app. `execute` parks the request until the app fetches it; the run is
  `waiting_for_input` meanwhile, and `queued` work of other cases continues. The add-on (`apps/desktop/src/claude-addon`, an MCP server
  packed as a desktop extension) talks to `ClaudeAppDesk` over `ClaudeAppLink`, a local socket with a secret per start. Five requests
  exist: hello, list, take, hand in, add message. Reading a message waits too, so a case can be open before anything has been understood.
  A message from a chat goes through `ClaudeAppCases`, which decides whose it is and which case it joins; `CaseClients` lets the employee confirm
  or correct a client that was only a guess.
- `OpenClawRuntime` — `POST /v1/responses` on a loopback gateway: model `openclaw/<agent>`, no tools, no session
  reuse, no model override header, redirects refused, request size limited, timeout and bounded retries, `function_call`
  output rejected, empty/incomplete answers rejected. Usage tokens recorded when the gateway reports them.
- Keys and tokens are read per request from OS-protected storage in the main process.
- `RunQueue.ask` is the only caller. It applies policy, the daily limit and the monthly budget, picks the level
  (`domain/model-routing.ts`), gives a failed answer one try on the next level, and records tokens and cost per attempt.

See `docs/CLAUDE-SETUP.md`, `docs/CLAUDE-APP-SETUP.md`, `docs/OPENCLAW-SETUP.md` and `docs/research/` for the verified gateway facts.

## Policy
`domain/policy.ts` decides every capability: allowed, requires the employee, or denied. Profiles, role templates and
documents cannot change it. Client-scoped resources are refused across clients unless a call explicitly authorises a
cross-client operation. Policy version is part of every approval fingerprint; approvals from another policy version are
invalidated at start.

## Customisation
`EmployeeProfile` (strict, versioned) carries branding and preferences only. `RoleTemplate` (data) suggests workflows,
assistants, quick actions, follow-up interval, layout and validation sets. Local settings (`AppSettings`) carry view,
theme, notifications, runtime connection and limits. Hierarchy: application defaults → role template → profile →
local settings; none of them can grant a capability.

## Interface
- One `useQuery(name, input, topics)` hook: re-reads when a watched topic changes; no polling.
- UI state (selected case, filters, unsaved draft text, view) lives in one Zustand store, so switching Office/Queue
  keeps everything.
- The pixel office is Canvas 2D at 480×270 logical pixels scaled by integers, with DOM buttons layered on top for
  focus, keyboard and screen readers. It pauses when hidden, caps at 30 fps and honours reduced motion.

## Future private-server host
The core has no Electron dependency. A server host would create one `Office` per employee and expose the same command
table over authenticated HTTP with server-sent "changed" events. See `docs/VPS-MIGRATION.md`.
