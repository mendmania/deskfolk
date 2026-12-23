import { describe, expect, it } from 'vitest';
import { assertCaseMove, assertRunMove, canMoveCase, InvalidTransitionError } from '../src/domain/case-state.ts';
import { canonicalJson, fingerprint } from '../src/domain/fingerprint.ts';
import { clientNamedIn, extractIdentifiers, findExact, lookalikes, matchClientName, sameKey } from '../src/domain/matching.ts';
import { formatMoney, multiply, parseCount, parseMoney } from '../src/domain/money.ts';
import { PolicyDeniedError, PolicyEngine } from '../src/domain/policy.ts';
import { parseReminderIntent } from '../src/domain/reminder-intent.ts';
import {
  DEFAULT_CALENDAR,
  addBusinessDays,
  followUpAfter,
  fromLocal,
  isValidTimeZone,
  localString,
  nextOccurrence,
  resolveRelativeDate,
  toLocal,
  weekdayOf,
} from '../src/domain/time.ts';

describe('money', () => {
  it('parses decimal strings exactly into minor units', () => {
    expect(parseMoney('18.40', 'EUR')).toEqual({ minor: 1840, currency: 'EUR' });
    expect(parseMoney('18,40', 'eur')).toEqual({ minor: 1840, currency: 'EUR' });
    expect(parseMoney('31', 'EUR')?.minor).toBe(3100);
    expect(parseMoney('0.07', 'EUR')?.minor).toBe(7);
  });

  it('rejects anything ambiguous instead of guessing', () => {
    for (const bad of ['', '18.4.0', '1,234.56', '18.405', 'EUR 18', '=18.40', '1e3', 'abc']) {
      expect(parseMoney(bad, 'EUR'), bad).toBeNull();
    }
  });

  it('multiplies without floating-point drift', () => {
    const unit = parseMoney('18.40', 'EUR');
    expect(unit).not.toBeNull();
    expect(formatMoney(multiply(unit!, 50))).toBe('EUR 920.00');
    // 0.1 + 0.2 style cases must stay exact.
    expect(formatMoney(multiply(parseMoney('0.10', 'EUR')!, 3))).toBe('EUR 0.30');
    expect(formatMoney(multiply(parseMoney('19.99', 'EUR')!, 37))).toBe('EUR 739.63');
    expect(() => multiply(unit!, -1)).toThrow();
    expect(() => multiply(unit!, 1.5)).toThrow();
  });

  it('parses whole-number counts only', () => {
    expect(parseCount('32')).toBe(32);
    expect(parseCount(' 260 ')).toBe(260);
    expect(parseCount('3.5')).toBeNull();
    expect(parseCount('')).toBeNull();
  });
});

describe('exact identifier matching', () => {
  const rows = [{ sku: 'ST-14' }, { sku: 'ST-140' }, { sku: ' st-14 ' }, { sku: 'ST-1' }];

  it('never matches by prefix or substring', () => {
    expect(findExact(rows, (r) => r.sku, 'ST-14').map((r) => r.sku)).toEqual(['ST-14', ' st-14 ']);
    expect(findExact(rows, (r) => r.sku, 'ST-140')).toHaveLength(1);
    expect(sameKey('PO-88', 'PO-880')).toBe(false);
    expect(sameKey('po-88', ' PO-88 ')).toBe(true);
  });

  it('reports look-alikes so they can be called out', () => {
    expect(lookalikes(['ST-14', 'ST-140', 'ST-1', 'AB-9'], 'ST-14')).toEqual(['ST-140', 'ST-1']);
  });

  it('extracts identifier-shaped tokens', () => {
    expect(extractIdentifiers('We need 50 ST-14 and maybe st-140; order PO-88.')).toEqual(['ST-14', 'ST-140', 'PO-88']);
  });

  it('finds a client’s whole name in the name of a chat, whatever the accents and legal form', () => {
    const clients = [{ name: 'Lisi Studio SH.P.K.' }, { name: 'Lisi Studio Prishtina' }, { name: 'Dëllinja' }, { name: 'A1' }];
    expect(clientNamedIn(clients, 'lisi-studio / Northline')?.name).toBe('Lisi Studio SH.P.K.');
    expect(clientNamedIn(clients, 'Lisi Studio Prishtina')?.name).toBe('Lisi Studio Prishtina');
    expect(clientNamedIn(clients, 'Porositë e Dellinja')?.name).toBe('Dëllinja');
    for (const other of ['Lisi Studios', 'Lisi', 'Room A1', '']) expect(clientNamedIn(clients, other), other).toBeNull();
  });

  it('only auto-selects an exactly named client', () => {
    const clients = [{ name: 'Lisi Studio' }, { name: 'Lisi Studio Wholesale' }];
    expect(matchClientName(clients, 'lisi  studio').exact?.name).toBe('Lisi Studio');
    const near = matchClientName(clients, 'Lisi');
    expect(near.exact).toBeNull();
    expect(near.similar).toHaveLength(2);
  });
});

