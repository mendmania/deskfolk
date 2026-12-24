# Decisions

Each entry: what was decided, the alternatives, and why. Newest last.

### D1 — Cases, not conversations, are the unit of work
A chat transcript cannot carry evidence, approvals, reminders and status. A case can, and gives every piece of work a
visible next action. Chat-style capture is kept for input only.

### D2 — Two packages instead of eleven
The brief sketched `core`, `database`, `workflows`, `memory`, `permissions`, … Separate packages would add build
plumbing without a second consumer. One `packages/core` with folders by layer, plus `apps/desktop`; boundaries are
enforced by lint rules instead.

### D3 — Node's built-in SQLite, not better-sqlite3 + Drizzle
Electron 45 ships Node 24 with `node:sqlite` (SQLite 3.54, FTS5). Using it removes native-module rebuilds per Electron
version and per OS — the most common cause of broken Electron installers. Drizzle was not needed: the schema is
explicit SQL in one migration list, services own their queries, and a thin `Db` wrapper isolates the driver.
Trade-off: the API is marked experimental in Node 22 (dev/test only); verified working in the shipped Electron.

### D4 — Canvas 2D instead of PixiJS
A 480×270 scene with seven characters does not need WebGL. Canvas 2D with a pre-rendered background, integer scaling and
a 30 fps cap is smaller, simpler and runs on any laptop GPU. DOM buttons over the canvas give focus, keyboard and screen
reader support for free.

### D5 — Six assistants are responsibilities, not six AI sessions
Only understanding and wording call a model. Research, quality review, scheduling and operations are deterministic code.
This is cheaper, faster, testable, and means the numbers are always right.

### D6 — OpenResponses HTTP endpoint, not the gateway WebSocket protocol
OpenClaw's embedding guide recommends WebSocket RPC for control-plane hosts. Deskfolk needs one thing: a bounded text
completion. The HTTP endpoint is documented, stateless by default, easy to fake in tests and to restrict. Deskfolk does
not spawn or manage the gateway; IT runs it as a per-profile service. Revisit if streaming or richer health data is
needed.

### D7 — No structured-output mode; validate JSON ourselves
`/v1/responses` in v2026.12.17 accepts only `text.format = text`. The adapter asks for JSON in the instructions, accepts
only a bare object (or one fenced block), and validates with Zod. Malformed output is an error, never "best effort".

### D8 — Deterministic claim checking instead of a reviewer model
A second model approving the first shares its failure modes and adds cost. Amounts, numbers, dates, identifiers, client
names and known promise patterns are checked against evidence in code. Blocking findings require the employee's
explicit personal check.

### D9 — Approval as a fingerprint, with explicit invalidation
Comparing a hash of everything that matters (text, recipients, source versions, decisions, policy version) is simpler
and stricter than tracking individual change events. `revalidate` runs after every relevant change.

### D10 — Conflicts stop the case
When active sources disagree on a value, the case is blocked and the employee chooses; the decision is logged and stays
valid only while the same options are on the table. Picking "the newest file" automatically was rejected: dates in files
are often wrong.

### D11 — Demo runtime is explicit and visibly marked
Demo mode uses a separate data folder, a simulated clock and an amber banner. A production failure never falls back to
demo answers; tests assert this.

### D12 — Memory needs confirmation and has tombstones
Ordinary work state is saved automatically. Durable facts from a client's words are proposed and need confirmation.
Deleting a memory records a tombstone of its source so the same message cannot recreate it.

### D13 — Profiles carry no permissions
Presentation and preferences only, strict schema. Permissions are code; a profile from e-mail cannot widen them.

### D14 — Albanian through English-keyed dictionary
Interface text is written in English at the call site and looked up in `locales/sq.ts`. A missing entry falls back to
English and the extractor lists it. Avoids an i18n framework and key-naming overhead for two languages.

