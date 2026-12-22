/**
 * Turns what Gmail returns for one e-mail into plain text Deskfolk can show
 * and store. Everything here handles text written by strangers: nothing is
 * rendered, no link or image is loaded, and sizes are bounded.
 */

export interface MailAddress {
  name: string | null;
  email: string;
}

export interface MailHeaders {
  id: string;
  threadId: string;
  labelIds: string[];
  /** When Google accepted the message (its own clock, not the sender's). */
  receivedAt: string;
  /** Null when the sender is missing or cannot be told for certain. */
  from: MailAddress | null;
  /** Everyone in To and Cc. */
  recipients: string[];
  subject: string;
  messageId: string | null;
  references: string | null;
}

export interface MailContent extends MailHeaders {
  body: string;
  /** Part of the text did not fit or could not be read. */
  truncated: boolean;
  /** Earlier messages quoted below the answer were left out. */
  quotedLeftOut: boolean;
  attachments: string[];
}

export const MAX_MAIL_BODY = 16_000;
const MAX_SOURCE = 1_000_000;
const MAX_PARTS = 200;

const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** Only what can stand in a Gmail search without changing its meaning. */
export function isSearchableAddress(address: string): boolean {
  return /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+$/.test(address) && ADDRESS.test(address);
}

/** Removes quoted names and comments, where a forged address could hide. */
function bare(value: string): string {
  let out = '';
  let quoted = false;
  let comment = 0;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i] as string;
    if (char === '\\' && (quoted || comment > 0)) i += 1;
    else if (quoted) quoted = char !== '"';
    else if (char === '(') comment += 1;
    else if (comment > 0) comment -= char === ')' ? 1 : 0;
    else if (char === '"') quoted = true;
    else out += char;
  }
  return out;
}

/**
 * The one address a message is from, or null when there is any doubt. The
 * display name is free text chosen by the sender and never identifies anyone.
 */
export function parseSender(value: string): MailAddress | null {
  const text = bare(value).trim();
  const angles = [...text.matchAll(/<([^<>]*)>/g)];
  if (angles.length > 1) return null;
  const angle = angles[0];
  if (angle && angle.index + angle[0].length !== text.length) return null;
  const email = (angle ? (angle[1] ?? '') : text).trim();
  if (!ADDRESS.test(email)) return null;
  const rawName = angle ? decodeWords(value.slice(0, value.lastIndexOf('<'))) : '';
  const name = cleanLine(rawName.replace(/^\s*"|"\s*$/g, '').replace(/\\(["\\])/g, '$1'));
  return { name: name && name.toLowerCase() !== email.toLowerCase() ? name.slice(0, 120) : null, email };
}

export function parseRecipients(value: string): string[] {
  return bare(value)
    .split(/[,;]/)
    .map((entry) => (/<([^<>]*)>\s*$/.exec(entry)?.[1] ?? entry).trim())
    .filter((entry) => ADDRESS.test(entry));
}

/** RFC 2047 encoded words, in case a header arrives undecoded. */
export function decodeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, '$1$2')
    .replace(/=\?([\w.-]{1,40})\?([bqBQ])\?([^?\s]*)\?=/g, (whole, charset: string, kind: string, data: string) => {
      const bytes =
        kind.toLowerCase() === 'b'
          ? Buffer.from(data, 'base64')
          : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
      return decodeBytes(bytes, charset) ?? whole;
    });
}

/** `cut` means the end is missing, so a last character may be incomplete. */
function decodeBytes(bytes: Uint8Array, charset: string | null, cut = false): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: cut });
  } catch {
    // Not UTF-8: fall back to what the message declares.
  }
  try {
    return new TextDecoder(charset ?? 'windows-1252').decode(bytes);
  } catch {
    return null;
  }
}

function cleanLine(value: string): string {
  return cleanText(value).replace(/\s+/g, ' ').trim();
}

