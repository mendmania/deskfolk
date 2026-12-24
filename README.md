# Deskfolk

A personal, local-first digital office for each employee. A small team of assistants prepares work — replies with
evidence, follow-ups, briefings, tasks from meeting notes — and the employee reviews, approves and decides. Nothing is
ever sent on the employee's behalf.

The office can be used as an animated pixel-art building or as a plain, keyboard-first work queue. Both views show the
same work.

> **Status:** working pilot build. The B2B sales scenario runs end to end in the real app and is covered by automated
> tests. Not production-ready: not tried on a second Mac yet, only small trials with a real AI model, no Windows test run yet. See
> [STATUS.md](STATUS.md).

## Set it up with an AI assistant

The easiest way to install Deskfolk: copy the prompt below (the copy button is at its top right) and paste it into an AI
assistant that can run commands on your computer, such as Claude Code. It downloads Deskfolk, asks you a few questions
in plain language and sets up your office. It asks before installing anything, and never asks for your passwords.

```text
Please help me install and set up Deskfolk, a desktop app, on this computer.

1. Check that Git is installed (on a Mac, checking may open a window offering Apple's developer tools: tell me
   first). If it is missing, explain what it is and ask me before installing it.
2. Ask me where to put Deskfolk (suggest a new folder named "deskfolk" in my home folder), then download it straight
   into that folder, using its full path:
   git clone https://github.com/mendmania/deskfolk.git "<full path of the folder>"
3. Open docs/AI-SETUP.md in that folder and follow it step by step. It says what to check, which questions to ask me
   and which commands to run.

Ask me one question at a time, in plain language; I may not be technical. Ask before installing anything or changing
settings on my computer. Never ask me for passwords, API keys or tokens, and never type them anywhere: I enter those
in the app myself.
```