### D14b — Core text is written in the employee's language when created
Next steps, fact labels, history entries, suggested tasks, warnings, errors and diagnostics are produced by the core
through a translator keyed by the English phrase, in the employee's interface language at that moment — like any other
record. Alternative considered: store message keys and parameters and render them in the interface. Rejected for now:
every record type would need a parallel structured form and the renderer would need the core's whole vocabulary. Cost
of the chosen approach: entries written before a language change stay in the old language. Warnings are acknowledged by
a language-independent key, so a language change never invalidates an employee's checks.

### D15 — Backups with age, staged restore
`age-encryption` (passphrase via scrypt) is a reviewed format with an audited JS implementation. Restores are fully
verified in a staging folder and swapped in on the next start, keeping a rollback copy.

### D16 — Fonts
Atkinson Hyperlegible Next for all business text (designed for legibility, tabular figures); Pixelify Sans only for room
signs, assistant names and the monogram. Both bundled, no network.

### D17 — TypeScript 6, not 7
typescript-eslint 8.76 supports TypeScript < 6.1. Pinned to 6.0.x until the linter supports 7.

### D18 — Gmail: drafts in the employee's mailbox, not sending
Step 1 of e-mail puts the approved reply into Gmail as a draft; the employee sends it from Gmail and confirms in
Deskfolk. Alternatives: send from Deskfolk (rejected for now: the brief forbids automatic sending in the first release,
and a separate Send needs its own approval binding and duplicate protection), or a `mailto:` link (no Workspace setup,
but loses formatting control and long bodies). Google has no draft-only scope, so the smallest scope, `gmail.compose`,
is used and "never sends" is enforced in code and tests, and stated to IT. Without a read scope a vanished draft cannot
be classified, so the employee is asked; status is never guessed. Sign-in is per employee in the system browser
(loopback + PKCE); the client ID is a setting, the secret and refresh token are OS-protected; nothing goes into profiles.

### D19 — Claude directly by default; OpenClaw optional
The brief made a dedicated OpenClaw gateway per employee the only production runtime. For a company-wide tool that is a
second service to install, secure and update on every laptop, and nothing Deskfolk needs from it: it asks for five kinds
of bounded text and gives the model no tools. The direct connection needs one API key per person, lets Deskfolk choose
the model per request (the gateway adapter deliberately cannot), and reports exact usage. OpenClaw stays for local models
and companies that want a gateway; offices already set to it are not changed. Employees' own Claude plans are not
supported because Anthropic does not permit it for other apps.

### D20 — Fixed rules choose the model, code decides about a second try
Routing is a small table over the kind of task, text length and language. A model that classifies difficulty would cost a
request, add delay and be harder to explain. Difficulty shows up where it can be checked: if an answer breaks the schema
or a draft fails the claim check, the next level gets one try. Level "top" is reachable only by an explicit click that IT
allowed. Costs are integer nano-dollars from a dated price table; the budget is an estimate, and the Claude Console limit
is the real protection. The message read when work is pasted is reused when it starts, so it is paid for once and the
work follows the reading the employee confirmed. Prompt caching is not used: each request is short and different.

### D21 — Column names: a fixed vocabulary, then the employee, never a guess
`domain/columns.ts` lists the exact names used without asking, in English and Albanian, per meaning. Anything weaker is a
suggestion, and the file is not used until the employee confirms it. Reasons to doubt are deliberate: two possible selling
prices, "Sasia" beside a price (it may be a pack size), a planned delivery date, a minimum stock level. A purchase price is
never even suggested. A guess is shown but not filled in, because a wrong price accepted by habit reaches a client.
Confirmed meanings belong to the source, apply to its next versions, and are copied to new files with the same set of
columns; if a confirmed column disappears, the file waits for an answer instead of switching to a similar one. Asking a
model to map columns was left out: the vocabulary covers the usual names, and the employee has to confirm the rest anyway.
To teach Deskfolk a new name, add it to the vocabulary with a test in `columns.test.ts`.

### D22 — Numbers and dates that can mean two things are refused
"1.200" may be 1.2 or 1200, and 05/12 may be May or December. `domain/cells.ts` reads what is certain (both separators,
several groups, a day above 12 elsewhere in the column) and otherwise reports the value as unreadable, quoting it.

