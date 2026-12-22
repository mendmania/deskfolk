/**
 * Time-zone aware scheduling maths, built on Intl only.
 *
 * Absolute instants are stored in UTC. The employee's intent ("Wednesday
 * 09:15 in Europe/Belgrade") is stored alongside, so it can be re-resolved.
 */

export interface LocalDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface WorkCalendar {
  timeZone: string;
  /** ISO weekdays (1 = Monday … 7 = Sunday) that are working days. */
  workdays: number[];
  /** Local dates (YYYY-MM-DD) that are not worked. */
  holidays: string[];
  dayStart: string;
  dayEnd: string;
}

export const DEFAULT_CALENDAR: WorkCalendar = {
  timeZone: 'Europe/Belgrade',
  workdays: [1, 2, 3, 4, 5],
  holidays: [],
  dayStart: '09:00',
  dayEnd: '17:00',
};

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function toLocal(instant: Date, timeZone: string): LocalDateTime {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
  };
}

function offsetMs(instant: Date, timeZone: string): number {
  const local = toLocal(instant, timeZone);
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return asUtc - Math.floor(instant.getTime() / 60000) * 60000;
}

/**
 * Converts a wall-clock time in `timeZone` to an instant.
 *
 * Follows the usual "compatible" rule: a time that occurs twice when clocks
 * go back resolves to its first occurrence; a time skipped when clocks go
 * forward is moved forward by the length of the gap (02:30 becomes 03:30).
 */
export function fromLocal(local: LocalDateTime, timeZone: string): Date {
  const naive = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  // Offsets a day either side bracket any transition near this wall-clock time.
  const offsets = new Set([naive - 86_400_000, naive, naive + 86_400_000].map((probe) => offsetMs(new Date(probe), timeZone)));
  const candidates = [...offsets].map((offset) => naive - offset).sort((a, b) => a - b);
  const exact = candidates.find((candidate) => sameLocal(toLocal(new Date(candidate), timeZone), local));
  if (exact !== undefined) return new Date(exact);
  return new Date(candidates[candidates.length - 1] ?? naive);
}

function sameLocal(a: LocalDateTime, b: LocalDateTime): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;
}

export function localDateString(local: Pick<LocalDateTime, 'year' | 'month' | 'day'>): string {
  return `${local.year}-${pad(local.month)}-${pad(local.day)}`;
}

export function localString(local: LocalDateTime): string {
  return `${localDateString(local)}T${pad(local.hour)}:${pad(local.minute)}`;
}

export function parseLocalString(text: string): LocalDateTime | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match;
  const local = { year: Number(y), month: Number(mo), day: Number(d), hour: Number(h), minute: Number(mi) };
  const check = new Date(Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute));
  const valid =
    check.getUTCMonth() === local.month - 1 && check.getUTCDate() === local.day && local.hour < 24 && local.minute < 60;
  return valid ? local : null;
}