describe('time zones and business days', () => {
  const belgrade = { ...DEFAULT_CALENDAR };

  it('round-trips local time in Europe/Belgrade', () => {
    const local = toLocal(new Date('2026-12-21T08:15:00.000Z'), 'Europe/Belgrade');
    expect(localString(local)).toBe('2026-12-21T09:15');
    expect(fromLocal(local, 'Europe/Belgrade').toISOString()).toBe('2026-12-21T08:15:00.000Z');
    // Summer time is UTC+2.
    expect(fromLocal({ year: 2026, month: 7, day: 1, hour: 9, minute: 0 }, 'Europe/Belgrade').toISOString()).toBe('2026-07-01T07:00:00.000Z');
  });

  it('handles daylight-saving transitions', () => {
    // 29 March 2026 02:30 does not exist in Belgrade; it moves forward by the gap to 03:30 local.
    const gap = fromLocal({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Belgrade');
    expect(gap.toISOString()).toBe('2026-03-29T01:30:00.000Z');
    // 25 October 2026 02:30 happens twice; take the first.
    const repeat = fromLocal({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, 'Europe/Belgrade');
    expect(repeat.toISOString()).toBe('2026-10-25T00:30:00.000Z');
    // A follow-up across the spring change keeps its wall-clock time.
    const followUp = followUpAfter(new Date('2026-03-27T08:15:00.000Z'), 1, belgrade);
    expect(localString(followUp.local)).toBe('2026-03-30T09:15');
    expect(followUp.instant.toISOString()).toBe('2026-03-30T07:15:00.000Z');
  });

  it('skips weekends and holidays', () => {
    const monday = { year: 2026, month: 12, day: 21 };
    expect(weekdayOf(monday)).toBe(1);
    expect(addBusinessDays(monday, 2, belgrade)).toMatchObject({ day: 23 });
    expect(addBusinessDays({ year: 2026, month: 12, day: 24 }, 2, belgrade)).toMatchObject({ day: 28 });
    const withHoliday = { ...belgrade, holidays: ['2026-12-25'] };
    expect(addBusinessDays({ year: 2026, month: 12, day: 24 }, 1, withHoliday)).toMatchObject({ day: 28 });
    const sixDay = { ...belgrade, workdays: [1, 2, 3, 4, 5, 6] };
    expect(addBusinessDays({ year: 2026, month: 12, day: 25 }, 1, sixDay)).toMatchObject({ day: 26 });
  });

  it('keeps follow-ups inside working hours', () => {
    const late = followUpAfter(new Date('2026-12-21T20:30:00.000Z'), 2, belgrade);
    expect(localString(late.local)).toBe('2026-12-23T17:00');
  });

  it('computes recurring occurrences', () => {
    const friday = nextOccurrence(new Date('2026-12-21T08:15:00.000Z'), { every: 'week', weekday: 5, localTime: '16:00' }, belgrade);
    expect(localString(friday.local)).toBe('2026-12-25T16:00');
    const sameDay = nextOccurrence(new Date('2026-12-21T07:00:00.000Z'), { every: 'weekday', localTime: '09:00' }, belgrade);
    expect(localString(sameDay.local)).toBe('2026-12-21T09:00');
    const skipsWeekend = nextOccurrence(new Date('2026-12-25T10:00:00.000Z'), { every: 'weekday', localTime: '09:00' }, belgrade);
    expect(localString(skipsWeekend.local)).toBe('2026-12-28T09:00');
  });

  it('validates IANA zones', () => {
    expect(isValidTimeZone('Europe/Belgrade')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });

  it('resolves relative dates and reports ambiguity', () => {
    const monday = { year: 2026, month: 12, day: 21 };
    expect(resolveRelativeDate('tomorrow', monday).date).toBe('2026-12-22');
    expect(resolveRelativeDate('before Friday', monday)).toMatchObject({ date: '2026-12-25', mode: 'by', ambiguous: false });
    const nextTuesday = resolveRelativeDate('next Tuesday', monday);
    expect(nextTuesday.ambiguous).toBe(true);
    expect(nextTuesday.date).toBe('2026-12-29');
    expect(nextTuesday.alternatives).toEqual(['2026-12-22']);
    // Said on a Wednesday, "next Tuesday" has only one sensible reading.
    expect(resolveRelativeDate('next Tuesday', { year: 2026, month: 12, day: 23 })).toMatchObject({ date: '2026-12-29', ambiguous: false });
    expect(resolveRelativeDate('soon', monday).date).toBeNull();
  });
});

describe('reminder phrases', () => {
  const now = new Date('2026-12-21T08:15:00.000Z');
  const parse = (text: string) => parseReminderIntent(text, now, DEFAULT_CALENDAR);

  it('reads common phrasings deterministically', () => {
    expect(parse('Remind me to contact this customer tomorrow at 10')).toMatchObject({ title: 'Contact this customer', local: { day: 22, hour: 10, minute: 0 } });
    expect(parse('Remind me to contact this seller on Thursday')).toMatchObject({ title: 'Contact this seller', local: { day: 24, hour: 9, minute: 0 } });
    expect(parse('Remind me to send the contract in three business days')).toMatchObject({ local: { day: 24 } });
    expect(parse('Remind me to prepare my weekly report every Friday')?.recurrence).toMatchObject({ every: 'week', weekday: 5 });
    expect(parse('Remind me to call back at 3pm tomorrow')).toMatchObject({ local: { day: 22, hour: 15 } });
  });

  it('explains how the day was counted, and nothing about a day the employee named', () => {
    expect(parse('Remind me to send the contract in three business days')?.rule).toBe('3 business days');
    expect(parse('Remind me to send the contract in three business days at 10')?.rule).toBe('3 business days at 10:00');
    expect(parse('Remind me to call Mira on Thursday at 10')?.rule).toBeNull();
    expect(parse('Remind me to call Mira tomorrow')?.rule).toBeNull();
  });

  it('reads Albanian phrasings', () => {
    expect(parse('Më kujto ta telefonoj furnizuesin të enjten në ora 10')).toMatchObject({ title: 'Ta telefonoj furnizuesin', local: { day: 24, hour: 10 } });
    expect(parse('Më kujto ta kontaktoj klientin nesër')).toMatchObject({ title: 'Ta kontaktoj klientin', local: { day: 22, hour: 9 } });
  });

  it('returns nothing when there is no date', () => {
    expect(parse('Remind me to call the bank')).toBeNull();
  });
});

describe('case and run state machines', () => {
  it('allows only the defined moves', () => {
    expect(canMoveCase('awaiting_review', 'approved_for_copy')).toBe(true);
    expect(canMoveCase('approved_for_copy', 'waiting_for_customer')).toBe(true);
    // A draft cannot jump from review straight to "sent".
    expect(canMoveCase('awaiting_review', 'waiting_for_customer')).toBe(false);
    expect(canMoveCase('new', 'follow_up_due')).toBe(false);
    expect(canMoveCase('completed', 'awaiting_review')).toBe(false);
    expect(() => assertCaseMove('new', 'approved_for_copy')).toThrow(InvalidTransitionError);
    expect(() => assertRunMove('succeeded', 'running')).toThrow(InvalidTransitionError);
    expect(() => assertRunMove('queued', 'running')).not.toThrow();
  });
});

describe('policy engine', () => {
  const policy = new PolicyEngine();

  it('allows scoped preparation work', () => {
    expect(policy.decide('generate-draft', { actor: 'assistant' }).effect).toBe('allow');
    expect(policy.decide('calculate-business-values', { actor: 'assistant' }).effect).toBe('allow');
  });

  it('keeps confirmations with the employee', () => {
    for (const capability of ['approve-draft', 'confirm-memory', 'resolve-conflict', 'add-data-source', 'enable-automation', 'confirm-sent-manually'] as const) {
      expect(policy.decide(capability, { actor: 'assistant' }).effect, capability).toBe('require-approval');
      expect(policy.decide(capability, { actor: 'automation' }).effect, capability).toBe('require-approval');
      expect(policy.decide(capability, { actor: 'employee' }).effect, capability).toBe('allow');
      expect(() => policy.enforce(capability, { actor: 'assistant' })).toThrow(PolicyDeniedError);
    }
  });

  it('denies everything that is switched off in this release, for everyone', () => {
    for (const capability of ['send-external-message', 'update-external-record', 'delete-files-automatically', 'financial-transaction', 'unrestricted-filesystem', 'shell-execution', 'browser-control', 'bulk-external-communication', 'autonomous-commercial-commitment'] as const) {
      expect(policy.decide(capability, { actor: 'employee' }).effect, capability).toBe('deny');
      expect(policy.decide(capability, { actor: 'assistant', crossClientAuthorized: true }).effect, capability).toBe('deny');
    }
  });

  it('refuses another client’s information unless explicitly authorised', () => {
    const cross = { actor: 'assistant' as const, caseClientId: 'client-a', resourceClientId: 'client-b' };
    expect(policy.decide('read-selected-document', cross).effect).toBe('deny');
    expect(policy.decide('read-client-information', cross).effect).toBe('deny');
    expect(policy.decide('read-selected-document', { ...cross, crossClientAuthorized: true }).effect).toBe('allow');
    expect(policy.decide('read-selected-document', { actor: 'assistant', caseClientId: 'client-a', resourceClientId: null }).effect).toBe('allow');
    // A case with no client must not read a client's private file either.
    expect(policy.decide('read-selected-document', { actor: 'assistant', caseClientId: null, resourceClientId: 'client-b' }).effect).toBe('deny');
  });

  it('honours pauses and the local-only requirement', () => {
    expect(policy.decide('generate-draft', { actor: 'assistant', assistantPaused: true }).effect).toBe('deny');
    expect(policy.decide('generate-local-briefing', { actor: 'automation', automationsPaused: true }).effect).toBe('deny');
    expect(policy.decide('send-to-ai-runtime', { actor: 'assistant', localOnlyRequired: true, remoteInference: true }).effect).toBe('deny');
    expect(policy.decide('send-to-ai-runtime', { actor: 'assistant', localOnlyRequired: true, remoteInference: false }).effect).toBe('allow');
  });
});

describe('fingerprints', () => {
  it('ignores key order and notices any change', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
    expect(fingerprint({ a: 1, b: 2 })).toBe(fingerprint({ b: 2, a: 1 }));
    expect(fingerprint({ body: 'Hi Mira,' })).not.toBe(fingerprint({ body: 'Hi Mira, ' }));
  });
});