/** Drops control, zero-width and direction-changing characters, which can hide or reorder text. */
function cleanText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', times: '×', deg: '°',
  euml: 'ë', Euml: 'Ë', ccedil: 'ç', Ccedil: 'Ç', auml: 'ä', Auml: 'Ä', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', agrave: 'à',
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = decimal ? Number(decimal) : parseInt(hex ?? '', 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

const DROPPED = new Set(['script', 'style', 'head', 'title', 'template', 'svg', 'object']);
const BLOCKS = new Set(['p', 'div', 'tr', 'li', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer', 'hr', 'pre', 'blockquote']);

/** Collects output while remembering only its last two characters, so long messages stay cheap. */
class TextWriter {
  private readonly pieces: string[] = [];
  private tail = '';

  add(piece: string): void {
    if (piece === '') return;
    this.pieces.push(piece);
    this.tail = (this.tail + piece).slice(-2);
  }
  get empty(): boolean {
    return this.tail === '';
  }
  get atSpace(): boolean {
    return this.empty || /\s$/.test(this.tail);
  }
  get atLineStart(): boolean {
    return this.empty || this.tail.endsWith('\n');
  }
  get afterBlankLine(): boolean {
    return this.empty || this.tail === '\n\n';
  }
  toString(): string {
    return this.pieces.join('');
  }
}

/** One pass over the markup, keeping only words and line breaks. Quoted blocks become `>` lines, as in plain-text mail. */
export function htmlToText(html: string): string {
  const out = new TextWriter();
  let depth = 0;
  let position = 0;
  const write = (raw: string) => {
    const words = decodeEntities(raw).replace(/\s+/g, ' ');
    if (words === '' || (words === ' ' && out.atSpace)) return;
    if (depth > 0 && out.atLineStart) out.add('> ');
    out.add(out.atSpace ? words.trimStart() : words);
  };
  while (position < html.length) {
    const open = html.indexOf('<', position);
    if (open === -1) {
      write(html.slice(position));
      break;
    }
    if (open > position) write(html.slice(position, open));
    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open);
      position = close === -1 ? html.length : close + 3;
      continue;
    }
    const tag = /^<(\/?)([A-Za-z][A-Za-z0-9]*)/.exec(html.slice(open, open + 40));
    if (!tag) {
      if (html[open + 1] === '!' || html[open + 1] === '?') {
        const close = html.indexOf('>', open);
        position = close === -1 ? html.length : close + 1;
      } else {
        // A lone "<" that belongs to the text.
        write('<');
        position = open + 1;
      }
      continue;
    }
    const name = (tag[2] ?? '').toLowerCase();
    const closing = tag[1] === '/';
    position = tagEnd(html, open);
    if (DROPPED.has(name) && !closing && html[position - 2] !== '/') {
      const closer = new RegExp(`</${name}\\s*>`, 'gi');
      closer.lastIndex = position;
      position = closer.test(html) ? closer.lastIndex : html.length;
      continue;
    }
    if (name === 'br') out.add('\n');
    else if (name === 'td' || name === 'th') {
      if (!closing && !out.atSpace) out.add('  ');
    } else if (BLOCKS.has(name)) {
      if (!out.atLineStart) out.add('\n');
      if (name === 'blockquote') depth = Math.max(0, depth + (closing ? -1 : 1));
      if (name === 'p' && closing && !out.afterBlankLine) out.add('\n');
      if (name === 'li' && !closing) write('- ');
    }
  }
  return out.toString();
}

function tagEnd(html: string, open: number): number {
  let quote = '';
  for (let i = open + 1; i < html.length; i += 1) {
    const char = html[i] as string;
    if (quote) quote = char === quote ? '' : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return i + 1;
  }
  return html.length;
}

const HEADER_LINE = /^\W{0,3}(from|sent|to|cc|subject|date|nga|dërguar|derguar|për|per|data|tema|subjekti|von|gesendet|an|betreff|datum)\W{0,3}:/i;
const FIRST_HEADER = /^\W{0,3}(from|nga|von)\W{0,3}:/i;
const ORIGINAL = /^-{2,}\s*(original message|mesazhi origjinal|ursprüngliche nachricht)\s*-{2,}$/i;
const FORWARDED = /(forwarded message|begin forwarded message|mesazh i përcjellë|weitergeleitete nachricht)/i;

/**
 * Separates what was just written from the older messages quoted below it, so
 * an assistant does not read last week's quantities as today's request. When
 * the split is unclear, everything is kept.
 */
export function splitQuoted(text: string): { text: string; quotedLeftOut: boolean } {
  const lines = text.split('\n');
  const keepBefore = (index: number) => {
    const kept = lines.slice(0, index).join('\n').trim();
    return kept === '' ? { text: text.trim(), quotedLeftOut: false } : { text: kept, quotedLeftOut: true };
  };

  let lastWritten = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').trim();
    if (line === '') continue;
    if (FORWARDED.test(line)) break;
    if (ORIGINAL.test(line)) return keepBefore(i);
    if (lastWritten >= 0 && FIRST_HEADER.test(line) && lines.slice(i, i + 8).filter((next) => HEADER_LINE.test(next.trim())).length >= 3) {
      const ruled = /^_{5,}$/.test((lines[lastWritten] ?? '').trim());
      return keepBefore(ruled ? lastWritten : i);
    }
    lastWritten = i;
  }

  // Trailing ">" lines, plus the "On … wrote:" line above them in any language.
  let start = lines.length;
  while (start > 0 && ((lines[start - 1] ?? '').trim() === '' || /^\s*>/.test(lines[start - 1] ?? ''))) start -= 1;
  if (!lines.slice(start).some((line) => /^\s*>/.test(line))) return { text: text.trim(), quotedLeftOut: false };
  for (let size = 1; size <= 3 && start - size >= 0; size += 1) {
    const intro = lines.slice(start - size, start).join(' ').trim();
    if (intro.endsWith(':') && (intro.includes('@') || /\b(19|20)\d{2}\b/.test(intro)) && !/\n\s*\n/.test(lines.slice(start - size, start).join('\n'))) {
      if (size < 3 && /@|\b(19|20)\d{2}\b/.test(lines[start - size - 1] ?? '') && !/[.!?]\s*$/.test(lines[start - size - 1] ?? '')) continue;
      return keepBefore(start - size);
    }
  }
  return keepBefore(start);
}

