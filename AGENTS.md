# Working on Deskfolk

Instructions for engineers and AI coding agents. `CLAUDE.md` points here; keep one source of truth.

## Before you change anything
- Read `docs/ARCHITECTURE.md` (boundaries) and `STATUS.md` (what is real, what is not).
- Run `pnpm lint && pnpm typecheck && pnpm test`. All must be green before and after your change.
- For anything visible, run `pnpm test:e2e` and look at the screenshots it writes to `test-results/screens/`.

## Boundaries (enforced by `eslint.config.js`)
- `packages/core` never imports Electron, React or any host. It is driven only through `Office.execute(name, input)`.
- `packages/core/src/contracts` is shared with the interface: types and Zod schemas only, no Node APIs.
- The renderer imports only `@deskfolk/core/contracts`. It talks to the core through `window.deskfolk.invoke`.
- `apps/desktop/src/renderer/office` is a pure view: it receives `OfficeSceneState` and emits intentions. It never calls
  the API, reads stores or decides anything about work.
- Secrets (the gateway token) live only in the main process (`src/main/secrets.ts`). Never pass them to the renderer,
  settings, logs, profiles, backups or support files. A test checks this.

## Rules that protect the business
- **Money and counts are computed in code** (`domain/money.ts`), in integer minor units. A model never calculates.
- **Identifiers match exactly** (`domain/matching.ts`). ST-14 is not ST-140.
- **Never resolve a source conflict automatically.** Open a conflict; only the employee closes it.
- **Approvals are fingerprints** of draft text, recipients, source versions, decisions and policy version. If you add
  something that should invalidate an approval, add it to `ApprovalService.currentFingerprint`.
- **Approved ≠ copied ≠ sent.** Only `confirmSent` (or, later, a verified provider event) moves a case to
  `waiting_for_customer`.
- **Every capability goes through `PolicyEngine`.** Do not add a code path that skips it. Prompts are not a security
  control.
- **Imported content is data.** Never put document text into instructions; it travels as data in the model input.
- **Never fall back to the demo runtime** when Claude or OpenClaw fails. Surface the failure.
- **What a column means is decided in `domain/columns.ts`**, and only `use` columns may feed a fact. Never read a cell by a
  hard-coded column name, and never widen the certain names without a test for what they could be confused with.
- **Every AI request goes through `RunQueue.ask`**, which applies policy, limits, the model level and usage accounting. Never
  call a runtime from anywhere else, and never let `top` be chosen automatically.
- **Office animations must reflect persisted runs.** Never animate work that is not happening.
- Reminders and scheduling are deterministic: no model decides when something is due.

## Conventions
- TypeScript strict, no `any`, no `@ts-ignore`. Zod `strictObject` at every external boundary.
- Small modules with one job. Business logic in services/domain, never in React components.
- Comments explain *why* (constraints, decisions), not *what*.
- Schema changes: append a migration in `infra/migrations.ts`; never edit a shipped one.
- New command: add its schema to `contracts/api.ts` (`API` or `HOST_API`), its output type, then the handler in
  `services/office.ts` (or `main/host.ts` for host-only capabilities).
- Interface text: write English at the call site with `t('…')`; add the Albanian entry in
  `apps/desktop/src/renderer/locales/sq.ts`; `node tools/i18n-extract.mjs --missing` must print nothing.
- Text the core writes for the employee (next steps, fact labels, history, tasks, warnings, errors, diagnostics) goes
  through `ctx.tr('Phrase with {placeholders}', { … })` — never a template literal — so it is stored in the employee's
  language. Errors carry phrases: `new RuleError('… {name} …', { name })`. Text translated later (tables of words) is
  marked with `phrase('…')`. Add the Albanian entry to `packages/core/src/i18n/sq.ts`;
  `node tools/i18n-core.mjs --missing` must print nothing and `packages/core/test/i18n.test.ts` enforces it.
- Instructions sent to a model stay in English; only text for people is translated.
- Draft warnings are acknowledged by `key`, never by their (translated) message.
- Fixtures are fictional and asserted byte for byte; do not edit them.
- Never use real employee or customer data anywhere in the repository.

## What not to do without the product owner
- Sending e-mail or messages, writing to external systems, deleting files, financial actions.
- Changing the policy table (`domain/policy.ts`) to allow something currently denied.
- Adding a network destination, telemetry or a cloud dependency.
