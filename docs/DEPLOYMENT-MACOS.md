# macOS release and installation

## Supported
- **Tested:** macOS on Apple Silicon (arm64), unsigned development build, unpacked `.app` (see STATUS.md).
- **Configured, not tested:** signed and notarised DMG/ZIP for arm64. Intel Macs: buildable (`--x64`), not tested.

## Requirements
- Employee: macOS 13.5 or later (Electron 45 minimum is lower; OpenClaw's Node 24 needs 13.5), 8 GB RAM recommended.
- Build machine: macOS with Xcode command-line tools, Node 22.12+, pnpm 9.
- For distribution: an Apple Developer ID Application certificate and notarisation credentials.

## Build
```bash
pnpm install --frozen-lockfile
```
```bash
pnpm package:mac
```
Output in `apps/desktop/release/`. Without signing credentials the file name ends in **`-UNSIGNED-DEV`**: for internal
testing only. Gatekeeper will block it on other Macs; do not ask employees to bypass Gatekeeper.

## Sign and notarise
Provide credentials through the environment of the build machine (never commit them):
```bash
export CSC_LINK=/secure/path/developer-id.p12 CSC_KEY_PASSWORD='…'
```
```bash
export APPLE_API_KEY=/secure/path/AuthKey_XXXX.p8 APPLE_API_KEY_ID=XXXX APPLE_API_ISSUER=…-…  APPLE_TEAM_ID=TEAMID
```
```bash
pnpm package:mac
```
The configuration enables the hardened runtime with only the JIT entitlement and notarises when Apple credentials are
present. Verify the result:
```bash
codesign --verify --deep --strict --verbose=2 apps/desktop/release/mac-arm64/Deskfolk.app
```
```bash
spctl --assess --type execute --verbose apps/desktop/release/mac-arm64/Deskfolk.app
```
```bash
xcrun stapler validate apps/desktop/release/Deskfolk-0.1.0-mac-arm64.dmg
```

## Install
Open the DMG and drag Deskfolk to Applications (or deploy the ZIP/DMG with your MDM). Install the OpenClaw gateway for the
same user (`docs/OPENCLAW-SETUP.md`), then follow `docs/EMPLOYEE-ONBOARDING.md`.

## First launch, login and notifications
- Data: `~/Library/Application Support/Deskfolk/` (`workspace/`, `demo-workspace/`, `secure/`).
- The gateway token is encrypted with a key in the login Keychain (Electron `safeStorage`). The first use may show a
  Keychain prompt "Deskfolk wants to use …" — choose *Always Allow*.
- macOS asks for notification permission the first time a reminder fires; allow it in *System Settings → Notifications*.
- Control+Option+R brings a copied message to Deskfolk from any program. The first time, macOS may ask whether Deskfolk may paste from
  another app; allow it. It needs no accessibility permission, and can be switched off in *Settings → Notifications and background*.
- *Start Deskfolk when I sign in* adds a login item (visible in *System Settings → General → Login Items*).

## Updates
Ship a new signed DMG/ZIP through the same channel. User data is outside the app bundle and is migrated on first start;
a database newer than the app is refused rather than damaged. Automatic in-app updates are not enabled in this release.

## Uninstall
Quit Deskfolk, delete it from Applications. Data stays in `~/Library/Application Support/Deskfolk/` until removed per
company policy. Remove the login item if it was enabled. Remove the gateway per `docs/OPENCLAW-SETUP.md`.
