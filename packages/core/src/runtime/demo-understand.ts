import type { Language } from '../contracts/domain.ts';
import { extractIdentifiers } from '../domain/matching.ts';
import { words } from '../domain/words.ts';
import { detectLanguage } from './language.ts';
import type { AskKind, NotesUnderstanding, Summary, Understanding } from './types.ts';

/**
 * Rule-based stand-ins for model understanding, used by the demo runtime.
 * They are deliberately simple pattern readers so the demo is reproducible
 * offline; they are not a substitute for a model on unfamiliar messages.
 */

const HEADER = /^(from|company|subject|to|date)\s*:\s*(.*)$/i;
const DAY =
  'monday|tuesday|wednesday|thursday|friday|saturday|sunday|të hënën|të martën|të mërkurën|të enjten|të premten|të shtunën|të dielën';

export function splitHeaders(message: string): { headers: Record<string, string>; body: string } {
  const lines = message.replace(/\r\n/g, '\n').split('\n');
  const headers: Record<string, string> = {};
  let index = 0;
  while (index < lines.length) {
    const match = HEADER.exec(lines[index] ?? '');
    if (!match) break;
    headers[(match[1] ?? '').toLowerCase()] = (match[2] ?? '').trim();
    index += 1;
  }
  return { headers, body: lines.slice(index).join('\n').trim() };
}

function signOffName(body: string): string | null {
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] ?? '';
  const previous = lines[lines.length - 2] ?? '';
  const isClosing = /^(thanks|thank you|regards|kind regards|best|best regards|faleminderit|me respekt|përshëndetje|sinqerisht)[,!.]?$/i.test(previous);
  return isClosing && /^[\p{L}][\p{L} .'-]{1,40}$/u.test(last) ? last : null;
}

export function understandMessage(message: string): Understanding {
  const { headers, body } = splitHeaders(message);
  const from = /^(.*?)\s*<([^>]+)>$/.exec(headers.from ?? '');
  const senderName = (from?.[1] ?? headers.from ?? '').trim() || signOffName(body);
  const senderEmail = from?.[2]?.trim() ?? (/[^\s<>]+@[^\s<>]+/.exec(headers.from ?? '')?.[0] ?? null);
  const lower = body.toLowerCase();

  const items: Understanding['items'] = [];
  const itemPattern = /(?:(\d{1,6})\s+(?:(?:copë|cope|njësi|units?|pieces?|pcs|x)\s+(?:of\s+|të\s+)?)?)?\b([A-Z]{1,5}-\d{1,8}[A-Z0-9]*)\b(?:\s+([a-z][a-z ]{2,40}?))?(?=[.,;?!\n]|\s+(?:for|by|before|to|and|or|at|in|dhe|ose|për|deri|me|nga|në)(?![\p{L}])|$)/gmu;
  for (const match of body.matchAll(itemPattern)) {
    const identifier = match[2] ?? '';
    if (/^PO-/i.test(identifier) || items.some((item) => item.identifier === identifier)) continue;
    items.push({ identifier, quantity: match[1] ? Number(match[1]) : null, label: /^(?:costs?|please|each|kushtojnë)$/i.test(match[3]?.trim() ?? '') ? null : (match[3]?.trim().replace(/\s+(?:costs?|please|each)$/i, '') ?? null) });
  }

  const orderIds = extractIdentifiers(body).filter((id) => /^(PO|SO|ORD)-/.test(id));

  const quantities: Understanding['quantities'] = [];
  for (const match of body.matchAll(/\b(\d{1,6})\s+(boxes|box|units|unit|pieces|pallets|kuti|kutitë|copë|njësi)\b/giu)) {
    quantities.push({ value: Number(match[1]), unit: (match[2] ?? '').toLowerCase() });
  }

  const asks = new Set<AskKind>();
  if (words(/\b(cost|price|how much|quote|quotation|çmim|kushto[nj]|ofert)/i).test(lower)) asks.add('price');
  if (words(/\b(arrive|delivery by|deliver(?:ed)? by|by (?:monday|tuesday|wednesday|thursday|friday)|mbërri\p{L}*|arrijnë)\b/iu).test(lower)) asks.add('delivery-date');
  if (words(/\b(only some|if only|partial|pjesërisht|një pjesë)\b/i).test(lower)) asks.add('partial-availability');
  if (/\b(nisur|është nisur|shipped|dispatched|has it left|sent out)\b/i.test(lower)) asks.add('dispatch-status');
  if (/\b(konfirmoni|konfirmo|confirm (?:the )?deliver|confirm dispatch)/i.test(lower)) asks.add('delivery-confirmation');
  if (/\b(shipping|transport|freight|dërges|transporti)\b/i.test(lower)) asks.add('shipping-cost');
  if (/partial shipment|first shipment|dërgesa e parë/i.test(lower)) asks.add('partial-shipment-cost');

  const deadline =
    new RegExp(`\\b(?:by|before|deri)\\s+(${DAY})\\b`, 'iu').exec(body)?.[0] ??
    /\b(tomorrow morning|tomorrow|nesër në mëngjes|nesër)\b/iu.exec(body)?.[0] ??
    null;

  const statedPreferences: Understanding['statedPreferences'] = [];
  const currency = /([A-Z]{3}) is our preferred currency/.exec(body);
  if (currency) {
    statedPreferences.push({
      category: 'preferred-currency',
      value: currency[1] ?? '',
      quote: sentenceContaining(body, currency[0]),
    });
  }
  const contact = /(?:please )?(?:contact|reach) (?:us|me) by (email|phone|telephone)/i.exec(body);
  if (contact) {
    statedPreferences.push({
      category: 'preferred-contact-channel',
      value: (contact[1] ?? '').toLowerCase(),
      quote: sentenceContaining(body, contact[0]),
    });
  }

  let intent: Understanding['intent'] = 'general';
  if (orderIds.length > 0) intent = 'order-status';
  else if (items.length > 0 && (asks.has('price') || asks.has('delivery-date'))) intent = 'quote';

  const firstSentences = body
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12 && !/^(hi|hello|dear|përshëndetje|thanks|faleminderit)\b/i.test(s))
    .slice(0, 2)
    .join(' ');

  return {
    language: detectLanguage(body),
    senderName: senderName || null,
    senderEmail,
    company: headers.company || null,
    subject: headers.subject || null,
    intent,
    items,
    orderIds,
    quantities,
    asks: [...asks],
    deadlineText: deadline,
    statedPreferences,
    summary: firstSentences.slice(0, 600) || body.slice(0, 200),
  };
}