### D23 — VAT is a fact like any other
Drafts used to say "excluding VAT" whatever the price list said. The VAT basis now comes from the file or the employee, is
shown with the other facts, and is checked: a draft that contradicts it, or states it when no source does, is blocked.
The approval fingerprint now also covers the facts themselves, because re-reading the same file differently must end an
approval. Approvals given before this change have to be given again.

### D24 — Any table answers questions, after the employee says what may leave it
A general reply looks for whole codes and names from explained tables in the client's message (`domain/records.ts`). No
model is asked what to look up: comparing words is exact, free and explainable. Tables are never used on recognition alone,
because only the employee knows which columns clients may see; columns that sound internal are marked but still theirs to
decide. Ordinary numbers and short words are not codes unless something announces them ("nr. 2041"). More than three rows
for one name is a question for the client, not an answer.

### D25 — A record belongs to one client
Until this change, a client asking about another client's order number got that order's details, with no warning. Now a row
whose client column names somebody else, or nobody, is withheld and explained to the employee; nothing of it reaches the
draft or the AI. Company names are compared without accents, capitals and legal form (Sh.p.k., LLC), and otherwise exactly.
A table without a client column is treated as general information, so the dialog asks for that column explicitly. One
exception stays: when the sender is unknown and asks about an order, the order's customer is proposed as the client, as the
brief requires; the employee sees who that is before approving.

### D26 — Several products: one line each, and values tied to their product
Facts of further products carry "@2", "@3" in their key, so a one-product quote is unchanged. A total is calculated only when
nothing is missing and all prices share a currency and VAT basis; otherwise the case says why there is none. Checking each
amount against the whole case is not enough here, because a correct price can stand beside the wrong product. The checker
therefore ties each sentence to the product it names (or the one named just above it) and blocks values that belong to
another. A sentence that mixes products and amounts cannot be judged and asks for a look, so assistants are told to write one
line per product.

### D27 — What was read can be corrected, and nothing in the message gets lost quietly
Any reader, model or not, can miss a product. Every code in the client's message that is also in the price or stock lists, or
has the shape of a code, must be in the quote or be listed as "Also named in the message". A later message with other
products or quantities is pointed out, not followed: the employee changes the products, which recalculates everything and
ends earlier approvals. Suggested tasks follow the facts; accepted and dismissed ones are never touched.

### D28 — Live company data becomes versions of a Library source
The alternative was to query the system while answering. Snapshots keep everything that already works for files: evidence that
can still be opened later, conflicts, column meanings, client rules, and work without a connection. The cost is data that can
be minutes old, so the age is shown and a stale list is fetched again before a reply is prepared.
- **Incomplete is refused, not truncated.** Half a list would make Deskfolk say "not in the price list" about real products.
- **Approvals are bound to the values a case uses, not to the whole live list**, which changes all day. Files are still bound
  to their exact content. This changed the fingerprint: approvals given before the update must be given again.
- **The assistant rewrites a draft only when it no longer holds**, because each rewrite costs money and attention.
- **A case whose reply was sent keeps its evidence** until the client answers. This now applies to replaced files too.
- **Keys, not passwords.** There is no field for an employee's sign-in, and no reading of pages meant for people. A stored key
  is sent only to the server it was entered for.

### D29 — Client inbox: read-only, clients only, and nothing happens before a click
Workers pasted every message. Gmail can now bring them in. Google has no permission for "only these senders", so
`gmail.readonly` is asked for separately and the limit to clients' addresses and one label is kept in code, in one place, with
tests, and stated plainly to IT and employees. Alternatives: forwarding rules to a special address (nothing to grant, but
loses the conversation and needs a server), or an add-on inside Gmail (needs a hosted service).
- **No drafts before a click.** It would save more time, but it costs money for every e-mail and sends client text to the AI
  without anyone choosing to. To be reconsidered when employees trust the replies.
- **An answer is filed at once, but not read by AI.** Filing by conversation is exact; the reminder must stop and an approval
  must end as soon as the client has written. What to do about the answer is the employee's decision.
