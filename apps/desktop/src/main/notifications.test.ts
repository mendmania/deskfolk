import { EventEmitter } from 'node:events';
import type { AppSettings } from '@deskfolk/core';
import type { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANNEL_NAVIGATE } from '../shared/bridge';
import { showNotification, tryNotification } from './notifications';

const system = vi.hoisted(() => ({ supported: true, answer: 'show' as 'show' | 'failed' | 'nothing', shown: [] as { content: { title: string; body: string }; emit: (event: string) => void }[] }));

vi.mock('electron', () => ({
  Notification: class extends EventEmitter {
    static isSupported = () => system.supported;
    constructor(readonly content: { title: string; body: string }) {
      super();
    }
    show() {
      system.shown.push({ content: this.content, emit: (event) => void this.emit(event) });
      this.emit(system.answer);
    }
  },
}));

const window = { isMinimized: () => false, show: vi.fn(), focus: vi.fn(), webContents: { send: vi.fn() } };
const attention = vi.fn();
const at = (time: string, enabled = true) => ({
  settings: { notifications: { enabled, quietStart: '19:00', quietEnd: '07:00' } } as AppSettings,
  timeZone: 'Europe/Belgrade',
  now: new Date(`2026-12-21T${time}:00+01:00`),
  window: () => window as unknown as BrowserWindow,
  attention,
});
const reminder = { title: 'Follow-up due', body: 'Quote: 50 ST-14', caseId: 'case-1' };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(system, { supported: true, answer: 'show', shown: [] });
});

describe('desktop notifications', () => {
  it('opens the case when the employee clicks one, however long it has been there', () => {
    showNotification(reminder, at('09:15'));
    expect(system.shown[0]?.content).toMatchObject({ title: 'Follow-up due', body: 'Quote: 50 ST-14' });
    expect(attention).not.toHaveBeenCalled();
    system.shown[0]?.emit('click');
    expect(window.focus).toHaveBeenCalled();
    expect(window.webContents.send).toHaveBeenCalledWith(CHANNEL_NAVIGATE, expect.objectContaining({ caseId: 'case-1' }));
  });

  it('asks for attention another way when the system shows none', () => {
    system.answer = 'failed';
    showNotification(reminder, at('09:15'));
    expect(attention).toHaveBeenCalledOnce();
    system.supported = false;
    showNotification(reminder, at('09:15'));
    expect(attention).toHaveBeenCalledTimes(2);
  });

  it('stays silent in quiet hours and when switched off', () => {
    system.answer = 'failed';
    showNotification(reminder, at('22:00'));
    showNotification(reminder, at('09:15', false));
    expect(system.shown).toEqual([]);
    expect(attention).not.toHaveBeenCalled();
  });

  it('says whether the system showed the one the employee asked for', async () => {
    await expect(tryNotification('This is how')).resolves.toBe(true);
    system.answer = 'failed';
    await expect(tryNotification('This is how')).resolves.toBe(false);
    system.answer = 'nothing';
    await expect(tryNotification('This is how', 10)).resolves.toBe(true);
    system.supported = false;
    await expect(tryNotification('This is how')).resolves.toBe(false);
  });
});
