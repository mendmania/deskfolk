import type { Office } from './office.ts';

/**
 * Fictional clients for the isolated demo workspace. Everything is invented;
 * the `.example` domain cannot receive mail.
 */
export function seedDemoWorkspace(office: Office): void {
  if (office.clients.list().length > 0) return;
  office.clients.create({ name: 'Lisi Studio', preferredLanguage: 'en', contact: { name: 'Mira Demo', email: 'mira@lisi.example', role: 'Office manager' } });
  office.clients.create({ name: 'Drini Office', preferredLanguage: 'sq', contact: { name: 'Nora Demo', email: 'nora@drini.example', role: 'Procurement' } });
}
