# Deskfolk on a Mac

## Two ways

| | One installer for other Macs | Built on the employee's Mac |
|---|---|---|
| Command | `pnpm package:mac` | `pnpm install:mac` |
| Needs once | an Apple developer account, about 10 minutes | nothing |
| Needs on each Mac | nothing | Git, Node.js 22.12+ and pnpm 9 |
| At the employee's desk | 2 minutes | about 20 minutes |
| After an update | open the new file | `git pull`, `pnpm install`, `pnpm install:mac`; macOS may ask for the Mac's password once |

Never send anyone a file whose name ends in `-UNSIGNED-DEV`. Other Macs refuse it, and nobody should be taught to get around that.

For the employee's first day and week, see `docs/FIRST-WEEK.md`.

## Supported
- **Tested:** Apple silicon, macOS 27. Built and installed from a fresh clone, updated in place, started, and driven by the end-to-end tests.
- **Not tried on a real one:** Intel Macs (`--x64`). Three end-to-end tests passed with the Intel version on an Apple silicon Mac.
- **Configured, not done yet:** signing with a Developer ID, and Apple's check (notarisation).
- Employees need macOS 13.5 or later; 8 GB of memory is recommended.

## Built on the employee's Mac
```bash
git clone https://github.com/mendmania/deskfolk.git
```
```bash
cd deskfolk && pnpm install
```
```bash
pnpm install:mac
```
The last command builds Deskfolk and puts it into *Applications*, or into *Applications* in the person's own home folder if they may not
change the shared one. It never asks for an administrator's password. If Deskfolk is open, it stops without changing anything. Cases,
documents and settings live elsewhere and are not touched. The app opens on this Mac only.

## One installer for other Macs
Apple lets Macs open an app without a warning when it is signed with a *Developer ID* and Apple has checked it for malware. Everyone who opens
the app can see the name of the account that signed it. If that should be the company, use the company's developer account.

**Once, on the Mac that builds:**
1. Create the certificate. In Xcode: *Settings*, your Apple account, your team, *Manage Certificates*, *+*, *Developer ID Application*. Or on
   [the developer website](https://developer.apple.com/account/resources/certificates). Only the *Account Holder* of the developer
   account can do this ([Apple's description](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)).
2. Create an app-specific password on [account.apple.com](https://account.apple.com), under *Sign-In and Security*.
3. Store it in this Mac's Keychain. The command asks for the password; the team ID is on the developer website under *Membership details*.
   ```bash
   xcrun notarytool store-credentials deskfolk --apple-id "<your Apple account>" --team-id "<your team ID>"
   ```

**Every time:**
```bash
pnpm package:mac
```
It builds Deskfolk, signs it, sends it to Apple for the check, and asks three questions before it says *Ready to hand out*: is the signature
complete, is Apple's approval attached, and would another Mac open it. If something is missing, it says what and builds nothing. macOS may ask once
whether `codesign` may use the certificate: enter the Mac's password and choose *Always Allow*.

This file is for Macs with an Apple chip. The Apple menu, *About This Mac*, says *Chip* there, and *Processor* on an Intel Mac. For those, run
`pnpm package:mac --x64`.

The file is in `apps/desktop/release/`. The employee opens it and drags Deskfolk to *Applications*. A company's device management can
install it, too.

The certificate has an end date. Copies signed before that date keep opening; new versions need a new certificate.

**On a build server,** set these instead of the steps above, and never commit them: `CSC_LINK` and `CSC_KEY_PASSWORD` (the certificate as a `.p12` file),
`APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

## First launch, login and notifications
- Data: `~/Library/Application Support/Deskfolk/` (`workspace/`, `demo-workspace/`, `secure/`).
- **Notifications:** macOS asks for permission when Deskfolk shows its first one. *Settings → Notifications and background → Show me one now* brings that
  question at a quiet moment. If the answer was no, change it in *System Settings → Notifications*. Until then the Deskfolk icon in the Dock moves when
  something needs the employee. macOS shows no notifications for a copy that runs from the source code (`pnpm dev`).
- **Stored keys:** API keys and tokens are encrypted with a key in the login Keychain (Electron `safeStorage`). After an update of a copy that was built on
  the spot, macOS asks once for the Mac's password because of *Deskfolk Safe Storage*: choose *Always Allow*. With a Developer ID it does not ask
  again. Without a stored key or token, it never asks.
- Control+Option+R brings a copied message to Deskfolk from any program. The first time, macOS may ask whether Deskfolk may paste from
  another app; allow it. It needs no accessibility permission, and can be switched off in *Settings → Notifications and background*.
- *Start Deskfolk when I sign in* adds a login item (visible in *System Settings → General → Login Items*).
- Install the OpenClaw gateway for the same user only if the company uses one (`docs/OPENCLAW-SETUP.md`), then follow
  `docs/EMPLOYEE-ONBOARDING.md`.

## Updates
Hand out a new file, or run `pnpm install:mac` again. User data is outside the app and is migrated on first start; a database newer than the
app is refused rather than damaged. Deskfolk does not update itself in this release.

## Test the app as people get it
The end-to-end tests can drive a packaged app. That copy has a door for the tests, so do not give it to anyone:
```bash
pnpm build && DESKFOLK_INSPECTABLE=1 pnpm --filter @deskfolk/desktop package:dir
```
```bash
DESKFOLK_HEADLESS=1 DESKFOLK_APP="$PWD/apps/desktop/release/mac-arm64/Deskfolk.app/Contents/MacOS/Deskfolk" pnpm exec playwright test
```
Tests that need a pretend Claude or Google are left out, because a packaged app talks only to the real ones.

## Uninstall
Quit Deskfolk, delete it from Applications. Data stays in `~/Library/Application Support/Deskfolk/` until removed per
company policy. Remove the login item if it was enabled. Remove the gateway per `docs/OPENCLAW-SETUP.md`.
