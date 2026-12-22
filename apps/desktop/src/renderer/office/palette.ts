import type { RoomId } from '@deskfolk/core/contracts';

/**
 * One desaturated colour family for the whole office. Everything drawn on the
 * canvas takes its colours from here so the scene stays calm and coherent.
 */
export const C = {
  outline: '#2B2D36',
  softLine: '#4A4E5A',

  paper: '#F4F1E6',
  paperShade: '#D9D4C3',
  ink: '#6F7480',

  screen: '#9FD3C7',
  screenDeep: '#6FAFA3',
  screenOff: '#3F4650',

  wood: '#8B6B4A',
  woodDark: '#6E5338',
  woodLight: '#A88660',
  woodPale: '#C2A27A',

  floor: '#9A7653',
  floorDark: '#7E5F43',
  floorLight: '#A98561',

  plant: '#5F8F63',
  plantDark: '#3F6B4A',
  plantLight: '#7FA77F',
  pot: '#A9735A',
  potDark: '#875945',

  exterior: '#4A4E5A',
  exteriorDark: '#3A3D47',
  exteriorLight: '#5E6371',

  metal: '#8A929B',
  metalDark: '#666E78',
  metalLight: '#AEB5BB',

  cork: '#B8936B',
  corkDark: '#9A7753',
  cardboard: '#B8946A',
  cardboardDark: '#96744F',
  brass: '#C2A25A',
  cream: '#E9DFC4',

  attention: '#D69A2D',
  error: '#B5463C',
  done: '#3C8C63',

  grass: '#8FAE8A',
  grassDark: '#7A9B77',
  pavement: '#B9B4A6',
  pavementDark: '#9F9A8D',

  white: '#FFFFFF',
} as const;

export const ROOM_WALL: Record<RoomId, string> = {
  intake: '#C9D3C4',
  research: '#BFCAD6',
  writing: '#E0D2B4',
  review: '#B9C8BC',
  followup: '#CFC3D0',
  operations: '#C6CCD0',
};

export const HALL_WALL = '#D3CEC2';
export const WAINSCOT = '#5E7B6B';

/** Muted spines, cards and labels; used for books, sticky notes and boxes. */
export const ACCENTS = ['#8C5A4E', '#5E7B6B', '#6F7FA0', '#C2A25A', '#7A6A8C', '#B9B3A2'] as const;
export const CARD_TINTS = ['#F4F1E6', '#E3C98A', '#A9C3AC', '#D9B3A6', '#A9BDD3'] as const;

export type PartOfDay = 'morning' | 'afternoon' | 'evening';

export interface SkyPalette {
  /** Bands from the top of the sky to the horizon. One entry means a flat sky. */
  bands: readonly string[];
  hillFar: string;
  hillNear: string;
  tree: string;
  sun: string | null;
  cloud: string | null;
}

export const SKY: Record<PartOfDay, SkyPalette> = {
  morning: {
    bands: ['#CFE3EA'],
    hillFar: '#B9D0C2',
    hillNear: '#9DBB9F',
    tree: '#7FA387',
    sun: '#F3E6BE',
    cloud: '#E6F0F2',
  },
  afternoon: {
    bands: ['#BFD9EC'],
    hillFar: '#AECBBE',
    hillNear: '#8FB394',
    tree: '#74997B',
    sun: null,
    cloud: '#DDEAF3',
  },
  evening: {
    bands: ['#8E86A8', '#A593AC', '#BFA3AC', '#D6B6AA', '#E8C9A8'],
    hillFar: '#8A7F9C',
    hillNear: '#6B6684',
    tree: '#57536E',
    sun: '#F1DDBB',
    cloud: null,
  },
};

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function parseHex(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m || m[1] === undefined) return { r: 94, g: 123, b: 107 };
  const n = Number.parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  const h = (n: number): string => clampByte(n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

/** Linear blend from `a` to `b`; t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
}

/** Negative amounts darken toward the outline colour, positive lighten toward paper. */
export function shade(hex: string, amount: number): string {
  return amount < 0 ? mix(hex, C.outline, -amount) : mix(hex, C.paper, amount);
}

/** A safe, slightly muted version of the brand accent for use inside the scene. */
export function sceneAccent(accent: string): string {
  return toHex(parseHex(accent));
}
