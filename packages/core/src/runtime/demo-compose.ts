import type { Language } from '../contracts/domain.ts';
import type { Tone } from '../contracts/profile.ts';
import { byProduct, productKey, splitFactKey } from '../contracts/quote.ts';
import { orderStatus } from '../domain/columns.ts';
import type { BriefFact, Composed, ReplyBrief, ReviseInstruction } from './types.ts';

/**
 * Template composer for the demo runtime. It can only restate facts it was
 * given; anything missing is said to be missing.
 */

type Facts = Record<string, BriefFact | undefined>;

/** Lines for a reply about several products: one product per line, so no value can slip to its neighbour. */
function productLines(brief: ReplyBrief, line: (facts: Facts, name: string) => string | null): string {
  return byProduct(brief.facts)
    .map((facts) => line(facts, facts.item?.display ?? ''))
    .filter((text) => text !== null)
    .join('\n');
}

function composeSeveral(brief: ReplyBrief): Composed {
  const sq = brief.language === 'sq';
  const total = brief.facts.find((fact) => fact.key === 'quote_total');
  const day = dayWord(brief.facts.find((fact) => fact.key === 'deadline')?.display);
  const count = byProduct(brief.facts).length;
  const prices = productLines(brief, (f, name) => {
    const units = known(f.requested_units) ? `${f.requested_units.display} \u00d7 ` : '';
    if (known(f.unit_price) && known(f.subtotal)) return `${units}${name}: ${f.unit_price.display} ${sq ? 'për njësi' : 'each'}, ${f.subtotal.display}`;
    if (known(f.unit_price)) return `${name}: ${f.unit_price.display} ${sq ? 'për njësi' : 'each'}`;
    return sq ? `${units}${name}: çmimin nuk e kam ende të konfirmuar` : `${units}${name}: I do not yet have a confirmed price`;
  });
  const stock = productLines(brief, (f, name) => {
    if (!known(f.available_units)) return null;
    const short = known(f.shortage) && f.shortage.display !== '0' ? f.shortage.display : null;
    if (sq) return `${name}: ${f.available_units.display} njësi në dispozicion${short ? `, mungojnë ${short}` : ''}`;
    return `${name}: ${f.available_units.display} units available${short ? `, ${short} short` : ''}`;
  });
  const dates = productLines(brief, (f, name) => (known(f.confirmed_delivery) ? `${name}: ${sq ? 'data e konfirmuar e dorëzimit është' : 'the confirmed delivery date is'} ${f.confirmed_delivery.display}` : null));
  const products = byProduct(brief.facts);
  const undated = products.filter((f) => !known(f.confirmed_delivery) && !deliveryAnswered(brief, f));
  const someAnswered = products.some((f) => deliveryAnswered(brief, f));
  const someShort = products.some((f) => known(f.shortage) && f.shortage.display !== '0' && !deliveryAnswered(brief, f));
  // "The rest" is only clear when the dates given are in this list.
  const rest = undated.map((f) => f.item?.display).filter(Boolean).join(', ');
  return assemble(brief, brief.subjectHint ?? (sq ? `Ofertë për ${count} produkte` : `Quotation for ${count} products`), [
    `${prices}${known(total) ? `\n${sq ? 'Gjithsej' : 'Total'}: ${total.display}${vat(brief)}` : ''}`,
    stock || null,
    dates || null,
    undated.length === 0
      ? null
      : someAnswered
        ? sq ? `Nuk mund ta konfirmoj ende dorëzimin për ${rest}.` : `I cannot currently confirm ${day ? `${day} ` : ''}delivery for ${rest}.`
        : sq ? `${dates ? 'Për pjesën tjetër nuk' : 'Nuk'} mund ta konfirmoj ende dorëzimin.` : `I cannot currently confirm ${day ? `${day} ` : ''}delivery${dates ? ' for the rest' : ''}.`,
    someShort ? (sq ? 'A dëshironi të kontrolloj dorëzimin e pjesshëm për sasitë që mungojnë?' : 'Would you like me to check partial delivery and the earliest availability for the missing quantities?') : null,
  ]);
}

