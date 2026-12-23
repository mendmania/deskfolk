export const isMac = window.deskfolk.platform === 'darwin';

/** The keys that bring a copied message to Deskfolk from any program. */
export const COPIED_KEYS = isMac ? 'Control + Option + R' : 'Ctrl + Alt + R';