function sentenceContaining(text: string, needle: string): string {
  const sentence = text.split(/(?<=[.?!])\s+|\n+/).find((s) => s.includes(needle));
  return (sentence ?? needle).trim().slice(0, 400);
}

const DUE_PHRASE = new RegExp(
  `\\b((?:next|this|before|by|until)\\s+(?:${DAY})|tomorrow|today|next week|(?:javën|të) (?:tjetër|ardhshme))\\b`,
  'iu',
);

export function understandNotes(notes: string, language: Language = 'en'): NotesUnderstanding {
  const sentences = notes
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim().replace(/\.$/, ''))
    .filter(Boolean);
  const actionItems: NotesUnderstanding['actionItems'] = [];
  const missing: string[] = [];
  const context: string[] = [];

  for (const sentence of sentences) {
    const due = DUE_PHRASE.exec(sentence)?.[0] ?? null;
    const withoutDue = due ? sentence.replace(due, '').replace(/\s{2,}/g, ' ').trim() : sentence;

    const need = /^we (?:still )?need (.+)$/i.exec(sentence) ?? /^(?:still )?(?:missing|waiting for|awaiting) (.+)$/i.exec(sentence);
    if (need) {
      missing.push(capitalize(need[1] ?? sentence));
      continue;
    }
    const assigned = /^([\p{Lu}][\p{L}'-]+) will (.+)$/u.exec(withoutDue);
    if (assigned) {
      actionItems.push({ title: capitalize(assigned[2] ?? ''), assignee: assigned[1] ?? null, dueText: due });
      continue;
    }
    const agreed = /^we agreed to (.+)$/i.exec(withoutDue);
    if (agreed) {
      actionItems.push({ title: capitalize(agreed[1] ?? ''), assignee: null, dueText: due });
      continue;
    }
    if (/^(prepare|send|review|check|verify|confirm|schedule|update|call|email|create|draft|follow up)\b/i.test(withoutDue)) {
      actionItems.push({ title: capitalize(withoutDue), assignee: null, dueText: due });
      continue;
    }
    context.push(sentence);
  }

  // The notes' own sentences stay as written; only the connecting sentences follow the employee's language.
  const sq = language === 'sq';
  const lead = context[0] ? `${context[0]}.` : sq ? 'Shënime takimi.' : 'Meeting notes.';
  const count = actionItems.length;
  const summary = [
    lead,
    count > 0 ? (sq ? `Dolën ${count} detyra për t'u kryer.` : `${count} action item${count === 1 ? '' : 's'} came out of it.`) : null,
    missing.length > 0 ? `${sq ? 'Mbetet e hapur' : 'Still open'}: ${missing.map((m) => lowerFirst(m)).join('; ')}.` : null,
  ]
    .filter(Boolean)
    .join(' ');

  return { summary, actionItems, missing };
}

export function summarizeText(title: string, text: string, language: Language = 'en'): Summary {
  const sentences = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
  const lead = sentences.slice(0, 3).join(' ');
  const keyPoints = sentences
    .filter((s) => /\d|must|shall|required|deadline|price|deliver|agree|responsible|duhet|afat/i.test(s))
    .slice(0, 6)
    .map((s) => s.slice(0, 400));
  return {
    summary: (lead || (language === 'sq' ? `${title}: nuk u gjetën fjali të lexueshme.` : `${title}: no readable sentences were found.`)).slice(0, 2500),
    keyPoints,
  };
}

function capitalize(text: string): string {
  const trimmed = text.trim();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
