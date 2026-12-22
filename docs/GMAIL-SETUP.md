# Gmail: drafts and client inbox — setup for IT

Two features, switched on separately in *Settings → Email*. Deskfolk never sends. This guide is for the Google Workspace
administrator.
- **Drafts:** an **approved** reply is put into the employee's own Gmail as a draft. The employee checks it and presses Send
  there.
- **Client inbox** (optional, needs one more permission): clients' e-mails appear in Deskfolk, so nobody has to paste them.

Verified against Google's documentation in December 2026 (notes in `docs/research/google-gmail-notes.md`). Not yet
tried with a real Workspace account: do the test at the end before handing it to employees.

## What the employee gets
1. *Settings → Email*: switch on *Place approved replies in Gmail as drafts*, click *Connect Google account*, sign in to
   Google in the browser and allow access. Deskfolk never sees the password.
2. On an approved case: *Put in Gmail as a draft*, then *Open Gmail*, check, Send, then *I sent it* in Deskfolk.
3. If the reply is edited and approved again, *Replace the Gmail draft* updates the same Gmail draft.

With *Show my clients' e-mails in Deskfolk* switched on as well:
4. **Inbox** lists new e-mails from people who are contacts of a client in Deskfolk. For someone new, the employee gives the
   e-mail the label **Deskfolk** in Gmail (created once, by hand). *Start* opens a case and prepares the reply.
5. A client's next answer in the same conversation goes to its case by itself and cancels the follow-up reminder. An approval
   that was waiting ends, because the client has said something new.
6. The Gmail draft is a reply in the client's conversation, addressed to the person who wrote.
7. When the employee has sent the reply from Gmail, Deskfolk records the text that was really sent and sets the reminder. *I
   sent it* is only needed for replies sent another way.

## What access Deskfolk asks for, and why it is more than it needs
| Scope | Why |
|---|---|
| `openid`, `email` | To show which account is connected and bind approvals to it. |
| `https://www.googleapis.com/auth/gmail.compose` | Creating and updating drafts. |
| `https://www.googleapis.com/auth/gmail.readonly` | Only if the client inbox is switched on: finding and reading clients' e-mails. |

Google has **no draft-only permission**. Creating a draft requires `gmail.compose`, `gmail.modify` or full
`mail.google.com`; Deskfolk asks for the smallest, `gmail.compose`, which Google describes as *"Manage drafts and send
emails"*. So the token **could** send mail. What stops it is Deskfolk's code, not Google:
- the Gmail client has no send operation and calls only `drafts.create`, `drafts.update` and `drafts.get`;
- the policy engine denies `send-external-message` to everyone;
- a test fails if a send endpoint appears in the mailbox code, and the end-to-end test checks that nothing was sent.

`gmail.compose` also cannot read other mail, so without the inbox Deskfolk cannot tell whether a draft that disappeared was
sent or deleted. It asks the employee.

### Reading: the permission covers the whole mailbox
Google has **no permission for "only these senders"**. With `gmail.readonly` the token **could** read every e-mail of that
employee. The limits below are in Deskfolk's code and tests, not at Google. Tell employees this before they switch it on.
- Gmail is searched only for the addresses of clients in Deskfolk and for the label "Deskfolk", 14 days back (up to 60 after a
  long break). The sender is checked again from the message itself.
- For a conversation found that way, Deskfolk reads the headers (sender, recipients, subject, date) of all its messages, but
  the text of only those it shows or files in a case. To know what was answered, it also lists the ids of sent e-mails.
- Texts of shown e-mails are stored in the workspace on this computer, and so in its backups. Nothing is stored about any other
  e-mail. *Hide* removes the text.
- Attachments are named but never downloaded. Pictures and links in an e-mail are never loaded.
- **No AI reads an e-mail until the employee clicks *Start* or *Prepare the answer*.**
- Nothing changes in Gmail: e-mails are not marked as read, moved, labelled or deleted.
- Switching the inbox off deletes the e-mails that were waiting in it. The Google permission itself ends with *Disconnect*.

Gmail is checked about every three minutes, only while Deskfolk is running, and not while automations are paused.

Both Gmail scopes are **restricted** scopes. For an **Internal** app (only your Workspace users) Google does not require
app verification or a security assessment, but your Workspace policy may block restricted scopes until you allow the app.

## One-time setup (administrator)
1. **Google Cloud project.** In the Google Cloud console create a project for Deskfolk owned by the company account,
   not a person.