function byKey(brief: ReplyBrief): Facts {
  return Object.fromEntries(brief.facts.map((fact) => [fact.key, fact]));
}

/** What colleagues confirmed is passed on word for word. */
function confirmed(brief: ReplyBrief): string[] {
  return brief.facts.filter((fact) => fact.key.startsWith('colleague:')).map((fact) => fact.display);
}

/** Whether something that was missing has been answered by a colleague, so the reply must not call it open. */
function answered(brief: ReplyBrief, ...keys: string[]): boolean {
  return brief.facts.some((fact) => fact.answers !== undefined && keys.includes(splitFactKey(fact.answers).key));
}

/** The same for the delivery of one product among several. */
function deliveryAnswered(brief: ReplyBrief, facts: Facts): boolean {
  const key = productKey('confirmed_delivery', splitFactKey(facts.item?.key ?? 'item').product);
  return brief.facts.some((fact) => fact.answers === key);
}

const known = (fact: BriefFact | undefined): fact is BriefFact =>
  fact !== undefined && fact.status !== 'missing' && fact.status !== 'conflict';

/** Says whether VAT is included only when the price list does. */
function vat(brief: ReplyBrief): string {
  const stated = new Set(brief.facts.filter((fact) => splitFactKey(fact.key).key === 'tax_basis').map((fact) => (fact.status === 'verified' ? fact.value : undefined)));
  const basis = stated.size === 1 ? [...stated][0] : undefined;
  if (basis !== 'excl' && basis !== 'incl') return '';
  if (brief.language === 'sq') return basis === 'excl' ? ' pa TVSH' : ' me TVSH';
  return basis === 'excl' ? ' excluding VAT' : ' including VAT';
}

function greeting(brief: ReplyBrief): string {
  const name = brief.recipientFirstName;
  if (brief.language === 'sq') {
    if (brief.tone === 'formal') return name ? `I/E nderuar ${name},` : 'Të nderuar,';
    return name ? `Përshëndetje ${name},` : 'Përshëndetje,';
  }
  if (brief.tone === 'formal') return name ? `Dear ${name},` : 'Dear Sir or Madam,';
  return name ? `Hi ${name},` : 'Hello,';
}

function closing(brief: ReplyBrief): string {
  const signature = brief.tone === 'formal' && brief.signature.trim() ? brief.signature.trim() : brief.senderFirstName;
  const phrase: Record<Language, Record<Tone, string>> = {
    en: { concise: 'Kind regards,', formal: 'Yours sincerely,', warm: 'Warm regards,' },
    sq: { concise: 'Faleminderit,', formal: 'Me respekt,', warm: 'Me të mira,' },
  };
  return [phrase[brief.language][brief.tone], signature].filter(Boolean).join('\n');
}

function assemble(brief: ReplyBrief, subject: string, paragraphs: (string | null)[]): Composed {
  const warm =
    brief.tone === 'warm'
      ? brief.language === 'sq'
        ? 'Faleminderit për mesazhin.'
        : 'Thank you for getting in touch.'
      : null;
  const text = paragraphs.filter((paragraph) => paragraph !== null);
  // A question to the client comes last, after everything they are told.
  const question = text.at(-1)?.endsWith('?') ? text.pop() : null;
  const body = [greeting(brief), warm, ...text, ...confirmed(brief), question, brief.channel === 'chat' ? null : closing(brief)].filter((p): p is string => Boolean(p)).join('\n\n');
  return { subject, body };
}

