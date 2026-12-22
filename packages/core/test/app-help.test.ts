import { describe, expect, it } from 'vitest';
import { appHelp } from '../src/domain/app-help.ts';
import { createTestOffice, run, settle } from './helpers.ts';

const plain = (text: string) => text;
const about = (text: string) => appHelp(text, plain, false)?.title ?? null;

describe('questions about Deskfolk itself', () => {
  it('explains who sends the e-mail when asked to send one', () => {
    for (const text of ['can u send email for me', 'Can you send this e-mail?', 'send an email to Nora', 'A mund ta dërgosh e-mailin?', 'How do I send the email']) {
      expect(about(text), text).toBe('Deskfolk writes the e-mail. You send it.');
    }
  });

  it('explains what the box is for', () => {
    for (const text of ['help', 'What can you do?', 'how does this work', 'How do I start?', 'Ndihmë', 'Si funksionon?', 'Çfarë mund të bësh?', 'How do I use this app?', 'what should I do now', 'Çfarë është kjo?']) {
      expect(about(text), text).toBe('What you can put in this box');
    }
  });

  it('leaves a client’s own words alone', () => {
    for (const text of [
      'Can you send me an e-mail with the prices?',
      'Could you send the price list by email?',
      'Please send us the invoice by e-mail',
      'A mund të na dërgoni ofertën me e-mail?',
      'Hi Arta,\ncan you send the e-mail again?',
      'What is the price of ST-14?',
      'Help desk chairs, 20 units, what is the price?',
      'How does this work with VAT for 50 ST-14 stands?',
    ]) {
      expect(about(text), text).toBeNull();
    }
  });

  it('points to Gmail when it is connected', () => {
    expect(appHelp('can you send emails', plain, true)?.lines[2]?.title).toContain('Gmail');
    expect(appHelp('can you send emails', plain, false)?.lines[2]?.title).toContain('your own e-mail');
  });

  it('answers without opening a case or asking a model, and still lets it be a client’s message', async () => {
    const { office } = await createTestOffice();
    const answer = await run(office, 'capture.analyze', { text: 'can u send email for me' });
    expect(answer).toMatchObject({ kind: 'question', answer: { about: 'app' } });
    expect(await run(office, 'cases.list', {})).toHaveLength(0);
    expect((await run(office, 'capture.analyze', { text: 'can u send email for me', asMessage: true })).kind).toBe('message');
    await settle(office);
  });
});
