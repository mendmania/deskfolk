# Connecting Claude — setup for IT

Deskfolk can use Claude directly with an API key from your company's Claude account. This is the default connection. A
dedicated OpenClaw gateway (`OPENCLAW-SETUP.md`) stays available for companies that need one, for example to run a local
model.

**Not yet tried with a real key.** The connection is tested against a local stand-in that follows Anthropic's
documentation. Run the check at the end before giving it to employees.

## One-time setup
1. **Claude Console** (https://platform.claude.com): use a company account, not a personal one. If you can, make a
   separate workspace for Deskfolk so its spending and keys stay apart from other projects.
2. **Set a monthly spending limit** there. Deskfolk has its own budget (below), but that is an estimate; the Console
   limit is the one that protects the bill.
3. **Create one API key per employee**, named after them. You can then see each person's use and switch off one key
   without affecting anyone else. Use ordinary keys: Deskfolk refuses admin keys.
4. **On the employee's computer:** *Settings → AI connection → Connection settings*, choose *Claude, with a company API
   key*, paste the key and click *Store key*. The check above it should turn green.

The key is encrypted by the operating system (Keychain / DPAPI) and is never written to settings, profiles, backups,
logs or support files. Do not put it in an employee profile; the profile format rejects it.

### Can an employee use their own Claude plan?
No. Anthropic does not allow other apps to offer Claude sign-in or to send requests through Free, Pro, Max or Ultra plans
for their users ([Claude Code: legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)). Deskfolk
therefore refuses subscription sign-in tokens. Use API keys.

## Which model does which work
Deskfolk picks the cheapest model that suits the task. The rules are fixed code (`domain/model-routing.ts`), not a model
deciding.

| Work | Automatic choice |
|---|---|
| Reading a message | Haiku 5.5; Sonnet 5.6 if it is in Albanian or longer than about 6,000 characters |
| Writing or changing a reply | Sonnet 5.6 |
| Meeting notes and summaries | Haiku 5.5; Sonnet 5.6 if Albanian is involved or the text is longer than about 12,000 characters |
| *Try a stronger model* on a reply | Opus 5.6 |
| *Try the most capable model* on a reply | Fable 5.2, only if you allow it |

**A second try when the checks fail.** If an answer is unusable, or a reply states an amount, date or promise the
evidence does not support, the next model up gets one try (Haiku → Sonnet → Opus). It never goes to Fable by itself. If
the second answer also fails, the employee sees it with the problems marked.

You can fix the model for each kind of work, and switch off the stronger model, in the same settings.

## Budget and cost
- **Monthly budget per employee** (default $20). At the budget Deskfolk stops asking Claude and says so; the
  employee's cases, files and reminders keep working. A request already under way can finish, so the total can end
  slightly above the budget.
- **Requests per day** (default 300) guards against runaway use.
- **Where to see it:** *Assistants* shows this month's estimate per model. It uses Anthropic's list prices of
  10 December 2026 (`domain/model-routing.ts`); update them there when prices change. The Console shows the exact bill.
- **Rough expectation:** about $7 a month for 660 replies, assuming about 2,500 tokens in and 1,200 out per reply and no
  second tries. This is a calculation, not a measurement.

## What leaves the computer
Each request stands alone and holds only what one task needs: the client's message, the looked-up facts for a reply, the
employee's name and signature, confirmed memories about that client, or the text of a document or notes to summarise.
Whole price, stock or order lists are never sent. Claude gets no tools and no access to files.

- **Retention** follows your agreement with Anthropic. Opus 5.6 and Fable 5.2 need 30-day retention; under a
  zero-retention agreement, switch off the stronger models.
- **If Claude's safety filter declines** ordinary business text, Anthropic may answer with another Claude model in the
  same request. Usage shows which model answered.
- *Require local-only processing* blocks Claude completely, because Claude never runs on the employee's computer.

## Problems the employee may see
| Message | What to do |
|---|---|
| *Claude rejected the API key* | The key was removed or mistyped: create a new one. |
| *Your company's Claude account cannot use Opus 5.6* | Allow the model for the key's workspace, or switch off the stronger model. |
| *Claude is refusing requests…* | Too many at once, or the Console spending limit is reached. |
| *This month's AI budget of $20 is used up* | Raise it in the settings, or wait for the new month. |
| *Claude reports a billing problem* | Check payment details in the Console. |

## Check before the pilot (costs a few cents, fictional data only)
In the app: open the demo office, connect Claude as above, and run the README's sales tour. Or, for a developer:

```bash
DESKFOLK_LIVE_CLAUDE_KEY=sk-ant-… pnpm test claude-live
```

It checks the connection, answers the English quotation and the Albanian order question, prints both replies with their
estimated cost, and fails if a reply contains an unsupported claim. Have an Albanian speaker read the second one. Record
the results in `STATUS.md`.
