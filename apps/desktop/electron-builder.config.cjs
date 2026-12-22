/**
 * Release configuration. Signing credentials are never stored here: they come
 * from the build machine's environment (see docs/DEPLOYMENT-MACOS.md and
 * docs/DEPLOYMENT-WINDOWS.md). Without them the output is an unsigned
 * development artifact and is named as such.
 */
const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME || process.env.WIN_CSC_LINK || process.env.DESKFOLK_SIGNED === '1');
const suffix = signed ? '' : '-UNSIGNED-DEV';

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.northline.deskfolk',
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
  artifactName: `\${productName}-\${version}-\${os}-\${arch}${suffix}.\${ext}`,
  publish: null,

  mac: {
    category: 'public.app-category.productivity',
    target: [{ target: 'dmg', arch: ['arm64'] }, { target: 'zip', arch: ['arm64'] }],
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    // Notarisation runs only when Apple credentials are present in the environment.
    notarize: Boolean(process.env.APPLE_TEAM_ID && (process.env.APPLE_API_KEY || process.env.APPLE_ID)),
    identity: signed ? undefined : null,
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
