const HEADER = /^(from|company|subject|to|date)\s*:\s*(.*)$/i;

/** Splits the lines a pasted e-mail starts with ("From: …", "Subject: …") from its text. */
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

/** "Mira Demo <mira@lisi.example>" */
export function senderOf(from: string | undefined): { name: string | null; email: string | null } {
  const text = from ?? '';
  const parts = /^(.*?)\s*<([^>]+)>$/.exec(text);
  return { name: (parts?.[1] ?? text).trim() || null, email: parts?.[2]?.trim() ?? /[^\s<>]+@[^\s<>]+/.exec(text)?.[0] ?? null };
}
