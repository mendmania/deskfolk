import { describe, expect, it } from 'vitest';
import { formatDateTime, formatLocal, formatLongDate, readableOn } from './format';

describe('date formatting', () => {
  const monday = '2026-12-21T08:15:00.000Z';
  it('shows Belgrade wall-clock time in English and Albanian', () => {
    expect(formatDateTime(monday, 'en', 'Europe/Belgrade')).toMatch(/Mon.*21 Dec.*09:15/);
    expect(formatDateTime(monday, 'sq', 'Europe/Belgrade')).toBe('Hën, 21 dhj, 09:15');
    expect(formatLongDate(monday, 'sq', 'Europe/Belgrade')).toBe('E hënë, 21 dhjetor 2026');
    expect(formatLocal('2026-12-23T09:15', 'sq')).toBe('Mër, 23 dhj, 09:15');
    expect(formatLocal('2026-12-23T09:15', 'en')).toBe('Wed 23 Dec, 09:15');
  });

  it('picks readable text on the accent colour', () => {
    expect(readableOn('#16685A')).toBe('#ffffff');
    expect(readableOn('#F2E6A0')).toBe('#10201f');
  });
});
