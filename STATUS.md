# Status — 24 December 2026

**Stage:** working pilot build. The first business scenario (B2B sales) runs end to end in the real desktop app and is
covered by automated tests; the second (operations, Albanian) and third (meeting notes) run on the same engine.
**Not production-ready:** not tried on a second Mac, only small trials with a real AI model, nothing run on Windows.

## Implemented
- Electron desktop app (macOS verified), sandboxed renderer, strict CSP, one validated IPC channel, OS-protected token.
- SQLite workspace with migrations, FTS search, transactions, crash and sleep recovery; separate demo workspace with a
  simulated clock.
- From a client's message to a reply that is on its way in three clicks: one box on the first screen takes a pasted message and recognises the
  client without AI, *Prepare the reply* opens the case, *Approve and copy* approves exactly what is copied, *I sent it* sets the reminder. The
  same in the office and the queue, in English and Albanian.
- Control+Option+R (Ctrl+Alt+R on Windows) brings a copied message to Deskfolk from any program. The clipboard is read only then.
- On a Mac: `pnpm install:mac` builds the app and puts it into *Applications*, or updates it there; `pnpm package:mac` makes the installer for other
  Macs and says what is missing from Apple. An icon of its own.
- *Show me one now* in the settings shows whether the computer lets Deskfolk remind the employee. If it does not, the app's icon moves instead.
- The same message is not opened twice; with an open case, one question decides whether a message belongs to it. A case names the lists it
  misses and takes them on the spot. *Close case* asks first. A double click counts once.
- Every client case shows its four steps, one next action in plain words, and the reply to check or send first.
- *Set up Deskfolk*: seven steps read from what really works, with the next one marked, steps waiting for IT named as such, and
  *I do not need this*. A short version is on the first screen until it is done or hidden.
- *Try an example* in the employee's own office: a made-up request with its own lists, answered through the employee's own AI connection, never mixed
  with real data, and removed completely with one click. English and Albanian.
- Clients from a CSV or Excel list: columns recognised in English and Albanian, preview before storing, several contacts per company,
  look-alike names left to the employee, at most 5,000 rows.
- Update rhythm per list: old lists in the morning list, the Library room and on the replies built from them; *It is still correct*;
  a newer file replaces the old one after one question, keeping its column meanings and history.
- Cases, clients, contacts, messages, timeline, activity, search, command palette (⌘/Ctrl+K), new work from every screen (⌘/Ctrl+N).
- Documents: CSV, XLSX (values only, no formulas/macros/links), text, Markdown, text PDF; versions, fingerprints,
  scoping (company / client / case), "see what was read", replacement history.
- Research: exact key lookups, code-computed totals and shortages, missing-information facts, row/column evidence,
  conflict detection and recorded decisions.
- Column names in English and Albanian, combined price and stock files, two-price and VAT handling, *Check columns* dialog,
  remembered per file and per set of columns. Reads title rows, semicolons, decimal commas, Windows-encoded CSV and Excel
  dates. Values that could mean two things are refused, not guessed.
- Quotes for several products: table with evidence, guarded total, values checked against their own product, editable products
  and quantities, missed and changed products pointed out.
- Lookups for any team: explained tables answer general replies by code, name or client; only ticked columns are used; rows
  of other clients are withheld (orders too). Quick questions answered from files without AI.
- Company systems (read-only): a JSON list from an API with a read-only key, tried before it is stored, numbered and linked
  pages, scheduled and before-reply updates, earlier copy kept when an update fails or looks incomplete, approvals bound to
  the values a case uses. JSON files can be imported too. Setup: `docs/API-SOURCES.md`.
- Drafts: compose, revise (shorten, clarity, tone, translate, free-form with a real AI), history with word diff, restore,
  late-AI-result protection; deterministic claim checking with personal acknowledgement of blocking findings.
- Approvals bound to fingerprints, invalidation on any relevant change, expiry, snooze, reject; copy approved; "I sent
  it"; manual reply recording.
- Reminders: business days, working hours, holidays, IANA time zones, DST, recurrence, snooze, exactly-once recovery,
  follow-up cancellation on reply; notifications with quiet hours; tray and login item.
- Memory: proposals, confirmation, scopes, expiry, uses, correction, deletion with tombstones and stale summaries.
- Daily briefing (deterministic), client briefing, "waiting more than N days", "what did I promise".
- Meeting notes → proposed tasks with assignees and resolved/ambiguous dates; document summary.
- Six assistants with pause/resume, real activity, usage counters; four opt-in automations with pause-all.
- Policy engine with a read-only permissions view.
- Direct Claude connection (default for real work): company API key in OS-protected storage, a model chosen per task, one
  automatic try on a stronger model when an answer fails its checks, *Try a stronger model* on a reply, monthly budget,
  daily limit, cost per model. Setup: `docs/CLAUDE-SETUP.md`.