2. **Enable the Gmail API** for that project (*APIs & Services → Library → Gmail API → Enable*).
3. **Consent screen** (*Google Auth Platform*, formerly *OAuth consent screen*): user type **Internal**; app name
   "Deskfolk"; support e-mail of IT. Under data access add the scopes above. Leave out
   `gmail.readonly` if nobody will use the client inbox.
4. **OAuth client**: *Clients → Create client → Application type: Desktop app*. Note the **client ID** and **client
   secret**. For a desktop app the secret is not truly secret (it ships to every computer), which is why sign-in also uses
   PKCE; still, keep it out of tickets and chat.
5. **Allow the app in Workspace** if your policy restricts third-party access: *Admin console → Security → Access and
   data control → API controls → Manage app access*, add the client ID, and mark it *Trusted* (or limited to the
   pilot organisational unit).
6. **On each employee's computer**: *Settings → Email → Google app settings (set by IT)*: paste the client ID; paste the
   client secret and click *Store*. The secret is stored encrypted by the operating system (Keychain / DPAPI), never in
   settings, profiles, backups or support files. Connection fails closed if the OS cannot protect it.

Do not put the client ID or secret into employee profiles: profiles are not allowed to carry endpoints or credentials.

## How sign-in works
- The system browser opens Google's sign-in page; Deskfolk listens on `127.0.0.1` on a random port for the answer
  (Google's loopback flow for desktop apps), with PKCE (S256) and a random state value.
- Deskfolk keeps only the **refresh token**, encrypted by the OS, in the workspace's `secure/` folder. Access tokens live
  in memory only.
- The connected address becomes part of every approval: connecting a different account invalidates pending and
  approved replies, so the employee approves again for the new sender.

## Disconnecting and offboarding
- Employee: *Settings → Email → Disconnect*. Deskfolk revokes the token at Google and deletes it locally.
- Administrator: remove the app's access for the user in the Admin console, or reset their sign-in. Google also ends the
  grant after a password change, six months without use, or when policy blocks the app; Deskfolk then asks the employee
  to connect again.
- Workspace backups never contain the token; a restored workspace must be connected again.

## Failures the employee may see
| Message | Meaning |
|---|---|
| *Google refused access. Your Workspace administrator may need to allow Deskfolk…* | HTTP 403: step 5 above. |
| *Gmail no longer accepts this connection…* | Token revoked or expired: connect again. |
| *Gmail did not confirm the draft… Look in your Gmail drafts* | The network failed after the request left. Deskfolk does not retry by itself (it could create a duplicate); the employee says whether the draft is there. |
| *Google has not allowed this yet* | The employee did not tick the permission to view e-mail, or connected before the inbox was switched on: *Sign in again*. If Google refuses, step 5 above. |
| *The draft is no longer in Gmail: it was sent or deleted* | Deskfolk cannot tell which; the employee says. Only *I sent it* moves the case to waiting for the client. |

## Acceptance test before the pilot
Use a test user in the pilot organisational unit and a fictional recipient address you control.
1. Connect the account; check *Settings → Email* shows it.
2. Approve the demo quotation; *Put in Gmail as a draft*; confirm in Gmail: one draft, correct To, subject and text,
   Albanian characters intact.
3. Edit, approve again, *Replace the Gmail draft*: still one draft, new text.
4. Delete the draft in Gmail; *Check Gmail*; choose *It was deleted*; place it again.
5. Send from Gmail; *Check Gmail*; *I sent it*; a follow-up reminder appears.
6. *Disconnect*; check the app no longer appears under the user's Google account third-party access.

If the client inbox will be used, also:
7. Switch on *Show my clients' e-mails in Deskfolk* and sign in again. Google's page must name the permission to view e-mail.
8. Send the test user three e-mails: one from an address saved as a client's contact, one from an unknown address, and one from
   an unknown address that you then label "Deskfolk" in Gmail. The Inbox must show the first and the third, never the second.
9. *Start* on the first, approve, *Put in Gmail as a draft*: the draft is inside that conversation in Gmail.
10. Send it from Gmail. Within a few minutes the case says it was sent and a reminder is set, without *I sent it*.
11. Answer from the client's address: the answer appears in the case and the reminder is gone.
12. Check in Gmail that Deskfolk marked nothing as read. Try one long HTML e-mail and one with an attachment.
Record the results in `STATUS.md`.
