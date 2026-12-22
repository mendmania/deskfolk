# Google Chat — research notes (December 2026)

Read from Google's public documentation (Chat API reference, scopes, limits and "Configure a Chat app"). Only what Deskfolk relies on
is recorded. Not yet tried with a real account.

- Base address `https://chat.googleapis.com/v1`. Reading with the user's own sign-in needs the Chat API enabled and an OAuth client.
  Google states for read-only calls with user authentication: no Chat app has to be configured. Its other guides list that
  configuration as a prerequisite without this distinction, so `GMAIL-SETUP.md` names it as the thing to try on a 404.
- Requires a Business or Enterprise edition of Google Workspace.
- Scopes: `chat.messages.readonly` (restricted), `chat.spaces.readonly` and `chat.memberships.readonly` (sensitive). None can be
  limited to chosen chats.
- `spaces.list` returns the spaces the user is a member of, with `spaceType` SPACE, GROUP_CHAT or DIRECT_MESSAGE. Direct messages
  have no `displayName`, so the other member's name is looked up with `spaces.members.list`.
- `spaces.messages.list` filters by `createTime`, orders ascending or descending, and is paged. Times have more digits than a
  millisecond, so they are compared as text of equal length (`precise()`), never as JavaScript dates.
- A user's resource name `users/{id}` has the same id as the `sub` claim of their ID token; that is how own messages are recognised.
- Quota: 3000 reads per minute for a project, shared by every employee. Twenty chosen chats every three minutes are about 7 a minute
  for each employee.
