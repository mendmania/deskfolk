# Windows release and installation

## Supported
- **Configured, not tested:** Windows 11 x64, per-user NSIS installer. No Windows build or run has been performed yet
  (see STATUS.md). Windows on ARM is not configured.

## Requirements
- Employee: Windows 11 x64, 8 GB RAM recommended, a standard user account (no administrator rights needed).
- Build machine: Windows 11 (recommended for signing) or macOS/Linux with Wine for unsigned test builds; Node 22.12+,
  pnpm 9.
- For distribution: an Authenticode code-signing certificate (OV/EV, typically in an HSM or a cloud signing service).

## Build
```powershell
pnpm install --frozen-lockfile
```
```powershell
pnpm package:win
```
Output in `apps/desktop/release/`. Without signing the file name ends in **`-UNSIGNED-DEV`**; SmartScreen will warn. Use
only for internal testing, never ask employees to bypass SmartScreen.

## Sign
Set signing in the build environment (never commit it), for example a PFX in a secure location:
```powershell
$env:WIN_CSC_LINK = 'C:\secure\codesign.pfx'; $env:WIN_CSC_KEY_PASSWORD = '…'; $env:DESKFOLK_SIGNED = '1'
```
For HSM or cloud signing (e.g. Azure Trusted Signing), configure electron-builder's `win.azureSignOptions` or a custom
`sign` hook on the build machine. Verify:
```powershell
Get-AuthenticodeSignature .\apps\desktop\release\Deskfolk-0.1.0-win-x64.exe
```

## Install
Run the installer as the employee. It installs per user (no elevation), creates Start-menu and desktop shortcuts, and
never removes user data on uninstall. Then provision the gateway (`docs/OPENCLAW-SETUP.md`, native PowerShell install)
and onboard (`docs/EMPLOYEE-ONBOARDING.md`).

## First launch, startup, notifications
- Data: `%APPDATA%\Deskfolk\` (`workspace\`, `demo-workspace\`, `secure\`).
- The gateway token is protected with Windows DPAPI for the current user (Electron `safeStorage`).
- Notifications use Windows toast notifications; allow them in *Settings → System → Notifications*. Focus Assist may
  hide them; Deskfolk also has its own quiet hours.
- Ctrl+Alt+R brings a copied message to Deskfolk from any program. If another program already uses these keys, *Settings → Notifications and
  background* says so. Not tried on Windows yet.
- *Start Deskfolk when I sign in* registers a per-user startup entry.

## Troubleshooting
- *"Windows protected your PC"*: the installer is unsigned or newly signed; use a signed build.
- *Gateway not reachable*: the OpenClaw Scheduled Task `OpenClaw Gateway (deskfolk)` is not running — Task Scheduler does
  not restart it after an error. Run `openclaw --profile deskfolk gateway start`.
- *PowerShell refuses `openclaw`*: call `openclaw.cmd` instead of changing the execution policy.

## Updates and uninstall
Install the new signed version over the old one; data is kept and migrated. Uninstall from *Settings → Apps*; remove
`%APPDATA%\Deskfolk\` per company policy afterwards.