- **Seeing the sent message replaces *I sent it*.** Gmail showing it in the SENT label is the "verified delivery event" the
  brief asks for. The text that was really sent is stored; if it differs from the approved one, the case says so.
- **Look first, then remind.** After sleep or a closed app, Gmail is checked before due reminders fire, because the client may
  have answered. If Gmail cannot be reached, the reminder comes anyway.
- **Polling, not push.** Push needs a public server. A check about every three minutes is enough for this work.

### D30 — Word rules must know "ë" and "ç"
JavaScript's `\b` treats only a to z as letters, so patterns such as `\bështë` or `përfshirë\b` never matched. "Porosia është
nisur" (the order has shipped) therefore passed the draft check without evidence. Patterns with Albanian words go through
`words()` in `domain/words.ts`.

### D31 — A case shows one next step, and what it needs comes first
The first person to try the app alone could not tell what was happening: the case opened on the client's raw message, the
reply was below the fold, and approving changed almost nothing on screen. Now:
- **Four steps at the top** (*Assistants write, You check, You send, Client answers*), with one action and one sentence. The
  step is derived from the case, never stored (`screens/case/CaseGuide.tsx`), so it cannot disagree with it.
- **The order of the panels follows the step.** The reply comes first when it is to be checked or sent; missing facts come
  first when information is missing. *What happened* is folded.
- **"Approved" is not "to review".** Approved replies that are not sent yet have their own wording in the office, the morning
  list and notifications.
- **A question about Deskfolk is not a case.** "Can you send e-mails for me?" and "help" are answered by fixed text, without
  AI (`domain/app-help.ts`). Wording that sounds like a client is left alone, and one click still turns it into a reply.

### D32 — Google Chat: chosen chats only, and a colleague's word counts once the employee confirms it
Much of what a reply needs is said in chat, by clients and above all by colleagues ("the other 18 arrive on 4 January"). Google's
permission covers every chat, so the employee picks them one by one, and says for each whether it is a client's or the team's.
- **No guessing who a chat belongs to.** Names in chats are free text. The employee's choice decides which cases a message can join.
  But a client's chat set to colleagues is an easy mistake (it happened in the first practice), so Deskfolk asks when a client's
  address writes there, or when the chat carries a client's name and people from outside can take part. A chat only colleagues can
  join is often named after a client, so the name alone is not enough. The answer is remembered.
- **A colleague's message is not evidence by itself.** It may be a guess, about another order, or meant for the team only. The employee
  sees it word for word, corrects it, says what it answers, and only then it becomes a fact of that one case.
- **It supports exactly what it says** (`domain/statements.ts`): same quantities, days and products. "The other 18 arrive on 4
  January" does not allow "all 50 arrive on 4 January". Words such as "tomorrow" are pointed out, because the client reads them later.
- **After the client was answered, a new fact becomes a short update,** not the whole quote again.
- **Copy, not send.** Writing in Google Chat would need another permission and has no draft step, so there would be nothing for the
  employee to check in place. The reply is copied without a subject, and *I sent it* stays the only proof of sending.
- **No desktop notification for a chat message.** Google Chat already sends one.

### D33 — Any dated arrival is a delivery promise
The draft check knew "delivery on Friday" but not "50 copë do të mbërrijnë më 4 janar", "Malli vjen të premten" or "They will reach
you on Monday". Now a sentence that says goods arrive, come, leave or ship on a day needs evidence for that day, in English and
Albanian. An "if" or "when" elsewhere in the sentence no longer excuses it.

### D34 — Setting up is read from what works, and old data asks for itself
A new employee finished onboarding and met an empty office: no clients, no data, and nothing that said what to do. Data had the
opposite problem: a price list imported once looked just as reliable three months later.
- **Setup steps are derived, never ticked off** (`services/setup.ts`). A mailbox counts when it can be read, a price list when a price
  can be looked up in it. A step that waits for IT says so and is never offered as the next one. The employee can only say "I do not
  need this" or hide the box.
- **Clients come from a spreadsheet, four columns only.** The rest of such files is often private (debts, notes), so it never reaches
  the database. Names that differ only in legal form are left for the employee to decide, never merged. An address belongs to one
  client, because it decides whose e-mail it is.
