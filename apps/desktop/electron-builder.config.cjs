/**
 * Release configuration. Signing credentials are never stored here: they come
 * from the build machine's environment (see docs/DEPLOYMENT-MACOS.md and
 * docs/DEPLOYMENT-WINDOWS.md). Without them the output is an unsigned
 * development artifact and is named as such.
 */
const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME || process.env.WIN_CSC_LINK || process.env.DESKFOLK_SIGNED === '1');
/** The end-to-end tests drive a packaged app through this door. A copy for other people never has it. */
const inspectable = process.env.DESKFOLK_INSPECTABLE === '1' && !signed;
const suffix = signed ? '' : '-UNSIGNED-DEV';

/** @type {import('electron-builder').Configuration} */
module.exports = {
  // Keychain entries and notification permissions belong to this name; changing it makes macOS ask for both again.
  appId: 'io.github.mendmania.deskfolk',
  productName: 'Deskfolk',
  copyright: 'Copyright © 2026 mendmania',
  directories: { output: 'release', buildResources: 'build' },
  files: ['out/**', 'package.json', '!**/*.map'],
  // Fictional sample data for the demo office and first-run guide. No real data ships with the app.
  extraResources: [{ from: '../../fixtures', to: 'fixtures', filter: ['**/*', '!README.md'] }],
  asar: true,
  // Builds must be reproducible from the lockfile; never rebuild or download native modules (there are none).
  npmRebuild: false,
  buildDependenciesFromSource: false,
  electronLanguages: ['en', 'en-GB', 'sq'],
  // Otherwise any program on the computer could run its own code as Deskfolk and read what the system keeps for it.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: inspectable,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },
  artifactName: `\${productName}-\${version}-\${os}-\${arch}${suffix}.\${ext}`,
  publish: null,

  mac: {
    category: 'public.app-category.productivity',
    target: ['dmg'],
    // Without a certificate the app is signed for this Mac only ("-"). That is not enough for other Macs to open a
    // copy they received, but macOS shows no reminders at all for an app without any signature.
    identity: signed ? undefined : '-',
    // Apple notarises only apps with the hardened runtime, which refuses the parts of an app signed with "-".
    hardenedRuntime: signed,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    // Notarisation sends the app to Apple, so it runs only when someone provided the credentials for it.
    notarize: signed && Boolean(process.env.APPLE_KEYCHAIN_PROFILE || process.env.APPLE_API_KEY || process.env.APPLE_ID),
  },
  dmg: { sign: false, writeUpdateInfo: false },

  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    // Signing is configured through WIN_CSC_LINK / Azure Trusted Signing on the build machine.
    signAndEditExecutable: signed,
    verifyUpdateCodeSignature: signed,
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: false,
    // Employee data lives in the user's AppData folder and is never removed by the uninstaller.
    deleteAppDataOnUninstall: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Deskfolk',
  },
};