export function parseTime(text: string): { hour: number; minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a calendar date. */
export function weekdayOf(date: Pick<LocalDateTime, 'year' | 'month' | 'day'>): number {
  const day = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
  return day === 0 ? 7 : day;
}

export function addDays<T extends Pick<LocalDateTime, 'year' | 'month' | 'day'>>(date: T, days: number): T {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { ...date, year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

export function isBusinessDay(date: Pick<LocalDateTime, 'year' | 'month' | 'day'>, calendar: WorkCalendar): boolean {
  return calendar.workdays.includes(weekdayOf(date)) && !calendar.holidays.includes(localDateString(date));
}

/** Moves forward `count` working days; the starting day itself is never counted. */
export function addBusinessDays<T extends Pick<LocalDateTime, 'year' | 'month' | 'day'>>(
  date: T,
  count: number,
  calendar: WorkCalendar,
): T {
  if (calendar.workdays.length === 0) throw new Error('Work calendar has no working days');
  let current = date;
  let remaining = count;
  while (remaining > 0) {
    current = addDays(current, 1);
    if (isBusinessDay(current, calendar)) remaining -= 1;
  }
  return current;
}

/** Pulls a time of day into working hours so reminders do not fire at 02:00. */
export function clampToWorkingHours(local: LocalDateTime, calendar: WorkCalendar): LocalDateTime {
  const start = parseTime(calendar.dayStart) ?? { hour: 9, minute: 0 };
  const end = parseTime(calendar.dayEnd) ?? { hour: 17, minute: 0 };
  const minutes = local.hour * 60 + local.minute;
  if (minutes < start.hour * 60 + start.minute) return { ...local, ...start };
  if (minutes > end.hour * 60 + end.minute) return { ...local, ...end };
  return local;
}

/**
 * The follow-up moment `businessDays` working days after `from`, at the same
 * local time of day (kept inside working hours).
 */
export function followUpAfter(
  from: Date,
  businessDays: number,
  calendar: WorkCalendar,
): { instant: Date; local: LocalDateTime } {
  const start = toLocal(from, calendar.timeZone);
  const target = clampToWorkingHours(addBusinessDays(start, businessDays, calendar), calendar);
  return { instant: fromLocal(target, calendar.timeZone), local: target };
}

/** Next occurrence of a recurring local time strictly after `after`. */
export function nextOccurrence(
  after: Date,
  rule: { every: 'day' | 'weekday' | 'week' | 'month'; weekday?: number | null; localTime: string },
  calendar: WorkCalendar,
): { instant: Date; local: LocalDateTime } {
  const time = parseTime(rule.localTime) ?? { hour: 9, minute: 0 };
  const start = toLocal(after, calendar.timeZone);
  for (let offset = 0; offset <= 62; offset += 1) {
    const day = addDays(start, offset);
    const local: LocalDateTime = { ...day, hour: time.hour, minute: time.minute };
    const matchesRule =
      rule.every === 'day' ||
      (rule.every === 'weekday' && isBusinessDay(day, calendar)) ||
      (rule.every === 'week' && weekdayOf(day) === (rule.weekday ?? 1)) ||
      (rule.every === 'month' && day.day === 1);
    if (!matchesRule) continue;
    const instant = fromLocal(local, calendar.timeZone);
    if (instant.getTime() > after.getTime()) return { instant, local };
  }
  throw new Error('Could not resolve the next occurrence of a recurring schedule');
}

const WEEKDAYS: Record<string, number> = {
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7,
  'e hënë': 1, 'e martë': 2, 'e mërkurë': 3, 'e enjte': 4, 'e premte': 5, 'e shtunë': 6, 'e diel': 7,
  'të hënën': 1, 'të martën': 2, 'të mërkurën': 3, 'të enjten': 4, 'të premten': 5, 'të shtunën': 6, 'të dielën': 7,
};

export interface RelativeDate {
  /** Local calendar date YYYY-MM-DD, or null when nothing could be resolved. */
  date: string | null;
  /** Other dates the phrase could reasonably mean. */
  alternatives: string[];
  ambiguous: boolean;
  /** `by` = on or before the date, `on` = that day. */
  mode: 'on' | 'by';
  reason: string | null;
}

/**
 * Resolves phrases like "next Tuesday", "before Friday" or "tomorrow"
 * against a reference date. Ambiguity is reported, never silently resolved.
 */
export function resolveRelativeDate(phrase: string, reference: Pick<LocalDateTime, 'year' | 'month' | 'day'>): RelativeDate {
  const text = phrase.toLowerCase();
  const mode: 'on' | 'by' = /\b(before|by|until|deri|para)\b/.test(text) ? 'by' : 'on';
  const none: RelativeDate = { date: null, alternatives: [], ambiguous: false, mode, reason: null };

  if (/\b(tomorrow|nesër)\b/.test(text)) return { ...none, date: localDateString(addDays(reference, 1)) };
  if (/\b(today|sot)\b/.test(text)) return { ...none, date: localDateString(reference) };

  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso) return { ...none, date: iso[0] };

  const weekdayName = Object.keys(WEEKDAYS).find((name) => text.includes(name));
  if (!weekdayName) return none;
  const wanted = WEEKDAYS[weekdayName] ?? 1;
  const today = weekdayOf(reference);
  const ahead = (wanted - today + 7) % 7 || 7;
  const upcoming = localDateString(addDays(reference, ahead));
  const weekAfter = localDateString(addDays(reference, ahead + 7));

  if (/\b(next|tjetër|ardhshme)\b/.test(text)) {
    // "Next Tuesday" said on a Monday can mean tomorrow or the Tuesday of next week.
    const inSameWeek = wanted > today;
    if (inSameWeek) {
      return {
        date: weekAfter,
        alternatives: [upcoming],
        ambiguous: true,
        mode,
        reason: `"${phrase.trim()}" could mean ${upcoming} or ${weekAfter}.`,
      };
    }
    return { ...none, date: upcoming };
  }
  return { ...none, date: upcoming };
}
