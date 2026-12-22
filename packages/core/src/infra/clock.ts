export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/**
 * A clock that starts at a fixed instant and only moves when told to.
 * Used by demo mode and tests so reminders and briefings are reproducible
 * without touching the device clock.
 */
export class ManualClock implements Clock {
  private current: number;

  constructor(startIso: string) {
    this.current = Date.parse(startIso);
    if (Number.isNaN(this.current)) throw new Error(`Invalid clock start: ${startIso}`);
  }

  now(): Date {
    return new Date(this.current);
  }

  set(iso: string): void {
    const next = Date.parse(iso);
    if (Number.isNaN(next)) throw new Error(`Invalid clock value: ${iso}`);
    this.current = next;
  }

  advanceMs(ms: number): void {
    this.current += ms;
  }
}

/** Monday 21 December 2026, 09:15 in Europe/Belgrade (UTC+1 in winter). */
export const DEMO_CLOCK_START = '2026-12-21T08:15:00.000Z';