- **Age, not a calendar.** Each list has its own rhythm (stock and orders 7 days, prices 30, shipping 90, others never), and the age
  counts from the date in the file, its import or the last *It is still correct*. A connected system is old only when it has stopped
  answering. Old data is pointed out, not blocked: the employee may know that nothing changed.
- **A later copy replaces the earlier list, after one question.** People add the new export instead of looking for *Replace*. Two active
  copies would contradict each other in every quote, so the new one is held back, unused, until the employee answers. Files added to
  one case are not asked about: there, a second price is often the point.

### D35 — A subscription works when the Claude app asks Deskfolk, not the other way round
Employees with a Claude subscription do not want to pay for API use as well. Anthropic does not let other apps use a plan's sign-in, and running
Claude Code in the background with it would be the same thing in disguise. An extension of the Claude app is a supported use.
- **Work waits; it is not done.** `waiting_for_input` is shown as *Waiting for your Claude app*, never as an assistant at work, and the first screen
  has one button for it. The office must not suggest that something happens by itself.
- **The same queue, prompts and checks.** Only the way to the model differs, so a reply from the Claude app meets the same rules as one from the API.
  Problems go back at most twice, in words, so Claude can correct them.
- **Reading waits too.** With a key, a message is read before the case opens. Here the case opens unread with a provisional title, and its kind is
  decided when Claude has read it. What the employee chose themselves is never overruled.
- **One piece at a time, and nothing else.** No tool searches cases or files. That would be more convenient, and would turn one chat into a view
  of every client. New messages or data replace a piece that was already handed out; an answer to the old one is refused.
- **A local socket with a secret, not a port.** No other computer or web page can reach it.
- **Alternatives:** a remote connector needs a public server and would move client data there; copying prompts by hand works with any chat but is what
  Deskfolk is meant to end.

### D36 — A client's message may start in the Claude app, too
The first person to try the add-on pasted the message into Claude and got a good-looking reply that Deskfolk had never seen. Others will do the
same, so the add-on catches it instead of a guide forbidding it.
- **Claude passes the message on; Deskfolk does the rest.** It opens the case and hands back the first piece of work. Facts, checks and approval are the same
  as for a case started in Deskfolk. The tool's description asks for its use even when nobody mentions Deskfolk.
- **Who wrote it is decided here, not by Claude.** An address in the message identifies a client. A name is a guess, and nothing is approved before the
  employee confirms it. Somebody unknown stays unknown until the employee names them.
- **Which case it belongs to, only the employee knows.** With an open case Claude has to ask. Guessing would put one client's order into another
  conversation, and asking costs one sentence.
- **The wrong client means starting again.** Changing the name in a finished reply is not enough: agreements, prices and history of the first client
  may be in it.
- **Not twice.** The same unanswered message is found again by its words, because a chat may repeat a request and people try both ways.
- **The add-on has a version of its own.** An older one keeps working, and Settings offers the newer one. A test ties the file to the version, so it
  cannot change unnoticed.
- **Alternatives:** a warning in the guide is not read at that moment; letting Claude search clients and cases would turn one chat into a view of all of
  them (D35).

### D37 — The first try happens in one's own office, with one click
Twice a first reply through the Claude app was reported as working while nothing had reached Deskfolk. The test needed two files, a pasted message
and two apps, and a new office offered nothing to click.
- **An ordinary case, not a tour.** The same assistants, checks and approval, and the employee's own AI connection, so a reply proves that the
  connection works. The demo office cannot show that: its AI is simulated.
- **Kept apart by its data.** The two lists belong to that one case, and the case reads nothing else: no real list, no company system. They are not in
  the Library, and trying the example does not count as setting up. Its reply cannot be placed in Gmail.
- **The only thing that is deleted.** Real work is closed and keeps its history. The example is marked when it is made, and only what hangs on that mark
  goes. A client that has become part of real work, or has been renamed, stays. AI requests stay counted, because they were spent.
