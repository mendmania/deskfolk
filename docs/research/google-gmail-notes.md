# Google sign-in and Gmail drafts — research notes (December 2026)

Read from Google's public documentation (Gmail API reference and scopes page, OAuth 2.0 for installed apps, OAuth
policies). Only what Deskfolk relies on is recorded.

- `users.drafts.create`: `POST https://gmail.googleapis.com/gmail/v1/users/me/drafts`, body `{"message":{"raw":…}}`
  (base64url RFC 2822). Accepted scopes: `https://mail.google.com/`, `gmail.modify`, `gmail.compose`.
- `users.drafts.update`: `PUT …/drafts/{id}`, replaces the draft's content; the draft id stays the same.
- `users.drafts.get`: accepts `gmail.compose`; 404 when the draft no longer exists.
- `users.drafts.send` deletes the draft and creates a message with the SENT label. `users.messages.get` does **not**
  accept `gmail.compose`, so with compose only, a missing draft cannot be classified as sent or deleted.
- `gmail.compose` is described as "Manage drafts and send emails". There is no draft-only scope. All three draft scopes
  are restricted.
- Installed apps: loopback redirect `http://127.0.0.1:{port}`, PKCE with S256, system browser. Authorization endpoint
  `https://accounts.google.com/o/oauth2/v2/auth`, token `https://oauth2.googleapis.com/token`, revoke
  `https://oauth2.googleapis.com/revoke`. `access_type=offline` returns a refresh token; `prompt=consent` makes Google
  issue one on reconnect. A Desktop client secret is not considered confidential.
- Refresh tokens stop working on revocation, after six months unused, after a password change when Gmail scopes are
  granted, or when admin policy blocks the app (`admin_policy_enforced`). The seven-day limit applies only to apps with
  External user type in Testing status.
- Internal user type: no Google verification required; Workspace admins may still need to allow restricted scopes.
- The `email` scope puts an `email` claim in the ID token.

Reading (for the client inbox):
- `gmail.readonly` ("View your email messages and settings") covers the whole mailbox; no scope is limited to senders or
  labels. `gmail.metadata` cannot use the `q` search and gives no message text. Restricted, like the draft scopes.
- `users.messages.list` takes `q`, `labelIds`, `maxResults` (up to 500) and `pageToken`, and returns ids only.
  `users.threads.get` with `format=metadata` and `metadataHeaders` returns headers without text.
- A draft belongs to a conversation only with its `threadId`, `In-Reply-To` and `References` headers and the same subject.
- Sending a draft deletes it; a new message with the SENT label appears in the thread.
- Users can untick single permissions on the consent page, so the granted `scope` in the token answer must be checked.
- Going over the usage limit is answered with 403 or 429.
