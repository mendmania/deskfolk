/** Date and time formatting in the employee's own time zone, whatever the device is set to. */

const cache = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}|${JSON.stringify(options)}`;
  let found = cache.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(locale, { timeZone, ...options });
    cache.set(key, found);
  }
  return found;
}

const tag = (language: string) => (language === 'sq' ? 'sq-XK' : 'en-GB');

// Chromium's bundled Albanian locale data lacks month and weekday names ("M12"), so Albanian dates are assembled here.
const SQ_MONTHS = ['janar', 'shkurt', 'mars', 'prill', 'maj', 'qershor', 'korrik', 'gusht', 'shtator', 'tetor', 'nëntor', 'dhjetor'];
const SQ_MONTHS_SHORT = ['jan', 'shk', 'mar', 'pri', 'maj', 'qer', 'kor', 'gus', 'sht', 'tet', 'nën', 'dhj'];
const SQ_DAYS = ['e diel', 'e hënë', 'e martë', 'e mërkurë', 'e enjte', 'e premte', 'e shtunë'];
const SQ_DAYS_SHORT = ['Die', 'Hën', 'Mar', 'Mër', 'Enj', 'Pre', 'Sht'];

/** Calendar parts of an instant in a time zone, using numeric fields only (always available). */
function parts(iso: string, timeZone: string): { year: number; month: number; day: number; weekday: number; time: string } {
  const values: Record<string, string> = {};
  for (const part of formatter('en-GB', timeZone, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))) {
    values[part.type] = part.value;
  }
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  return { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(), time: `${values.hour}:${values.minute}` };
}

export function formatDateTime(iso: string | null, language: string, timeZone: string): string {
  if (!iso) return '';
  if (language === 'sq') {
    const p = parts(iso, timeZone);
    return `${SQ_DAYS_SHORT[p.weekday]}, ${p.day} ${SQ_MONTHS_SHORT[p.month - 1]}, ${p.time}`;
  }
  return formatter(tag(language), timeZone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

export function formatDate(iso: string | null, language: string, timeZone: string): string {
  if (!iso) return '';
  if (language === 'sq') {
    const p = parts(iso, timeZone);
    return `${SQ_DAYS_SHORT[p.weekday]}, ${p.day} ${SQ_MONTHS_SHORT[p.month - 1]} ${p.year}`;
  }
  return formatter(tag(language), timeZone, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
}

export function formatTime(iso: string | null, language: string, timeZone: string): string {
  if (!iso) return '';
  return formatter(tag(language), timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

export function formatLongDate(iso: string, language: string, timeZone: string): string {
  if (language === 'sq') {
    const p = parts(iso, timeZone);
    const weekday = SQ_DAYS[p.weekday] ?? '';
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${p.day} ${SQ_MONTHS[p.month - 1]} ${p.year}`;
  }
  return formatter(tag(language), timeZone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}

/** "2026-12-23T09:15" (already local wall-clock) → "Wed 23 Dec, 09:15". */
export function formatLocal(local: string, language: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) return local;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (language === 'sq') return `${SQ_DAYS_SHORT[date.getUTCDay()]}, ${Number(match[3])} ${SQ_MONTHS_SHORT[Number(match[2]) - 1]}, ${match[4]}:${match[5]}`;
  const day = new Intl.DateTimeFormat(tag(language), { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(date);
  return `${day}, ${match[4]}:${match[5]}`;
}

export function relativeDays(iso: string, nowIso: string, language: string): string {
  const days = Math.round((Date.parse(iso) - Date.parse(nowIso)) / 86_400_000);
  return new Intl.RelativeTimeFormat(tag(language), { numeric: 'auto' }).format(days, 'day');
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Picks black or white text for a given #RRGGBB background. */
export function readableOn(hex: string): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return '#ffffff';
  const [r, g, b] = [match[1], match[2], match[3]].map((part) => {
    const channel = parseInt(part ?? '0', 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  return luminance > 0.42 ? '#10201f' : '#ffffff';
}

/** Nano-dollars as "$1.24". Amounts that would round to zero say so instead of looking free. */
export function formatUsd(nanoUsd: number): string {
  if (nanoUsd > 0 && nanoUsd < 10_000_000) return '< $0.01';
  return `$${(nanoUsd / 1_000_000_000).toFixed(2)}`;
}
