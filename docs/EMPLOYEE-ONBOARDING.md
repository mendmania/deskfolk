# Preparing a new employee's office

For the administrator or IT. One installer serves everyone; each person differs only by a profile file, their own data
sources, and their own AI gateway. For a first seller and a one-week trial, `docs/FIRST-WEEK.md` is shorter.

## 1. Choose the role
| Role id | Use for | Starts with |
|---|---|---|
| `b2b-sales` | quotes, availability, client replies | price/availability replies, client briefings, meeting notes |
| `operations` | orders, sellers, dispatch | order status replies, document summaries |
| `account-management` | existing accounts, follow-ups | client briefings, meeting notes; 3-day follow-ups |
| `general` | anyone else | meeting notes, summaries, replies |

Roles suggest workflows and defaults. They never change permissions.

## 2. Create the profile
Either in the app — *Settings → For administrators → Prepare a profile for a colleague* (live preview, validation,
export) — or on the command line:
```bash
node tools/create-profile.mjs --name "Arta Demo" --company "Northline Supply" --role b2b-sales --workspace "Arta Sales Office" --monogram NS --accent "#16685A" --avatar cedar --ui en --reply match-client --tone concise --days 2 --out private/arta.deskfolk.json
```
```bash
node tools/create-profile.mjs --check private/arta.deskfolk.json
```
Keep profiles in `private/` (ignored by git). A profile contains no credentials, endpoints, permissions, customer data
or history — and an edited file that tries to add them is rejected on import.

## 3. Branding
Company name, office name, a 1–3 letter monogram and an accent colour (`#RRGGBB`). Choose an accent with enough
contrast on white; the app picks readable text colour automatically.

## 4. Install the app
macOS: see `docs/DEPLOYMENT-MACOS.md`. Windows: see `docs/DEPLOYMENT-WINDOWS.md`. Install as the employee's own user.

## 5. Prepare the AI connection
Claude (default): create this employee's API key as described in `docs/CLAUDE-SETUP.md` and keep it for step 7; never send
it by e-mail or chat. Only if your company uses a gateway instead: follow `docs/OPENCLAW-SETUP.md` on the employee's computer and account. Keep the gateway token for step 7; never send it
by e-mail or chat.

No key wanted? The employee can use the Claude desktop app with their own seat or subscription (`docs/CLAUDE-APP-SETUP.md`). Decide first
whether personal accounts are allowed for client messages; a Team or Enterprise seat is the better choice.

## 6. First launch (with the employee)
The welcome has three pages. None of them has to be complete to go on.
1. **Who they are:** *Import my profile* and choose the file. The office appears in their name and colours; check the name, the kind of
   work and the signature.
2. **Who writes the replies:** their own Claude app or a key from IT. This can be done right here or in step 7.
3. **Where they look things up:** choose their current price list, stock list or order export (CSV or Excel). Only these are read.

Then go through these together, because the welcome does not ask about them:
- *Settings → Permissions*: who decides what.
- *Settings → Notifications and background*: click *Show me one now* and allow notifications if the computer asks. Recommend *Keep running in the
  background*, so reminders still appear. Try the keys for a copied message there too. On a Mac, macOS may ask once whether Deskfolk may paste from another app; allow it.
- **Client inbox and Google Chat**, if they will be used (`docs/GMAIL-SETUP.md`): say clearly that Google's permission covers the whole mailbox,
  while Deskfolk looks only for clients' addresses and the label "Deskfolk". It is the employee's choice to switch it on. The same goes for
  Google Chat: the permission covers every chat they are in, private ones too, while Deskfolk reads only the chats they choose. Choose the
  first chats together.

The first screen shows *Set up Deskfolk*, with what is still missing. Work through it together:
- **Clients**: *Add a list of clients* takes an Excel or CSV export with one client per row. Include e-mail addresses: the Gmail inbox
  shows only e-mails from addresses Deskfolk knows. Only company, contact, e-mail and language are kept.
