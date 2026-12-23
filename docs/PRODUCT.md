# Product

## Vision
Every employee gets a small office of assistants on their own computer. The assistants gather the facts, prepare the
work and keep track of what was promised; the employee decides. It should feel like having capable colleagues, not like
operating an AI.

## Who it is for
B2B sales representatives first, then seller operations, account management and any employee who answers requests from
customers or colleagues. Many already use AI through separate chat windows.

## The problem
Today a typical request takes: find the e-mail, search old threads, open the price list, open the stock list, copy
pieces into a chat window, ask for a reply, check every number by hand, paste into e-mail, send, and try to remember to
follow up. Context is re-explained every time, numbers are re-checked every time, and follow-ups are forgotten.

The expensive part is not typing the reply. It is **assembling trustworthy context** and **not dropping commitments**.

## What Deskfolk does about it
1. Paste the request on the first screen, or copy it in any program and press a shortcut. The client and the ask are recognised.
2. The facts are looked up in sources the employee chose — exact rows, calculated totals, explicit gaps.
3. A reply is drafted from those facts only, then checked line by line against them.
4. The employee reviews with every figure one click from its source, edits, and approves and copies that exact text with one click.
5. After "I sent it", the follow-up is scheduled. A recorded reply cancels it.
6. Lasting preferences ("EUR is our preferred currency") are proposed, confirmed, and remembered for that client only.
7. Every morning, a briefing built from real records says what needs attention.

## Principles
- **Local first.** Work, documents and memory stay on the employee's computer. AI processing location is always shown.
- **Human ownership.** The employee approves, edits, rejects, pauses. Nothing is sent for them.
- **Evidence over eloquence.** No figure without a source; missing information is stated, never filled in.
- **Reuse by configuration.** One application; employees differ by profile, role template and sources.
- **Productivity first.** The pixel office must earn its place: it shows real status and opens work instantly. The
  queue view does everything without it.
- **Progressive autonomy.** Start with preparation only. Automations are opt-in, explicit and local.

## Key workflows (implemented)
| Workflow | Roles | Notes |
|---|---|---|
| Price and availability reply | sales, account management | price/stock lookup, subtotal, shortage, conflict decision |
| Order status reply | operations | order lookup, dispatch/delivery gaps, Albanian |
| Client reply handling | all | cancels follow-up, finds new gaps, proposes memories |
| Meeting notes to tasks | all | proposed tasks with owners and resolved/ambiguous dates |
| Document summary | all | text, Markdown and text PDF |
| Client briefing | all | deterministic, from that client's records only |
| Reminders and follow-ups | all | business days, time zones, DST, recurrence |
| Questions about own work | all | "who is waiting more than five days?", answered without AI |

## Non-goals for the pilot
- Sending e-mail, connecting CRMs, changing external records. (Clients' e-mails and chosen Google Chat conversations can be
  read, and approved replies placed in Gmail as drafts, if IT allows it.)
- Shared team workspaces or one database for several employees.
- A visual workflow builder; role templates are declarative data.
- Gamification: no points, streaks, leaderboards or productivity scores.
- Tracking employees. The app reports nothing to anyone.

## Pilot success measures
Measured with three B2B sellers over at least 30 comparable cases, against their current AI-in-a-chat-window process.
These are **targets**, not results.

| Measure | Target |
|---|---|
| Median active handling time per case | −30% |
| Drafts approved with only minor edits | ≥ 80% |
| Unsupported material claims in approved drafts | 0 |
| Unauthorised external communications | 0 |
| Cross-client disclosures | 0 |
| Duplicate follow-up reminders | 0 |
| Work recovered after restart | 100% |
| New employee completes the sample case without engineering help | yes |

Also observe, with consent: time spent searching versus reviewing, number of corrections, office versus queue view
preference, failed AI operations, model usage. Measurement is limited to the product workflow and agreed with the
participants; nothing is collected automatically today.