- The employee's own Claude app instead of a key: an add-on fetches waiting work and saves drafts, with the same checks; waiting work
  survives a restart. A client's message pasted into the Claude app becomes a case too; a client known only by name has to be confirmed before
  anything can be approved. Setup: `docs/CLAUDE-APP-SETUP.md`.
- AgentRuntime with DemoRuntime, ClaudeRuntime, ClaudeAppRuntime and OpenClawRuntime; connection diagnostic separating verified checks from IT
  declarations; daily request limit; local-only requirement.
- Office view: original pixel-art two-floor office, six assistants and the owner, nav-graph walking, real status
  bubbles and room badges, keyboard and screen-reader buttons, reduced motion, pause when hidden.
- Queue view with Today briefing; both views share selection, filters and unsaved draft text.
- Welcome in three pages (who you are, who writes, where you look things up), profile import, administrator profile editor with live preview,
  four example profiles. A short menu, with the rest under *More*.
- Interface in English and Albanian (1265 entries); Albanian dates formatted explicitly.
- Text the core writes (next steps, fact labels, suggested tasks, history, draft warnings, errors, briefing, AI
  diagnostic, permission reasons, meeting-note summaries) is produced in the employee's language: 830 phrases, Albanian
  complete, enforced by `packages/core/test/i18n.test.ts`. Draft warnings are ticked by a language-independent key.
- Gmail drafts (step 1 of e-mail): Google sign-in (loopback + PKCE, OS-protected refresh token), approved reply placed
  as a Gmail draft, replaced after re-approval, presence check, "sent or deleted?" asked of the employee, uncertain
  writes never retried, account bound into approvals. Deskfolk cannot send. Setup: `docs/GMAIL-SETUP.md`.
- Client inbox from Gmail (read-only, optional): e-mails from saved clients or with the label "Deskfolk", *Start* to open a
  case, answers filed in their case with the reminder cancelled and approvals ended, drafts as replies in the client's
  conversation, sent replies noticed with the text really sent, Gmail checked before due reminders after a break.
- Google Chat (read-only, optional): the employee chooses chats as a client's or as colleagues'; clients' messages start or join a
  case; colleagues' answers join a case and enter the reply only after *Use in the reply*, checked against exactly what was said;
  the approved reply is copied without a subject. Deskfolk cannot write in Google Chat. It asks when a chat set to colleagues looks
  like a client's.
- `pnpm practice`: a throwaway office with a pretend Google Chat and a page of steps (English only; from a clone of the repository,
  not in the installed app). Started and stopped for real on macOS; not tried on Windows.
- Encrypted backup and staged, verified restore with rollback copy.
- CLI: `create-profile`, `prepare-gateway` (with schema check), `db`, `measure`, `i18n-extract`.
- Packaging for macOS (DMG for Apple silicon and Intel, signed and approved by Apple, closed to foreign code and debuggers) and a
  configuration for Windows (NSIS per user).
- Documentation set listed in README.

