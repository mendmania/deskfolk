# Backup and restore

Tested: create, wrong-passphrase refusal, verified restore and rollback copy — through the real app
(`e2e/backup.spec.ts`) and at core level including damaged files (`packages/core/test/resilience.test.ts`).

## What a backup contains
| Included | Not included |
|---|---|
| A consistent snapshot of the workspace database (cases, messages, drafts, approvals, reminders, memory, tasks, activity) | The AI gateway token (re-enrol after restoring) |
| The managed snapshots of imported documents | Any OS credential or provider key |
| A manifest: format, schema version, SHA-256 of every file, record counts | The employee profile template (branding) |

The file is encrypted with **age** using your passphrase (scrypt). Without the passphrase nobody can open it, including
IT. Keep the passphrase somewhere safe — it cannot be recovered.

## Create a backup
*Settings → Backup and restore → Create an encrypted backup*: enter a passphrase of 12+ characters, **Save backup**, choose
where to save (company-approved storage). The snapshot is taken with SQLite `VACUUM INTO`, so it is consistent even
while the app is running.

## Restore
1. *Settings → Backup and restore → Restore from a backup*: enter the backup's passphrase, **Choose backup file**.
2. Deskfolk decrypts into a staging folder and checks everything: format, schema version, every checksum, database
   integrity, record counts. Any failure removes the staging folder and leaves your current workspace untouched.
3. When it says *Backup verified*, click **Restart to finish**. On start, the current workspace is moved to a
   `rollback-<time>` folder and the restored one takes its place.
4. After restoring: all approvals must be given again, interrupted work is cancelled, and the AI token must be enrolled
   again if this is a different computer.

## Roll back a restore
Quit Deskfolk. In the data folder (*Settings → Diagnostics → Open data folder*), move the current `deskfolk.sqlite` and
`documents` aside and move the contents of the latest `rollback-…` folder back. Start Deskfolk.

## Recovering from a failed upgrade
Deskfolk migrates the database on start inside a transaction; a failed migration leaves the old schema in place. If a
newer app was installed and then rolled back, the older app refuses the newer database with a clear message: reinstall
the newer version or restore the last backup made with the older one.

## Not yet available
Scheduled automatic backups and backup rotation (roadmap). Today backups are manual.