If your assistant cannot run commands, it will give you each command to paste into a terminal yourself. The steps it
follows are in [docs/AI-SETUP.md](docs/AI-SETUP.md); to do it by hand, see [Clone and run](#clone-and-run) below.

## What it does

- **From message to reply in three clicks.** Paste a client's message on the first screen, or copy it in any program and press
  Control+Option+R (Ctrl+Alt+R on Windows). *Prepare the reply*, *Approve and copy*, send it yourself, *I sent it*. The keys read the
  clipboard only when they are pressed, and nothing starts before the first click.
- **Cases, not chats.** Each request becomes a case with its messages, evidence, drafts, approvals, tasks, reminders and
  a timeline.
- **Evidence for every number.** Prices, stock and order status are looked up by exact key in files you chose, and every
  figure links to its row and column. Totals and shortages are calculated in code, never by the model.
- **Your own files, as they are.** Column names in English or Albanian (`çmimi`, `sasia`, `nr. i porosisë`), title rows,
  semicolons, `1.250,00 €` and Excel dates are understood. When a column could mean two things, such as two prices, you
  choose once and Deskfolk remembers.
- **Quotes for several products.** One line per product with its own evidence, and a total that appears only when every price
  is known, in one currency and on one VAT basis. A right price beside the wrong product is stopped. Products and quantities
  can be corrected in the case.
- **Any table can answer questions.** Support requests, warranties, contracts, sellers: say which column names a row and what
  clients may see. Deskfolk finds the row a message mentions, uses only those columns, and never uses one client's row in a
  reply to another. Your own quick questions (`Ku është kërkesa nr. 2042?`) are answered from your files without AI.
- **A guided start.** One list shows what is connected and what is left, read from what really works. Clients come in at once from
  a spreadsheet, checked before anything is stored. *Try an example* prepares a reply to a made-up client in your own office, kept
  apart from real work and removed with one click.
- **Data that stays current.** Each list has an update rhythm. Old ones appear in the morning list and on replies built from them,
  and a newer file replaces the old one after one question.
- **Live data from company systems.** IT connects a list from an internal API with a read-only key. Deskfolk keeps it current,
  shows how old it is, keeps the earlier copy when an update fails, and never writes to the other system.
- **Conflicts are yours to decide.** When two sources disagree, nothing can be approved until you choose; the decision is
  recorded.
- **Approval is bound to the exact text.** Editing the draft, replacing a source or changing a decision invalidates an
  earlier approval. Approving is not sending; copying is not sending; only "I sent it" moves a case to waiting.
- **Follow-ups that survive restarts.** Business-day, time-zone and DST-correct reminders, recovered exactly once after
  the computer was off.
- **Scoped memory.** Lasting client facts are proposed, confirmed by you, used only for that client, and can be forgotten
  completely.
- **Deterministic briefing.** "Good morning" is built from your own records and works with no AI connection.
- **Two roles out of the box**, more by configuration: B2B sales (English) and operations (Albanian) run on the same
  engine. Meeting notes become proposed tasks with resolved — or flagged ambiguous — dates.
- **Per-employee customisation** through a validated profile file; an administrator editor and CLI create them.
- **Claude with a company API key**, called only from the trusted process. Deskfolk picks the cheapest model that suits each
  task, tries a stronger one once when an answer fails its checks, and stops at a monthly budget. A dedicated OpenClaw
  gateway is the alternative, for example for local models. An offline demo runtime powers the demo and the tests.
- **Or your own Claude app, on the subscription you already have.** An add-on lets the Claude desktop app fetch waiting work, start a
  case from a message you paste there, and save drafts. No key and no extra bill; Deskfolk never sees the Claude sign-in ([how](docs/CLAUDE-APP-SETUP.md)).

## Prerequisites

- Node.js **22.12+** (`.nvmrc` pins 22.16.0) and **pnpm 9** (see step 2 below).
- Git.
- macOS (Apple Silicon tested) or Windows 11 x64 (configured, not yet tested — see STATUS).
- No database server and no Docker. The network is needed for `pnpm install` (packages and Electron); after that,
  development and the demo run offline.

## Clone and run

1. Get the code:

   ```bash
   git clone https://github.com/mendmania/deskfolk.git
   ```

   ```bash
   cd deskfolk
   ```

   `gh repo clone mendmania/deskfolk` also works, but only if you have an SSH key on GitHub or the CLI is set to HTTPS
   (`gh config set git_protocol https`).

2. Get pnpm 9. On Node.js 22 or 24, Corepack provides the exact version named in `package.json` (with nvm,
   `nvm install` first reads `.nvmrc`):

   ```bash
   corepack enable
   ```

   Node.js 25 and newer no longer include Corepack; use `npm install --global pnpm@9.14.4` instead.

3. Install dependencies. The first time, this also downloads Electron for your platform (about 120 MB):

   ```bash
   pnpm install
   ```

4. Start the demo office:

   ```bash
   pnpm demo
   ```

5. Optional: check that everything works on your machine. The end-to-end tests build the app and open real windows for
   about half a minute:

   ```bash
   pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e
   ```

To update an existing clone later, run `git pull`, then `pnpm install` again in case dependencies changed.

**Use it every day on a Mac:** `pnpm install:mac` builds Deskfolk and puts it into *Applications*, so nobody needs a terminal afterwards.
Run it again after an update. It works on that Mac only; for a file that every Mac opens, see
[docs/DEPLOYMENT-MACOS.md](docs/DEPLOYMENT-MACOS.md).

`pnpm demo` opens the **demo office**: fictional clients, a simulated clock fixed at Monday 21 December 2026 09:15
Europe/Belgrade, and the built-in demo assistant. The amber bar at the top marks it; "Next day" moves the demo clock
(the computer's clock is never changed). Demo data lives in its own folder, separate from real work.

`pnpm dev` opens the normal (live) office. On first launch, three short pages ask who you are (or for a profile file), who writes your
replies, and in which files you look things up. Everything on them can be left for later.

### Try the sales scenario (two minutes)

1. `pnpm demo`. On the welcome screen choose **Arta Demo** under *Or be one of the sample colleagues*, then **Continue** twice,
   **Use the sample lists** and **Go to my office**.
2. Click **Sales inquiry (Lisi Studio)** next to the message box. The message appears in it; click **Prepare the reply**.
3. Read the draft; click any `prices.csv, row 2` link to see the exact cell.
4. Under *Sources for this case*, add `prices-conflict.csv` from *Sample files*: the case blocks until you choose a price.
5. **Approve and copy**, then **I sent it**. A follow-up appears for Wednesday 09:15.
6. **Record client reply** and paste `fixtures/sales/reply.txt`: the follow-up is cancelled, shipping cost is flagged as
   missing, and "preferred currency: EUR" waits for your confirmation.

### Try Google Chat without a Google account (five minutes)

`pnpm practice` opens a new practice office and, in your browser, a page that plays Google Chat. Follow the ten steps on that page:
you write as the client and as a colleague, and see what Deskfolk does with it. Everyone is made up, nothing leaves the computer,
and the office is deleted when you quit Deskfolk. Your demo and live offices are not touched.

It shows how the feature works, not that your company's Google setup does; for that, use the test in
[docs/GMAIL-SETUP.md](docs/GMAIL-SETUP.md).

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm demo` | Run the desktop app (live / demo office) with hot reload |
| `pnpm practice` | Open a practice office with a pretend Google Chat, and a page with steps to follow |
| `pnpm build` | Production build into `apps/desktop/out` |
| `pnpm lint` | ESLint, including architectural boundary rules |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm test` | Unit and integration tests (Vitest) |
| `pnpm test:e2e` | Builds, then drives the real Electron app with Playwright |
| `pnpm db:migrate` / `pnpm db:seed` | Migrate / seed a development database at `.dev/deskfolk.sqlite` |
| `pnpm install:mac` | Build Deskfolk and put it into this Mac's *Applications* folder |
| `pnpm package:mac` / `pnpm package:win` | Build an installer for other computers (see the deployment guides for signing) |
| `node tools/create-profile.mjs --help` | Create or check an employee profile |
| `node tools/prepare-gateway.mjs --help` | Generate a reviewable OpenClaw gateway configuration |
| `node tools/measure/measure.mjs [exe]` | Measure startup, memory, CPU and workflow latency |
| `node tools/i18n-extract.mjs --missing` | List interface text without an Albanian translation |
| `node tools/i18n-core.mjs --missing` | List text written by the core without an Albanian translation |

## Repository

```
apps/desktop/            Electron app
  src/main/              trusted process: window, IPC, OS secrets, dialogs, notifications
  src/preload/           the single bridge object exposed to the interface
  src/renderer/          React interface (sandboxed, no Node)
    office/              pixel-art office renderer (pure view, Canvas 2D)
    screens/ shell/ ui/  screens, app chrome, design-system components
packages/core/           everything that is not presentation or host
  src/contracts/         types and schemas shared with the interface
  src/domain/            business rules: money, matching, time, state machines, policy, claim checking
  src/services/          use cases: cases, documents, research, drafts, approvals, reminders, memory, …
  src/runtime/           AgentRuntime: ClaudeRuntime, ClaudeAppRuntime, OpenClawRuntime, DemoRuntime
  src/documents/         CSV, XLSX, JSON, PDF and text readers
  src/integrations/      Gmail drafts and client inbox, Google Chat, read-only company systems
  src/infra/             SQLite wrapper, migrations, clock, ids
  src/tools/             administrator CLIs (launched from tools/)
  test/                  unit and integration tests; fake Claude, OpenClaw, Google and dashboard servers
e2e/                     end-to-end tests against the built app
fixtures/                fictional sample data and example profiles
tools/                   CLI launchers, installing on a Mac, the app icon, the Google Chat practice office, measurement, i18n extraction
docs/                    product, architecture, deployment, security and employee documents
```

## Troubleshooting

- **`node:sqlite` ExperimentalWarning** in test output is expected: Node's built-in SQLite is used on purpose (no native
  module to rebuild). It is stable in the Electron runtime the app ships with.
- **Blank window after a build change**: run `pnpm build` again; `pnpm test:e2e` always rebuilds first.
- **Reset the demo**: quit the app and delete the `demo-workspace` folder inside the app data folder
  (Settings → Diagnostics and support → Open data folder shows it).
- **"Claude is not connected yet"** in live mode: see [docs/CLAUDE-SETUP.md](docs/CLAUDE-SETUP.md), or
  [docs/CLAUDE-APP-SETUP.md](docs/CLAUDE-APP-SETUP.md) to use your own Claude app.
- **"The AI gateway is not running"** in live mode: see [docs/OPENCLAW-SETUP.md](docs/OPENCLAW-SETUP.md).

## Documents

[Product](docs/PRODUCT.md) · [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md) ·
[Decisions](docs/DECISIONS.md) · [Status](STATUS.md) · [Roadmap](docs/ROADMAP.md) ·
[Setup with an AI assistant](docs/AI-SETUP.md) · [Claude setup](docs/CLAUDE-SETUP.md) · [Your own Claude app](docs/CLAUDE-APP-SETUP.md) · [OpenClaw setup](docs/OPENCLAW-SETUP.md) · [Gmail and Google Chat setup](docs/GMAIL-SETUP.md) · [Connecting a company system](docs/API-SOURCES.md) · [Employee onboarding](docs/EMPLOYEE-ONBOARDING.md) ·
[Employee guide](docs/EMPLOYEE-GUIDE.md) · [The first week](docs/FIRST-WEEK.md) · [macOS deployment](docs/DEPLOYMENT-MACOS.md) ·
[Windows deployment](docs/DEPLOYMENT-WINDOWS.md) · [Backup and restore](docs/BACKUP-RESTORE.md) ·
[VPS migration](docs/VPS-MIGRATION.md)

## Licence

[MIT](LICENSE). The bundled fonts, Atkinson Hyperlegible Next and Pixelify Sans, come from their npm packages under the
SIL Open Font License 1.1, which still applies to them.
