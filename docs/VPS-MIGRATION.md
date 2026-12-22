# Moving an office to a private server (future)

Not implemented. This is the plan the architecture is built to support.

## Why
Always-on reminders and automations while the laptop is closed, access from several devices, company-managed models,
central encrypted backups, browser access.

## Shape (one isolated deployment per employee)
```
Browser ── TLS + company SSO ──► reverse proxy ──► Deskfolk server (Fastify)
                                                     ├─ Office (packages/core, unchanged)
                                                     ├─ SQLite on a persistent volume
                                                     ├─ documents volume
                                                     └─ scheduler (Office.tick every 30 s)
                                                    loopback only ─► OpenClaw gateway (same host/pod)
```
- **Host:** a Fastify app creating one `Office` and exposing `API` commands as `POST /api/<command>` with the same Zod
  schemas; "changed" topics over Server-Sent Events. Host-only commands become server equivalents (upload instead of
  native file dialog; download instead of clipboard).
- **Identity:** company SSO (OIDC). Every request is authorised against the employee who owns this deployment; there is no
  multi-tenant database.
- **Isolation:** one container set per employee (Docker Compose): app, gateway, volumes, network. Separate credentials.
  The gateway binds to loopback in the shared network namespace; it is never published.
- **Storage:** SQLite stays appropriate for one employee. PostgreSQL only if a shared, multi-user product is built.
- **Backups:** the same age-encrypted format to company storage, scheduled.

## Migration procedure
1. Pause automations; let running work finish or cancel it.
2. Create an encrypted backup on the laptop (consistent snapshot + documents + manifest with checksums and counts).
3. Transfer it through an authorised channel.
4. Restore into a **clean** server deployment with the same verification as the desktop staged restore.
5. Verify ownership (workspace id, employee), counts and a sample of cases.
6. Enrol new credentials on the server (gateway token, provider key). Never copy secrets inside the backup.
7. All approvals are invalidated by the restore; review again.
8. Confirm reminders and their next times.
9. Enable exactly one scheduler: switch the laptop to a read-only client of the server, or uninstall it — never run both.
10. Keep the laptop workspace as a rollback copy until the employee confirms.

## Files on a laptop
A server cannot read files on the employee's laptop. Sources must be uploaded deliberately, or come from an approved
connector (SharePoint, Google Drive) in a later release, with the same scoping and snapshot/versioning rules.
