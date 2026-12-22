import type { SceneAssistant, SceneRoom } from './types.ts';
import { LOGICAL_H, LOGICAL_W } from './layout.ts';

/**
 * React wrapper for the office: a pixel canvas with a DOM overlay on top.
 *
 * The canvas is decoration. Everything a person can act on is a real button
 * in the overlay, so clicks, focus, Tab order and screen readers work without
 * the canvas, and selecting a room never waits for a character to walk there.
 */

export interface View {
  /** Device pixels per logical pixel (a whole number, so the art stays crisp). */
  scale: number;
  /** CSS pixels per logical pixel. */
  unit: number;
  left: number;
  top: number;
}

export const STEP_TEXT_LIMIT = 28;

export function computeView(width: number, height: number, dpr: number): View {
  const ratio = dpr > 0 ? dpr : 1;
  const scale = Math.max(1, Math.floor(Math.min((width * ratio) / LOGICAL_W, (height * ratio) / LOGICAL_H)));
  const unit = scale / ratio;
  const snap = (n: number): number => Math.round(n * ratio) / ratio;
  return { scale, unit, left: snap((width - LOGICAL_W * unit) / 2), top: snap((height - LOGICAL_H * unit) / 2) };
}

export function truncateStep(text: string, limit: number = STEP_TEXT_LIMIT): string {
  const clean = text.trim();
  const chars = Array.from(clean);
  if (chars.length <= limit) return clean;
  return `${chars.slice(0, limit - 1).join('').trimEnd()}…`;
}

export function roomAriaLabel(room: SceneRoom): string {
  if (room.attention <= 0) return room.label;
  const detail = room.badge ?? (room.attention === 1 ? '1 item needs you' : `${room.attention} items need you`);
  return `${room.label}, ${detail}`;
}

export function assistantAriaLabel(a: SceneAssistant): string {
  const who = `${a.name}, ${a.role}`;
  return a.step ? `${who}: ${a.step}` : who;
}
