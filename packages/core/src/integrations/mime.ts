import { randomBytes } from 'node:crypto';

export interface PlainMessage {
  to: string;
  from: string;
  subject: string;
  body: string;
}

/** RFC 2047 encoded-word for a header value that is not plain ASCII (e.g. Albanian ë, ç). */
function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

/** An e-mail address safe to put in a header: no line breaks, commas or angle brackets that could add recipients. */
export function assertSingleAddress(address: string): string {
  const trimmed = address.trim();
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(trimmed)) throw new Error(`Not a single e-mail address: ${address}`);
  return trimmed;
}

/**
 * Builds a plain-text RFC 2822 message (UTF-8, base64 body) and returns it
 * base64url-encoded, as the Gmail API's `raw` field expects.
 */
export function buildRawMessage(message: PlainMessage, messageIdDomain = 'deskfolk.local'): { raw: string; messageId: string } {
  const messageId = `<${randomBytes(12).toString('hex')}@${messageIdDomain}>`;
  const body = Buffer.from(message.body.replace(/\r?\n/g, '\r\n'), 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');
  const lines = [
    `From: ${assertSingleAddress(message.from)}`,
    `To: ${assertSingleAddress(message.to)}`,
    `Subject: ${encodeHeader(message.subject)}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ];
  return { raw: Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url'), messageId };
}
