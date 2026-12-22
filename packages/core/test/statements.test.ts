import { describe, expect, it } from 'vitest';
import { checkDraft, type ClaimContext } from '../src/domain/claims.ts';
import { dayAndMonth, sameDay, saysRelativeDay } from '../src/domain/statements.ts';

const base: ClaimContext = {
  requestedIdentifiers: ['ST-14'],
  foreignIdentifiers: ['ST-140'],
  otherClientNames: [],
  recipientFirstName: 'Mira',
  allowedAmounts: [1840, 92000],
  allowedDates: [],
  allowedNumbers: [50, 32, 18],
  deliveryConfirmed: false,
  fullyAvailable: false,
  openConflictLabels: [],
};

const blocks = (statements: string[], sentence: string, extra: Partial<ClaimContext> = {}) =>
  checkDraft({ subject: 'Stands', body: `Hi Mira,\n\n${sentence}\n\nArta` }, { ...base, ...extra, statements }).filter((warning) => warning.severity === 'block').map((warning) => warning.key);

describe('a promise backed by what a colleague said', () => {
  const said = ['The remaining 18 ST-14 stands arrive on Monday, 4 January.'];

  it.each([
    'The remaining 18 stands will arrive on 4 January.',
    'The remaining 18 ST-14 stands will be delivered on Monday.',
    '18 stands arrive on 04.01.2027.',
    '18 copë do të mbërrijnë të hënën, më 4 janar.',
  ])('allows: %s', (sentence) => expect(blocks(said, sentence)).toEqual([]));

  it.each([
    'All 50 stands will arrive on 4 January.',
    'Your stands will arrive on 4 January.',
    'The 18 stands will arrive on Friday.',
    'The 18 stands will arrive on 5 January.',
    'The 18 stands will arrive tomorrow.',
    'The 18 stands will arrive on Monday at 10:00.',
    '50 copë do të mbërrijnë më 4 janar.',
    'Porosia juaj do të dorëzohet të premten.',
  ])('blocks: %s', (sentence) => expect(blocks(said, sentence)).not.toEqual([]));

  it.each(['The 18 stands might arrive on 4 January.', 'I think the 18 stands arrive on 4 January', 'Do the 18 stands arrive on 4 January?', 'The 18 stands do not arrive on 4 January.', 'Besoj se 18 copë mbërrijnë më 4 janar', '18 copë nuk mbërrijnë më 4 janar'])(
    'does not accept doubt, a question or a no: %s',
    (doubt) => expect(blocks([doubt], 'The 18 stands will arrive on 4 January.')).not.toEqual([]),
  );

  it('does not combine two statements, or use one about another product', () => {
    expect(blocks(['18 stands arrive soon.', 'The chairs arrive on 4 January.'], 'The 18 stands will arrive on 4 January.')).not.toEqual([]);
    expect(blocks(['The 18 ST-140 stands arrive on 4 January.'], 'The 18 stands will arrive on 4 January.')).not.toEqual([]);
  });

  it('needs the product named when several are quoted', () => {
    const several: Partial<ClaimContext> = {
      requestedIdentifiers: ['ST-14', 'ST-20'],
      products: ['ST-14', 'ST-20'].map((identifier) => ({ identifier, amounts: [], numbers: [18], dates: [], deliveryConfirmed: false, fullyAvailable: false })),
    };
    expect(blocks(['18 stands arrive on 4 January.'], 'The 18 ST-20 will arrive on 4 January.', several)).not.toEqual([]);
    expect(blocks(['18 ST-14 arrive on 4 January.'], 'The 18 ST-20 will arrive on 4 January.', several)).not.toEqual([]);
    expect(blocks(['18 ST-20 arrive on 4 January.'], 'The 18 ST-20 will arrive on 4 January.', several)).toEqual([]);
  });

  it('allows full availability only when that was said', () => {
    expect(blocks(['18 stands arrive on 4 January.'], 'All 50 stands are available.')).not.toEqual([]);
    expect(blocks(['All 50 stands are available.'], 'All 50 stands are available.')).toEqual([]);
  });

  it('allows an amount that was said, and no other', () => {
    expect(blocks(['Shipping costs EUR 45.00.'], 'Shipping would be €45.00.')).toEqual([]);
    expect(blocks(['Shipping costs EUR 45.00.'], 'Shipping would be €54.00.')).not.toEqual([]);
  });
});

describe('a delivery day nobody confirmed', () => {
  it.each([
    'Porosia mbërrin nesër.',
    'Stendat arrijnë të hënën.',
    'Malli vjen të premten.',
    'Do t’i keni të premten.',
    'Do ta merrni porosinë nesër.',
    'Po i dërgojmë sot.',
    'E nisim porosinë nesër në mëngjes.',
    'Dorëzimi bëhet të hënën.',
    'You will have them by Friday.',
    'They will reach you on Monday.',
    'You will receive your order tomorrow.',
    'Delivery on Friday is no problem.',
    'Your order is on its way and arrives tomorrow.',
    'As you asked, they arrive Friday.',
    'If you order today, they reach you on Monday.',
    'Nëse porositni sot, stendat mbërrijnë të hënën.',
  ])('is blocked: %s', (sentence) => expect(blocks([], sentence)).not.toEqual([]));

  it.each([
    'I will confirm the delivery date by Wednesday.',
    'I will let you know tomorrow when they arrive.',
    'You asked whether delivery on Friday is possible.',
    'You asked for delivery by Friday.',
    'You will have the invoice tomorrow.',
    'You will receive our quote on Monday.',
    'I cannot currently confirm Friday delivery for all 50 units.',
    'Would delivery on Monday work for you?',
    'Do ta verifikoj dorëzimin me ekipin nesër.',
    'Do t’ju njoftoj nesër kur mbërrijnë.',
    'Ende nuk kemi konfirmim për nisjen ose dorëzimin nesër në mëngjes.',
    'Përgjigjen do ta keni nesër.',
    'Ofertën po ju dërgojmë nesër.',
    'Mund të takohemi të hënën.',
  ])('is not confused with: %s', (sentence) => expect(blocks([], sentence)).toEqual([]));
});

describe('days', () => {
  it('recognises the same day however it is written', () => {
    for (const written of ['4 January', 'January 4th', '4 janar', '4.1.2027', '2027-01-04', '04/01']) expect(sameDay(written, '4 Jan'), written).toBe(true);
    expect(sameDay('2027-01-04', '2026-01-04')).toBe(false);
    expect(sameDay('5 January', '4 January')).toBe(false);
    expect(dayAndMonth('soon')).toBeNull();
  });

  it('notices days that change their meaning', () => {
    for (const text of ['they come tomorrow', 'vijnë nesër', 'sot pasdite', 'next week']) expect(saysRelativeDay(text), text).toBe(true);
    expect(saysRelativeDay('on 4 January')).toBe(false);
  });
});
