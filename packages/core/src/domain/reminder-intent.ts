import {
  addBusinessDays,
  addDays,
  clampToWorkingHours,
  localString,
  parseTime,
  resolveRelativeDate,
  toLocal,
  type LocalDateTime,
  type WorkCalendar,
} from './time.ts';
import { english, type Tr } from '../i18n/index.ts';

export interface ReminderIntent {
  title: string;
  local: LocalDateTime;
  rule: string;
  recurrence: { every: 'day' | 'weekday' | 'week' | 'month'; weekday?: number; localTime: string } | null;
  /** Set when the phrase could mean more than one moment. */
  ambiguity: string | null;
}

const WEEKDAY_INDEX: Record<string, number> = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7 };
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };

/**
 * Reads a plain-language reminder such as "remind me to contact this seller
 * on Thursday at 10". Deterministic on purpose: whether and when a reminder
 * fires must never depend on a model.
 */
export function parseReminderIntent(text: string, now: Date, calendar: WorkCalendar, tr: Tr = english): ReminderIntent | null {
  const lower = text.toLowerCase();
  const today = toLocal(now, calendar.timeZone);
  const start = parseTime(calendar.dayStart) ?? { hour: 9, minute: 0 };

  const timeMatch = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/.exec(lower) ?? /\bnë\s+(?:ora\s+)?(\d{1,2})(?::(\d{2}))?\b/.exec(lower);
  let time = { ...start };
  if (timeMatch) {
    let hour = Number(timeMatch[1]);
    if (timeMatch[3] === 'pm' && hour < 12) hour += 12;
    if (timeMatch[3] === 'am' && hour === 12) hour = 0;
    if (hour < 24) time = { hour, minute: Number(timeMatch[2] ?? '0') };
  }
  const localTime = `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;

  const every = /\bevery\s+(day|weekday|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.exec(lower);
  let recurrence: ReminderIntent['recurrence'] = null;
  if (every) {
    const word = every[1] ?? '';
    if (word in WEEKDAY_INDEX) recurrence = { every: 'week', weekday: WEEKDAY_INDEX[word], localTime };
    else recurrence = { every: word as 'day' | 'weekday' | 'week' | 'month', localTime };
  }

  let date: Pick<LocalDateTime, 'year' | 'month' | 'day'> | null = null;
  let rule = '';
  let ambiguity: string | null = null;

  const business = /\b(?:in|after)\s+(\d+|one|two|three|four|five|six|seven|ten)\s+(?:business|working)\s+days?\b/.exec(lower);
  const plain = /\bin\s+(\d+|one|two|three|four|five|six|seven|ten)\s+days?\b/.exec(lower);
  const amount = (raw: string | undefined) => NUMBER_WORDS[raw ?? ''] ?? Number(raw);

  if (business) {
    date = addBusinessDays(today, amount(business[1]), calendar);
    rule = tr('{n} business days', { n: amount(business[1]) });
  } else if (plain) {
    date = addDays(today, amount(plain[1]));
    rule = tr('{n} days', { n: amount(plain[1]) });
  } else if (recurrence) {
    date = today;
    rule = every?.[0] ?? tr('recurring');
  } else {
    const resolved = resolveRelativeDate(lower, today);
    if (resolved.date) {
      const [y, m, d] = resolved.date.split('-').map(Number);
      date = { year: y ?? today.year, month: m ?? today.month, day: d ?? today.day };
      rule = resolved.date;
      ambiguity = resolved.ambiguous
        ? tr('"{phrase}" could mean {first} or {second}.', { phrase: text.trim(), first: resolved.alternatives[0] ?? '', second: resolved.date })
        : null;
    }
  }
  if (!date) return null;

  const title = text
    .replace(/^\s*(?:please\s+)?remind me (?:to\s+)?/i, '')
    .replace(/^\s*më kujto (?:të\s+)?/i, '')
    .replace(/\s+(?:on|by|before)\s+(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*$/i, '')
    .replace(/\s+(?:të\s+)?(?:hënën|martën|mërkurën|enjten|premten|shtunën|dielën)\b.*$/iu, '')
    .replace(/\s+(?:nesër|sot)\b.*$/iu, '')
    .replace(/\s+(?:tomorrow|today|every\s+\w+|in\s+\w+\s+(?:business\s+|working\s+)?days?)\b.*$/i, '')
    .replace(/\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*$/i, '')
    .replace(/[.\s]+$/, '')
    .trim();

  const local = timeMatch ? { ...date, ...time } : clampToWorkingHours({ ...date, ...time }, calendar);
  return {
    title: title ? title.charAt(0).toUpperCase() + title.slice(1) : tr('Reminder'),
    local,
    rule: timeMatch ? tr('{rule} at {time} ({when})', { rule, time: localTime, when: localString(local) }) : `${rule} (${localString(local)})`,
    recurrence,
    ambiguity,
  };
}