// ---------------------------------------------------------------------------
// Gmail's JSON
// ---------------------------------------------------------------------------

interface RawPart {
  mimeType?: unknown;
  filename?: unknown;
  headers?: unknown;
  body?: { data?: unknown; attachmentId?: unknown; size?: unknown };
  parts?: unknown;
}

function headersOf(part: RawPart): Map<string, string> {
  const found = new Map<string, string>();
  if (!Array.isArray(part.headers)) return found;
  for (const header of part.headers as { name?: unknown; value?: unknown }[]) {
    if (typeof header?.name !== 'string' || typeof header.value !== 'string') continue;
    const name = header.name.toLowerCase();
    // Two From headers are a known way to show one sender and deliver another.
    if (name === 'from' && found.has(name)) found.set(name, '');
    else if (!found.has(name)) found.set(name, header.value.slice(0, 20_000));
  }
  return found;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A Message-ID that is safe to repeat in a header of our own. */
function messageIds(value: string | undefined, limit: number): string | null {
  const ids = (value ?? '').match(/<[^<>\s]{3,250}>/g) ?? [];
   
  const safe = ids.filter((id) => /^[\x21-\x7e]+$/.test(id));
  return safe.length > 0 ? safe.slice(-limit).join(' ') : null;
}

export function readHeaders(payload: unknown): MailHeaders | null {
  const message = payload as { id?: unknown; threadId?: unknown; labelIds?: unknown; internalDate?: unknown; payload?: RawPart } | null;
  if (!message || typeof message.id !== 'string' || typeof message.threadId !== 'string') return null;
  const at = Number(message.internalDate);
  if (!Number.isFinite(at) || at <= 0) return null;
  const headers = headersOf(message.payload ?? {});
  return {
    id: message.id,
    threadId: message.threadId,
    labelIds: Array.isArray(message.labelIds) ? message.labelIds.filter((label): label is string => typeof label === 'string') : [],
    receivedAt: new Date(at).toISOString(),
    from: parseSender(headers.get('from') ?? ''),
    recipients: [...parseRecipients(headers.get('to') ?? ''), ...parseRecipients(headers.get('cc') ?? '')],
    subject: cleanLine(decodeWords(headers.get('subject') ?? '')).slice(0, 300),
    messageId: messageIds(headers.get('message-id'), 1),
    references: messageIds(headers.get('references'), 20),
  };
}

export function readContent(payload: unknown): MailContent | null {
  const headers = readHeaders(payload);
  if (!headers) return null;
  const found = { plain: [] as string[], html: [] as string[], attachments: [] as string[], incomplete: false, parts: 0 };
  walk((payload as { payload?: RawPart }).payload ?? {}, found, 0);

  const plain = found.plain.join('\n\n');
  const fromHtml = found.html.length > 0 ? htmlToText(found.html.join('\n')) : '';
  // Some senders put only "this message needs an HTML reader" in the plain part.
  const usePlain = plain.trim() !== '' && !(plain.trim().length < 60 && fromHtml.trim().length > 200);
  const source = usePlain ? plain : fromHtml;
  const full = cleanText(source.slice(0, MAX_SOURCE))
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const { text: written, quotedLeftOut } = splitQuoted(full);
  return {
    ...headers,
    body: written.slice(0, MAX_MAIL_BODY),
    truncated: found.incomplete || written.length > MAX_MAIL_BODY,
    quotedLeftOut,
    attachments: found.attachments.slice(0, 30),
  };
}

function walk(part: RawPart, found: { plain: string[]; html: string[]; attachments: string[]; incomplete: boolean; parts: number }, depth: number): void {
  found.parts += 1;
  if (found.parts > MAX_PARTS || depth > 12) {
    found.incomplete = true;
    return;
  }
  const type = text(part.mimeType).toLowerCase();
  const filename = cleanLine(decodeWords(text(part.filename))).slice(0, 160);
  const headers = headersOf(part);
  if (filename !== '' || type === 'message/rfc822') {
    // Logos inside signatures are not attachments anyone needs to open.
    const logo = type.startsWith('image/') && headers.has('content-id') && Number(part.body?.size ?? 0) < 30_000;
    if (!logo) found.attachments.push(filename || 'message.eml');
    return;
  }
  if (type === 'text/plain' || type === 'text/html') {
    const data = text(part.body?.data);
    if (data === '') {
      if (part.body?.attachmentId) found.incomplete = true;
      return;
    }
    const cut = data.length > MAX_SOURCE;
    if (cut) found.incomplete = true;
    const charset = /charset\s*=\s*"?([\w.:-]{1,40})/i.exec(headers.get('content-type') ?? '')?.[1] ?? null;
    const decoded = decodeBytes(Buffer.from(data.slice(0, MAX_SOURCE - (MAX_SOURCE % 4)), 'base64url'), charset, cut);
    if (decoded === null) found.incomplete = true;
    else (type === 'text/plain' ? found.plain : found.html).push(decoded);
    return;
  }
  if (Array.isArray(part.parts)) for (const child of part.parts as RawPart[]) walk(child ?? {}, found, depth + 1);
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

/** A subject without "Re:", "Fwd:" and their relatives. */
export function baseSubject(subject: string): string {
  return subject.replace(/^(?:\s*(?:re|fwd?|aw|wg|sv|përgj|pergj)\s*(?:\[\d+\])?\s*:)+/i, '').replace(/\s+/g, ' ').trim();
}

export function replySubject(subject: string): string | null {
  const base = baseSubject(subject);
  return base === '' ? null : `Re: ${base}`.slice(0, 300);
}

/** Gmail keeps a reply in its conversation only when the subjects match. */
export function sameSubject(a: string, b: string): boolean {
  return baseSubject(a).toLowerCase() === baseSubject(b).toLowerCase();
}

/** Compares wording, not line breaks: mail programs re-wrap text when sending. */
export function sameWording(a: string, b: string): boolean {
  const flat = (value: string) => cleanText(value).replace(/\s+/g, ' ').trim();
  return flat(a) === flat(b);
}