function dayWord(deadline: string | undefined): string | null {
  if (!deadline) return null;
  const match = /(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.exec(deadline);
  return match ? (match[1] ?? '').charAt(0).toUpperCase() + (match[1] ?? '').slice(1).toLowerCase() : null;
}

function composeQuote(brief: ReplyBrief): Composed {
  if (byProduct(brief.facts).length > 1) return composeSeveral(brief);
  const f = byKey(brief);
  const item = f.item?.display ?? 'the requested item';
  const label = f.item_label?.display ?? 'units';
  const units = f.requested_units?.display ?? '';
  const day = dayWord(f.deadline?.display);
  const priced = known(f.unit_price) && known(f.subtotal);
  const subject = brief.subjectHint ?? `Quotation for ${units} ${item} ${label}`.replace(/\s+/g, ' ').trim();

  if (brief.language === 'sq') {
    return assemble(brief, brief.subjectHint ?? `Ofertë për ${units} ${item}`, [
      priced
        ? `Me çmim ${f.unit_price?.display} për njësi, ${units} ${item} do të kushtonin ${f.subtotal?.display}${vat(brief)}.`
        : f.unit_price?.status === 'conflict'
          ? `Po e verifikoj çmimin aktual për ${item} dhe do t'ju dërgoj ofertën sapo ta konfirmoj.`
          : `Nuk kam ende një çmim të konfirmuar për ${item}.`,
      known(f.available_units) ? `Lista jonë e fundit e stokut tregon ${f.available_units?.display} njësi në dispozicion.` : null,
      known(f.confirmed_delivery)
        ? `Data e konfirmuar e dorëzimit është ${f.confirmed_delivery?.display}.`
        : answered(brief, 'confirmed_delivery')
          ? null
          : `Për momentin nuk mund ta konfirmoj dorëzimin për të gjitha ${units} njësitë.`,
      known(f.shortage) && f.shortage?.display !== '0' && !answered(brief, 'confirmed_delivery')
        ? `A dëshironi të kontrolloj mundësinë e dorëzimit të pjesshëm dhe disponueshmërinë më të hershme për ${f.shortage?.display} njësitë e mbetura?`
        : null,
    ]);
  }

  return assemble(brief, subject, [
    priced
      ? `At ${f.unit_price?.display} per unit, ${units} ${item} ${label} would cost ${f.subtotal?.display}${vat(brief)}.`
      : f.unit_price?.status === 'conflict'
        ? `I am confirming the current price for ${item} and will send the quotation as soon as it is verified.`
        : `I do not yet have a confirmed price for ${item}.`,
    known(f.available_units) ? `Our latest stock list shows ${f.available_units?.display} units available.` : null,
    known(f.confirmed_delivery)
      ? `The confirmed delivery date is ${f.confirmed_delivery?.display}.`
      : answered(brief, 'confirmed_delivery')
        ? null
        : `I cannot currently confirm ${day ? `${day} ` : ''}delivery for all ${units} units.`,
    known(f.shortage) && f.shortage?.display !== '0' && !answered(brief, 'confirmed_delivery')
      ? `Would you like me to check partial delivery options and the earliest possible availability for the remaining ${f.shortage?.display} units?`
      : null,
  ]);
}

const STATUS_SQ: Record<string, string> = {
  packed: 'janë paketuar',
  shipped: 'janë nisur',
  delivered: 'janë dorëzuar',
  processing: 'janë në përpunim',
  pending: 'janë në pritje',
};

function composeOrderStatus(brief: ReplyBrief): Composed {
  const f = byKey(brief);
  const order = f.order_id?.display ?? '';
  const boxes = f.boxes?.display ?? '';
  const written = (f.order_status?.display ?? '').toLowerCase();
  const status = orderStatus(written) ?? written;
  const boxed = /box|kuti/i.test(f.boxes?.label ?? 'boxes');
  const tomorrowMorning = /nesër|tomorrow/i.test(f.deadline?.display ?? '');
  const settled = known(f.confirmed_delivery) || answered(brief, 'confirmed_delivery', 'dispatch');

  if (brief.language === 'sq') {
    return assemble(brief, brief.subjectHint ?? `Porosia ${order}`, [
      known(f.order_status)
        ? `Të ${boxes} ${boxed ? 'kutitë' : 'njësitë'} e porosisë ${order} ${STATUS_SQ[status] ?? `kanë statusin "${written}"`}.`
        : `Nuk e gjeta ende statusin e porosisë ${order}.`,
      settled
        ? known(f.confirmed_delivery)
          ? `Dorëzimi është konfirmuar për ${f.confirmed_delivery.display}.`
          : null
        : `Ende nuk kemi konfirmim për nisjen ose dorëzimin${tomorrowMorning ? '\nnesër në mëngjes' : ''}.`,
      settled ? null : 'Do ta verifikoj me ekipin e dërgesave.',
    ]);
  }
  return assemble(brief, brief.subjectHint ?? `Order ${order}`, [
    known(f.order_status)
      ? `All ${boxes} ${boxed ? 'boxes' : 'units'} of order ${order} are ${status}.`
      : `I could not yet find the status of order ${order}.`,
    settled
      ? known(f.confirmed_delivery)
        ? `Delivery is confirmed for ${f.confirmed_delivery.display}.`
        : null
      : `We do not yet have confirmation of dispatch or delivery${tomorrowMorning ? ' for tomorrow morning' : ''}.`,
    settled ? null : 'I will verify this with the dispatch team.',
  ]);
}

function composeReplyFollowUp(brief: ReplyBrief): Composed {
  const f = byKey(brief);
  const item = f.item?.display ?? 'the item';
  const units = f.first_shipment_units?.display ?? '';
  if (byProduct(brief.facts).length > 1) return composeSeveralFollowUp(brief);
  const subject = brief.subjectHint ?? `Partial shipment of ${item}`;
  if (brief.language === 'sq') {
    return assemble(brief, brief.subjectHint ?? `Dërgesa e pjesshme e ${item}`, [
      known(f.first_shipment_subtotal)
        ? `Për një dërgesë të parë prej ${units} njësish, mallrat do të kushtonin ${f.first_shipment_subtotal?.display}${vat(brief)}.`
        : null,
      known(f.shipping_cost)
        ? `Kostoja e transportit është ${f.shipping_cost?.display}.`
        : answered(brief, 'shipping_cost')
          ? null
          : 'Po e konfirmoj koston e transportit dhe do t\'ju dërgoj totalin sapo ta kem.',
    ]);
  }
  return assemble(brief, subject, [
    known(f.first_shipment_subtotal)
      ? `For a first shipment of ${units} units, the goods would cost ${f.first_shipment_subtotal?.display}${vat(brief)}.`
      : null,
    known(f.shipping_cost)
      ? `Shipping would be ${f.shipping_cost?.display}.`
      : answered(brief, 'shipping_cost')
        ? null
        : 'I am confirming the shipping cost and will send you the total as soon as I have it.',
  ]);
}

function composeSeveralFollowUp(brief: ReplyBrief): Composed {
  const sq = brief.language === 'sq';
  const total = brief.facts.find((fact) => fact.key === 'first_shipment_total');
  const shipping = brief.facts.find((fact) => fact.key === 'shipping_cost');
  const lines = productLines(brief, (f, name) => (known(f.first_shipment_units) && known(f.first_shipment_subtotal) ? `${f.first_shipment_units.display} \u00d7 ${name}: ${f.first_shipment_subtotal.display}` : null));
  return assemble(brief, brief.subjectHint ?? (sq ? 'Dërgesa e pjesshme' : 'Partial shipment'), [
    lines ? `${sq ? 'Dërgesa e parë do të përmbante:' : 'A first shipment would contain:'}\n${lines}${known(total) ? `\n${sq ? 'Gjithsej' : 'Total'}: ${total.display}${vat(brief)}` : ''}` : null,
    known(shipping)
      ? sq ? `Kostoja e transportit është ${shipping.display}.` : `Shipping would be ${shipping.display}.`
      : answered(brief, 'shipping_cost')
        ? null
      : sq ? "Po e konfirmoj koston e transportit dhe do t'ju dërgoj totalin sapo ta kem." : 'I am confirming the shipping cost and will send you the total as soon as I have it.',
  ]);
}

function composeNudge(brief: ReplyBrief): Composed {
  const topic = brief.subjectHint?.replace(/^(re:\s*)+/i, '') ?? '';
  if (brief.language === 'sq') {
    return assemble(brief, topic ? `Re: ${topic}` : 'Ndjekje', [
      'Po ju shkruaj për të ndjekur mesazhin tim të mëparshëm.',
      'A keni ndonjë pyetje, apo të vazhdoj me hapat e radhës?',
    ]);
  }
  return assemble(brief, topic ? `Re: ${topic}` : 'Following up', [
    'I am following up on my earlier message.',
    'Do you have any questions, or shall I go ahead with the next steps?',
  ]);
}

function composeUpdate(brief: ReplyBrief): Composed {
  const topic = brief.subjectHint?.replace(/^(re:\s*)+/i, '') ?? '';
  const sq = brief.language === 'sq';
  return assemble(brief, topic ? `Re: ${topic}` : sq ? 'Përditësim' : 'Update', [sq ? 'Kam një përditësim për ju:' : 'I have an update for you:']);
}

function composeGeneral(brief: ReplyBrief): Composed {
  const facts = brief.facts.filter((fact) => known(fact) && !fact.key.startsWith('colleague:')).map((fact) => `${fact.label}: ${fact.display}`);
  const missing = brief.facts.filter((fact) => fact.status === 'missing').map((fact) => fact.label.toLowerCase());
  if (brief.language === 'sq') {
    return assemble(brief, brief.subjectHint ? `Re: ${brief.subjectHint}` : 'Përgjigje', [
      'E mora mesazhin tuaj.',
      facts.length > 0 ? facts.join('\n') : null,
      missing.length > 0 ? `Po verifikoj ende: ${missing.join(', ')}.` : confirmed(brief).length > 0 ? null : 'Do t\'ju kthej përgjigje së shpejti.',
    ]);
  }
  return assemble(brief, brief.subjectHint ? `Re: ${brief.subjectHint}` : 'Reply', [
    'I have received your message.',
    facts.length > 0 ? facts.join('\n') : null,
    missing.length > 0 ? `I am still checking: ${missing.join(', ')}.` : confirmed(brief).length > 0 ? null : 'I will come back to you shortly.',
  ]);
}

export function composeReply(brief: ReplyBrief): Composed {
  switch (brief.intent) {
    case 'quote':
      return composeQuote(brief);
    case 'order-status':
      return composeOrderStatus(brief);
    case 'reply-follow-up':
      return composeReplyFollowUp(brief);
    case 'follow-up-nudge':
      return composeNudge(brief);
    case 'update':
      return composeUpdate(brief);
    case 'general':
      return composeGeneral(brief);
  }
}

/** Returns null for instructions a template cannot honestly follow. */
export function reviseDraft(brief: ReplyBrief, draft: Composed, instruction: ReviseInstruction): Composed | null {
  switch (instruction.kind) {
    case 'tone':
      return composeReply({ ...brief, tone: instruction.tone });
    case 'translate':
      return composeReply({ ...brief, language: instruction.language, subjectHint: null });
    case 'shorten': {
      const paragraphs = draft.body.split(/\n{2,}/);
      if (paragraphs.length <= 4) return draft;
      // Keep the greeting, the first two substantive paragraphs and the closing.
      const kept = [paragraphs[0], paragraphs[1], paragraphs[2], paragraphs[paragraphs.length - 1]];
      return { subject: draft.subject, body: kept.filter(Boolean).join('\n\n') };
    }
    case 'clarify':
      return composeReply(brief);
    case 'custom':
      return null;
  }
}
