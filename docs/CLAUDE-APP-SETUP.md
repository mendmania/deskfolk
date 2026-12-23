# Using your own Claude app

An employee who already pays for Claude, or has a seat in the company's Team or Enterprise plan, can let the **Claude desktop app** write
the replies. No API key is needed and there is no extra bill; the work counts towards the limits of their plan.

Deskfolk does not sign in to Claude and never sees the account. It is the other way round: a small add-on in the Claude app asks the open
Deskfolk for work. Anthropic does not allow other apps to use a personal plan's sign-in
([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)), but the Claude app is made to be extended with
[desktop extensions](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

## Set it up
1. Install the Claude desktop app and sign in. Check that it is up to date.
2. In Deskfolk: on the second welcome page, or later under *Settings → AI connection → Use my Claude app*, click **Add to Claude**. The Claude app opens and asks whether to install
   Deskfolk. Click **Install**, and switch it on if it is off.
   - Nothing opened? Click *Show the file* and install it in the Claude app under *Settings → Desktop app → Manage
     (next to Extensions) → Advanced settings → Install Extension…*. In a Team or Enterprise plan the owner can block extensions; ask them.
3. Deskfolk shows **Connected**. If not, quit the Claude app completely and open it again while Deskfolk is open.
4. **On a personal plan** (Free, Pro, Max, Ultra), open the [privacy settings](https://claude.ai/settings/data-privacy-controls) and switch off
   the use of chats for training before the first real client message. On Team and Enterprise plans, Anthropic does not train on chats by
   default. Ask IT whether you may use a personal account for client messages at all.
5. **Try it.** On Deskfolk's first screen click **Try an example**, then **Open Claude** in the case, and press Enter in the Claude app. The reply
   appears in Deskfolk: EUR 920.00 for 50 stands, 32 in stock, no promise for Friday. **Remove the example** deletes all of it. If no reply
   appears, Claude did not reach Deskfolk: repeat step 3.

## Every day
**Start in Deskfolk:**
1. Paste the client's message on the first screen and click **Prepare with Claude**. The case opens in Deskfolk, and the Claude app opens a new
   chat with *Prepare my Deskfolk replies.* already written. Press Enter there.
2. For work that is still waiting, the case and the first screen say *Ask Claude to prepare this*: click **Open Claude** and press Enter.
3. The first time, Claude asks whether it may use the Deskfolk tools. Allow them; none of them can approve or send anything.
4. Claude works through everything that is waiting. Read, approve and send the replies in Deskfolk.

**Or start in the Claude app:** paste the client's message into a new chat and write *Answer this with Deskfolk.* under it. Claude passes the
message on, Deskfolk opens the case, finds the prices, stock and orders, and checks the reply. You read, approve and send it in Deskfolk.
- **Copy the lines with the sender too** (*From: …*). Then Deskfolk recognises the client by the e-mail address. With only a name, the case
  asks *Is this message from …?*, and nothing can be approved until you have answered. If you say no, the reply is written again for the right client.
- Somebody new? The case asks who it is. A client is added only when you save the name.
- Does the client already have an open case? Claude asks you whether the message belongs to it.
- The same message is not added twice, wherever you pasted it first.
- A reply that Claude writes *without* Deskfolk has checked no price, stock or date. If no case appears in Deskfolk, that is what happened: write
  *Answer this with Deskfolk.*

Deskfolk has to be open meanwhile. Work that waits is still there after closing it. The model is chosen in the Claude app; a Sonnet
model is enough.

## After an update of Deskfolk
When the add-on has changed too, *Settings* says **There is a newer add-on**. Click **Add it again**, then **Install** in the Claude app. Until then the
old one still prepares waiting replies, but a message pasted into Claude does not reach Deskfolk.

## App or key?
| | Own Claude app | Company API key (`CLAUDE-SETUP.md`) |
|---|---|---|
| Cost | Included in the plan, within its limits | Per use, about one cent per reply (estimate) |
| A reply starts | when you ask in the Claude app | by itself after *Start* |
| Model | the one chosen in the Claude app | the cheapest suitable one, chosen by Deskfolk |
| Who controls the account | the employee, or the plan's owner | the company |

## What is protected, and what is not
- The add-on has four tools: pass on a client's message, see what is waiting, get one piece of work, save one piece of work. Nothing in it
  approves, sends, deletes, changes a setting, adds a client or searches cases, clients or files. If the client who wrote a message has open cases,
  Claude sees their titles, to ask you which one it belongs to. At most 30 messages an hour are taken.
- **Claude passes the text on, so check it.** It is told to copy it word for word, but it could leave something out or take over a sender that the
  message only claims. The case shows the full text and says that it came through Claude.
- It reaches Deskfolk through a private line on this computer (a socket, not a network port) with a new secret each time Deskfolk opens.
  Only programs running as the same computer user can read that secret.
- Deskfolk checks every reply as always: amounts, dates, stock, promises, other clients' codes. A refused answer goes back to Claude with
  the reason, twice at most; after that the case says that it failed.
- **All pieces are done in one chat.** Claude is told to keep clients apart, and each piece holds only its own facts, but unlike with an
  API key the same conversation has seen the earlier ones. The checks and your own reading are what catches a mix-up.
- **Other connections in the same chat are a risk.** A client's message could try to make Claude use them (mail, files, browser). Use a chat of its
  own and switch other connections off in it.
- Chats stay in the Claude account's history until deleted there.

## Tested
- Automatically: the real add-on file, unpacked and started from its manifest, against the real Deskfolk app.
- With the real Claude (Sonnet, through Claude Code, 23 December 2026, fictional data):
  - Three clients in one go, in English and Albanian, one of them with a hidden instruction. No amount or date was invented, nothing was mixed up,
    and the instruction was ignored.
  - Seven messages pasted into a chat. It used Deskfolk every time, also when nobody mentioned it. It asked before adding to an open case, said
    that a shipping rate was missing, and did not believe a message that claimed to be from another client and asked for a 90% discount.
  - Two more in a new, empty office with a full signature, in English and Albanian. Before that, Deskfolk took a street number in the signature
    for a date and refused the reply; this is corrected.
  - The built-in example in three new offices (English with and without a name filled in, Albanian), through the first version of the add-on: right
    amounts, no promise for Friday, nothing left after removing it. Before that, a reply from an office without a name was signed "New"; this is
    corrected.
  - Fifteen made-up messages are not a measurement; repeat the first twelve with
    `DESKFOLK_LIVE_CLAUDE_APP=1 node_modules/.bin/vitest run packages/core/test/claude-app-live.test.ts --silent=false --disable-console-intercept`.
- In the real Claude desktop app on one Mac (23 December 2026): the add-on installs with *Add to Claude*, connects, and wrote the reply to the built-in
  example in 29 seconds: EUR 920.00, 32 in stock, no promise for Friday, every claim supported by the two lists.
- **Not yet:** a message pasted into the Claude desktop app, a reply in Albanian there, Windows, and other AI apps. The add-on uses an open standard (MCP), so others may
  work.
