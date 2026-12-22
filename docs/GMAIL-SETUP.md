# Gmail drafts — setup for IT

Deskfolk can put an **approved** reply into the employee's own Gmail as a **draft**. The employee opens Gmail, checks it
and presses Send there. Deskfolk never sends. This guide is for the Google Workspace administrator.

Verified against Google's documentation in December 2026 (notes in `docs/research/google-gmail-notes.md`). Not yet
tried with a real Workspace account: do the test at the end before handing it to employees.

## What the employee gets
1. *Settings → Email*: switch on *Place approved replies in Gmail as drafts*, click *Connect Google account*, sign in to
   Google in the browser and allow access. Deskfolk never sees the password.
2. On an approved case: *Put in Gmail as a draft*, then *Open Gmail*, check, Send, then *I sent it* in Deskfolk.
3. If the reply is edited and approved again, *Replace the Gmail draft* updates the same Gmail draft.

## What access Deskfolk asks for, and why it is more than it needs
| Scope | Why |
|---|---|
| `openid`, `email` | To show which account is connected and bind approvals to it. |
| `https://www.googleapis.com/auth/gmail.compose` | Creating and updating drafts. |

Google has **no draft-only permission**. Creating a draft requires `gmail.compose`, `gmail.modify` or full
`mail.google.com`; Deskfolk asks for the smallest, `gmail.compose`, which Google describes as *"Manage drafts and send
emails"*. So the token **could** send mail. What stops it is Deskfolk's code, not Google:
- the Gmail client has no send operation and calls only `drafts.create`, `drafts.update` and `drafts.get`;
- the policy engine denies `send-external-message` to everyone;
- a test fails if a send endpoint appears in the mailbox code, and the end-to-end test checks that nothing was sent.

`gmail.compose` also cannot read other mail, so Deskfolk cannot tell whether a draft that disappeared was sent or
deleted. It asks the employee.

`gmail.compose` is a **restricted** scope. For an **Internal** app (only your Workspace users) Google does not require
app verification or a security assessment, but your Workspace policy may block restricted scopes until you allow the app.

## One-time setup (administrator)
1. **Google Cloud project.** In the Google Cloud console create a project for Deskfolk owned by the company account,
   not a person.
2. **Enable the Gmail API** for that project (*APIs & Services → Library → Gmail API → Enable*).
3. **Consent screen** (*Google Auth Platform*, formerly *OAuth consent screen*): user type **Internal**; app name
   "Deskfolk"; support e-mail of IT. Under data access add the three scopes above.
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
Record the results in `STATUS.md`.
