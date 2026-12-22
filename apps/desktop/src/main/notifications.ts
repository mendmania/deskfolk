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

/**
 * Desktop notifications for things that need the employee. They carry the
 * case title or a sender’s name, never message content, and stay silent in quiet hours
 * (the item is still waiting in the app).
 */
export function showNotification(
  request: NotificationRequest,
  context: { settings: AppSettings; timeZone: string; now: Date; window: () => BrowserWindow | null },
): void {
  const { notifications } = context.settings;
  if (!notifications.enabled || !Notification.isSupported()) return;
  if (inQuietHours(context.now, context.timeZone, notifications.quietStart, notifications.quietEnd)) return;
  const notification = new Notification({ title: request.title, body: request.body.slice(0, 140), silent: true });
  notification.on('click', () => {
    const window = context.window();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    window.webContents.send(CHANNEL_NAVIGATE, { caseId: request.caseId, screen: request.screen });
  });
  notification.show();
}