- **Offered when it can work, and while it helps:** once an AI is connected, until the first reply of one's own is approved.
- **Alternatives:** sample data in every new office leaves people to tell made-up from real; more steps in a guide is what had failed.

### D38 — It stays a desktop app, and starting takes fewer steps
Everything worked, and still nobody used it for real work. A new employee met nine welcome pages and eleven menu entries, and had to open a window
before a client's message could go anywhere. A web version was considered, because opening a link is easier than installing. It was declined (23
December 2026): clients' messages would lie on a server, which gives up the first principle of the product. So the desktop app has to be
easy to start itself.
- **One box on the first screen.** A pasted message goes into it without a click first. Deskfolk says whose message it is, from the text alone and
  without an AI, and the employee sees that before anything starts. The window with all choices is still there, behind *Something else…*.
- **Three clicks, because each one means something.** *Prepare the reply* starts the work, *Approve and copy* is the decision, *I sent it* is the only
  proof of sending. Approving and copying are one click: nobody approves a reply they do not want to use, and what is copied is exactly what was
  approved (D9). Changes that were typed belong to it. Copying alone never counts as sent.
- **Keys instead of watching the clipboard.** A program that watches the clipboard sees passwords, too. Deskfolk reads it only when the employee
  presses the keys, and shows the text before doing anything with it. The letter is R because Albanian and Serbian keyboards on Windows need Ctrl+Alt with
  many other letters to type characters such as @ and €.
- **Asked, not guessed.** Whether a message belongs to an open case is one question, as in the Claude app (D36). The same message pasted again
  leads to its case.
- **The menu shows what most days need.** The rest is under *More* and stays open for whoever wants it. What waits for a decision is on the first
  screen anyway, and *Cases* carries the number.
- **Three welcome pages: who you are, who writes, where you look things up.** Everything else has a good default, or is asked when it matters, in
  *Set up Deskfolk*.
- **A double click counts once.** Buttons follow each other in the same place here. The second half of a double click on *Approve and copy* was
  *I sent it*, so a case could wait for an answer to something that was never sent.
- **Alternatives:** an add-on in the browser or in Gmail would be even closer to the messages, but it needs its own approval by IT, reads the pages
  it runs in, and helps nobody whose clients write elsewhere.

### D39 — How Deskfolk gets onto a seller's Mac
The first seller uses a Mac. A file made by this project would have been refused there. A copy built there would have opened, but would never have
shown a reminder: macOS shows no notification for an app without a signature (tried on macOS 27), and Deskfolk did not notice.
- **Two ways, and neither asks anyone to get around a protection:** one signed file that Apple has checked, or a copy built on that Mac with one
  command. An unsigned file with instructions for clicking past the warning was rejected. It teaches people to do that with any file.
- **Signed even without a certificate.** A signature that counts only on the own Mac costs nothing, and with it macOS accepts notifications. The price: to
  the Keychain every build is a new app, so macOS asks for the password once after an update, if a key is stored.
- **A refused notification is noticed.** The app's icon moves instead, and *Show me one now* shows at a quiet moment whether reminders will arrive. A
  follow-up that is due and says nothing is the worst failure of a tool that promises to remember.
- **The hand-out command checks before and after.** It names what is missing from Apple before it builds anything, and calls a file ready only after
  asking what another Mac would ask.
- **The pilot's installer carries a person's name.** Apple gives a company's certificate only to the holder of its developer account. The pilot did not
  wait for that. Changing it later is possible, but to macOS it is then a new app.
- **A key for Apple's check, not a password.** It has a small role, can be withdrawn on its own, and its file is deleted once the Keychain has it.
- **The app got its final identity before the first copy went out.** It carried the name of the made-up company from the sample data. Changing it later
  would cost everybody their notification permission and a password question.
- **A packaged app cannot be used as somebody else's tool.** It refuses to run foreign code or to be driven through a debugging port. Tests drive a
  copy made for them, which is never signed for other people.
- **Alternatives:** the Mac App Store wants a sandbox and a review for an internal tool. Updates from inside the app need a signed app and a server
  that hands out files; both can come later.
