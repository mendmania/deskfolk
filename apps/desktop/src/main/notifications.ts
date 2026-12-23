import { Notification, type BrowserWindow } from 'electron';
import type { AppSettings, NotificationRequest } from '@deskfolk/core';
import { CHANNEL_NAVIGATE } from '../shared/bridge';

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** True when `now` (in the employee's time zone) falls inside the quiet window, which may span midnight. */
export function inQuietHours(now: Date, timeZone: string, quietStart: string, quietEnd: string): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const current = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) * 60 + Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const start = minutesOf(quietStart);
  const end = minutesOf(quietEnd);
  if (start === end) return false;
  return start < end ? current >= start && current < end : current >= start || current < end;
}

/** Electron forgets a notification nobody refers to, and then a click on it hours later does nothing. */
const onScreen = new Set<Notification>();

function show(content: { title: string; body: string }, on: { click?: () => void; shown?: () => void; failed: () => void }): void {
  const notification = new Notification({ ...content, silent: true });
  onScreen.add(notification);
  notification.on('show', () => on.shown?.());
  notification.on('close', () => onScreen.delete(notification));
  notification.on('failed', () => {
    onScreen.delete(notification);
    on.failed();
  });
  notification.on('click', () => {
    onScreen.delete(notification);
    on.click?.();
  });
  notification.show();
}

/**
 * Desktop notifications for things that need the employee. They carry the
 * case title or a sender’s name, never message content, and stay silent in quiet hours
 * (the item is still waiting in the app). `attention` is for when the system shows none:
 * macOS does that when the employee said no, and for every copy that is not signed.
 */
export function showNotification(
  request: NotificationRequest,
  context: { settings: AppSettings; timeZone: string; now: Date; window: () => BrowserWindow | null; attention: () => void },
): void {
  const { notifications } = context.settings;
  if (!notifications.enabled) return;
  if (inQuietHours(context.now, context.timeZone, notifications.quietStart, notifications.quietEnd)) return;
  if (!Notification.isSupported()) return context.attention();
  const open = () => {
    const window = context.window();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    window.webContents.send(CHANNEL_NAVIGATE, { caseId: request.caseId, screen: request.screen });
  };
  show({ title: request.title, body: request.body.slice(0, 140) }, { click: open, failed: context.attention });
}

/**
 * Shows one now, so that the employee sees whether this computer lets Deskfolk remind them. False only when it says no:
 * a system that says nothing may be asking the employee first.
 */
export async function tryNotification(body: string, patienceMs = 4000): Promise<boolean> {
  if (!Notification.isSupported()) return false;
  return new Promise((resolve) => {
    show({ title: 'Deskfolk', body }, { shown: () => resolve(true), failed: () => resolve(false) });
    setTimeout(() => resolve(true), patienceMs);
  });
}