- **Company data**: the step names the lists this role usually needs. Agree how often each one is updated (*Library*, click the
  file name, *Ask me for a newer copy*).
- **Gmail and Google Chat** say *Waiting for IT* until the app settings are entered (`docs/GMAIL-SETUP.md`).

## 7. Connect AI
If it was not done on the second welcome page. Claude: *Settings → AI connection → Connection settings*, paste the key, *Store key*, and check the monthly budget. The
connection check should turn green.

Own Claude app: *Settings → AI connection → Use my Claude app → Add to Claude*, click *Install* in the Claude app, and wait for *Connected*.

Gateway instead: *Settings → AI connection → Connection settings*: address `http://127.0.0.1:19789`, agent `deskfolk`, declared model and
location, paste the token, **Store token**, **Check again**. Every line verified by the app should be green.

## 8. Guided example
Start in the employee's own office: *Try an example* on the first screen. It opens a made-up request and prepares the reply with the AI
connected in step 7, so it also shows whether that connection really works. Go through it together up to *I sent it*, then *Remove the example*.

To see more, in *Settings → For administrators* switch to the demo office and run the sales sample together (README, "Try the sales
scenario"). It shows evidence links, a conflict decision, approval, copy, "I sent it", a follow-up and a recorded reply,
on fictional data. Switch back afterwards; demo and real data are separate.

If they will use Google Chat, `pnpm practice` (from a clone of the repository, not the installed app) opens a practice office and a
page with ten steps in English, using a pretend Google Chat.

## Handover checklist
- [ ] App installed from a signed installer, or built on this Mac with `pnpm install:mac`; opens without security warnings.
- [ ] Profile imported; name, language, signature, accent correct.
- [ ] Gateway: status `--deep --require-rpc` OK; security audit reviewed; diagnostic in the app green where verified.
- [ ] Model and processing location declared in the app match what IT configured.
- [ ] *Try an example* gave a reply with the employee's own AI connection, and the example is removed again.
- [ ] At least one real source added and its rows visible (*Library → See what was read*).
- [ ] *Set up Deskfolk* shows no step the employee still has to do; steps they do not need are marked as such.
- [ ] Clients added from a list, with e-mail addresses.
- [ ] The employee knows where new copies of the price, stock or order lists come from, and how often.
- [ ] Company systems connected with a read-only key, if used, and their columns checked (`docs/API-SOURCES.md`).
- [ ] *Show me one now* showed a notification; background mode decided.
- [ ] Employee answered one message alone, from pasting it to *I sent it*, and knows: approved or copied ≠ sent; "Record client reply".
- [ ] The keys for a copied message work in the program where they read their mail, or are switched off.
- [ ] Employee knows that *Assistants* (to pause one) and *Memory* are in the menu under *More*.
- [ ] Backup passphrase chosen by the employee and a first backup saved to the agreed location.
- [ ] Support contact and `Save support file` explained.

## Offboarding
1. Stop scheduled work: *More → Automations → Pause all automations*; quit the app.
2. Preserve required records: the employee or IT creates an encrypted backup to the company archive, per retention policy.
3. Revoke AI access: switch off the employee's key in the Claude Console. With their own Claude app, remove their seat, or have them remove the
   Deskfolk extension and delete the chats with client messages. With a gateway, revoke its model key and, on the computer,
   `openclaw --profile deskfolk gateway uninstall`, then remove `~/.openclaw-deskfolk` per policy.
4. Remove the token: Deskfolk *Settings → AI connection → Remove* (or delete the app data `secure/` folder).
5. Transfer specific cases only if authorised: today this means exporting the text of those cases and recreating them
   for the new owner. Never hand over a whole workspace.
6. Remove local data according to policy: the app data folder (see *Settings → Diagnostics and support*).
7. A new employee always starts from a new profile and an empty workspace.