## Test results (this machine: macOS, Apple Silicon)
| Suite | Result |
|---|---|
| `pnpm lint` | clean |
| `pnpm typecheck` | clean |
| `pnpm test` (Vitest) | **554 passed**, 14 skipped (opt-in live gateway and live Claude) across 33 files |
| `pnpm test:e2e` (Playwright, real Electron app) | **38 passed**, 2 more run only against a packed app: three real mouse clicks from a pasted message to *I sent it*, in the office in English and in the queue in Albanian; a double click that counts once; a changed reply approved in one step and an invented price stopped; missing lists added in the case; a second message beside unfinished text; the shortcut, with pretend keys and clipboard; whether reminders appear, with a pretend answer from the system; the three welcome pages and the short menu; the made-up example in an employee's own office, from its button to its removal; the same in Albanian from the welcome screens and across a restart, both with a simulated Claude; a client's message pasted into the Claude app, from an outdated add-on to a confirmed client and an approved reply, with the real add-on file and a simulated Claude; the wrong client corrected in Albanian before the reply can go out; replies through the employee's own Claude app, with the real add-on file and a simulated Claude, across a restart; its setup in Albanian; a new employee's way from an empty office to clients from a list, company data and a newer stock list; the same start in Albanian for an operations employee; a reply that warns about an old list until it is confirmed; the practice office, following the steps on its page; a client's Google Chat message to a reply that uses a colleague's confirmed answer, copied, marked as sent and answered in the same chat; Google Chat beside e-mails in Albanian, and a chat taken away again (both against a local fake Google); a first-time employee's walk through one case, checking that each step says what to do next; a client e-mail from the Gmail inbox to a reply in its conversation, noticed as sent, and the client's answer back in the case, against a local fake Google; an e-mail from someone new, in Albanian; a dashboard connection from a wrong key to a quote on live prices and a changed price, against a local fake; a two-product quote with corrected quantities and a blocked wrong price; a support table from setup to a reply, a withheld row and a quick question; an Albanian price list with two prices, from *Check columns* to a checked quote; Claude connection from entering the key to a stronger-model reply and its cost, against a local fake; sales 21-step flow with two restarts; operations fully in Albanian (including core-written text); Gmail draft from sign-in to "I sent it" against a local fake Google; backup/restore with restart; every screen at 1366×768 and 1440×900; office keyboard navigation; dark theme |
| The packed macOS app, driven by the same tests | **33 passed**, among them two that try to misuse it; the files that need a pretend Claude or Google are left out. The same 33 with a copy signed and protected like the real one |
| The signed installers for both kinds of Mac, treated on this Mac like a download | built, signed and approved by Apple in under 3 minutes each; the file opens, macOS accepts the app as *Notarized Developer ID*, and it starts with an empty office (the Intel one through Apple's translation). The Apple silicon one refuses foreign code and a debugging port |
| Installed from a fresh clone, with nothing downloaded before | `pnpm install` 80 s, `pnpm install:mac` 11 s on this Mac and a fast connection; refused to update while Deskfolk was open, then updated it |

Covered failure and security cases include: malicious instructions in a document, spreadsheet formulas, macros and
external links, decompression bomb, another client's document, similar client names, invented price, invented date and
promise, a phone or street number in the employee's own signature, tool request from the model, profile with unknown
permissions, gateway redirect, non-loopback destination, draft edited after approval, source replaced after approval,
result after cancellation, double click, crash during a run, computer off across a due time, wrong/damaged backup,
provider unavailable (no demo fallback), token never stored outside OS storage.

## Measured (packaged unsigned build, demo runtime, 3 runs, `tools/measure/measure.mjs`)
| Measure | Result |
|---|---|
| Launch to first screen | median 405 ms (first-ever launch, measured earlier: 1.6 s) |
| Paste inquiry → draft ready for review | median 52 ms (demo runtime; excludes model latency) |
| Memory, idle office view, all Electron processes | ~520 MB working set (main ≈ 228, renderer ≈ 150, GPU ≈ 99, utility ≈ 48) |
| CPU, office view idle / window hidden | 0.6% / ~1% |
OpenClaw gateway and model resources are not included and have not been measured.

## Not verified
- **Real company files**: column recognition is tested with files written to look like common Kosovo and Albanian exports,
  not with actual exports from the company's systems.
- **Real company systems**: never contacted. Connections are tested only against a local fake dashboard; the first check is at
  the end of `docs/API-SOURCES.md`.
- **Real Claude models**: only small trials through the add-on (Sonnet via Claude Code, 23 December 2026, fictional data). Three waiting replies in
  about 18 seconds, and seven messages pasted into a chat in 4 to 15 seconds each: correct amounts, no invented date, two in Albanian, no hidden
  instruction followed. The built-in example in three new offices, through add-on 0.1.0, in about 8 seconds each: right as well. That is not a
  measurement of quality. The API key connection has never called
  a real model; its requests, errors, model choice, budget and cost are tested against a local fake.
- **The Claude desktop app itself**: one whole reply so far. On 23 December 2026, on one Mac, with add-on 0.1.0 and the installed Deskfolk, its first user
  took the built-in example from the waiting request to *I sent it* in under a minute, with the right amounts. Not confirmed there yet: a pasted message, a
  reply in Albanian, the update to 0.2.0, the *Open Claude* link (it is not recorded how that reply was started), and Windows.
- **Real OpenClaw gateway**: adapter tested only against a local fake implementing the documented API of v2026.12.17.
  The generated gateway configuration has not been validated against a real `openclaw config schema`.
- **Windows**: nothing built or run. DPAPI, notifications, NSIS installer, login item are configuration only.
- **Another Mac**: Deskfolk has run only on the Mac it was built on, with macOS 27. Nobody has opened a signed installer anywhere else, seen what
  macOS asks the first time, or tried an older macOS.
- **A notification, seen by a person**: macOS accepts it from the signed copy and refuses it from an unsigned one (checked on macOS 27). Nobody has
  confirmed one on the screen yet, or the icon moving when it is refused.
- **A real Intel Mac**: not tried. The Intel version is built, and three end-to-end tests passed with it on an Apple silicon Mac, through Apple's
  translation. That is far too slow to say anything about its speed.
- **Windows ARM**: not tested; not claimed.
- **Low-end hardware and 8 GB machines**: not measured.
- **Whether three clicks are enough**: nobody has used the new start for real work yet. It is counted in tests, not watched with a person.
- **The shortcut, pressed by a person**: in the tests both the keys and the clipboard are stand-ins, so that no test takes them from whoever uses the
  computer. macOS accepts the key combination (checked on one Mac). It may ask for permission to paste the first time; that question has not
  been seen. Nothing of this has been tried on Windows.
- **IPC sender-frame check**: implemented, not covered by an automated test.
- **Albanian wording**: machine-produced; needs a native speaker's review (see list below).
- **Clean-account install, upgrade from a previous version**: not performed. An installed copy was replaced by a newer build of the same version, with
  its data unchanged.
- **Gmail with a real Google Workspace account**: not performed. Sign-in and the Gmail API were tested only against a
  local fake following Google's documentation; the acceptance test in `docs/GMAIL-SETUP.md` is still to be run. This
  includes the client inbox: no real e-mail has been read, so unusual formatting (newsletters, Outlook replies, forwarded
  chains) may need adjustments.
- **Google Chat with a real account**: not performed, like Gmail. No real chat has been listed or read.

## Known issues and limitations
- Client lists: an existing client's name and language are never changed by an import, only new contacts are added.
- A "newer copy" is recognised by the same columns, or the same name and kind. A renamed file with changed columns is added as a
  second list.
- Client inbox: checks only while Deskfolk runs and automations are not paused; attachments are named, not opened; Gmail only
  (no Outlook).
- Google Chat: up to 20 chosen chats; checked only while Deskfolk runs and automations are not paused; it cannot see that a copied
  reply was sent, so *I sent it* is needed; people's names appear as Google gives them.
- Replies approved before an update that changes the approval rules need approving again. The last such update let the Claude app pass on messages.
- Company systems whose certificate comes from the company's own authority are refused, with a message that says so.
- Connections are entered on each computer; they are not part of employee profiles.
- Quotes have no discounts, tiered prices or delivery cost lines yet; add them to the draft yourself.
- Names in Albanian messages must appear in their basic form to be found ("Tavolinë pune", not "tavolinës"). Codes always work.
- Core-written records are stored in the language in use when they were written; history entries from before a
  language change stay in the old language (see DECISIONS D14b).
- The demo runtime understands the sample patterns only; free-form revision needs a real AI connection.
- Shipping cost lookup is not implemented: the reply scenario correctly reports it as missing.
- Claim checking is heuristic for free text (see SECURITY.md).
- OpenClaw keeps a transcript of every request on disk; retention is limited by configuration, not avoided.
- No automatic backups; no in-app updates.
- A copy built on the spot is a new app to the Mac's Keychain after every update: with a stored key, macOS asks for the password once.
- Albanian terms to review (machine-produced). Interface: "Koordinatori" (chief of staff), "Për mua", "Koha për
  përcjellje", "Afati {when}", "I ri", "Subjekti" (e-mail subject), "Menaxhim i klientëve", "Punë e përgjithshme".
  Core: "U harrua një fakt nga memoria (fusha: {scope}, …)", "Përcjellje – {name}: {title}", "Në pritje të përgjigjes
  nga {name}", "çmimin për njësi të {item}", status words in "Statusi: …", "Detyra të sugjeruara: {n}",
  "U ndryshua toni: {tone}", "Nisja e dërgesës".

## Blockers needing a decision or access
- The internal dashboard's API address, a read-only key or service account, one example response with made-up values, and
  whether each seller may see all of its data — owner: dashboard team / IT.
- Whether the app should carry the company's name. The pilot's installers carry a person's; for the other, the holder of the company's Apple developer
  account has to create the certificate — owner: company. Authenticode for Windows.
- For employees without their own Claude plan: a Claude API key with a small spending limit for the first real check — owner: IT.
- Whether employees may use their own Claude accounts for client messages — owner: management / IT.
- An approved model and a test machine for the first real gateway, if one is wanted — owner: IT.
- A Google Cloud project with an Internal Desktop OAuth client, and a test Workspace user — owner: Workspace admin.
- A Windows 11 machine for the first Windows run.

## Next implementation step
Put Deskfolk on the first seller's Mac, let them answer ten real messages with it, and watch where they stop (`docs/FIRST-WEEK.md`). Then connect the internal dashboard once its address, key and an example response are available, and run the first check in
`docs/API-SOURCES.md`. Meanwhile, try real (anonymised) exports in the Library and run the real Claude check
(`docs/CLAUDE-SETUP.md`). See `docs/ROADMAP.md`.
