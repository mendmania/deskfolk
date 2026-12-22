import { ACCENTS, C, CARD_TINTS, mix, shade } from './palette.ts';
import type { SkyPalette } from './palette.ts';
import { DESK_TOP } from './layout.ts';
import type { Pen } from './sprites.ts';
import { sequence } from './sprites.ts';

/**
 * Original furniture, drawn procedurally. Every function takes a pen whose
 * origin is the room's left edge at the front of its floor, so `y` values are
 * negative going up the wall. Pieces that stand on the floor take a `base`:
 * how far above the front edge of the floor their bottom sits.
 */

/** Furniture against the back wall stands this far up the floorboards. */
export const BACK = 7;
/** Things on a desk stand on the far edge of the desk top. */
export const ON_DESK = -(DESK_TOP - 2);

export function paintWindow(p: Pen, x: number, y: number, w: number, h: number, sky: SkyPalette, seed: number): void {
  p.box(x - 2, y - 2, w + 4, h + 4, C.cream);
  const bandH = h / sky.bands.length;
  sky.bands.forEach((color, i) => p.r(x, y + Math.round(i * bandH), w, Math.round((i + 1) * bandH) - Math.round(i * bandH), color));
  if (sky.cloud) {
    const cx = x + 3 + (seed % 5);
    p.r(cx, y + 5, 8, 2, sky.cloud);
    p.r(cx + 2, y + 4, 4, 1, sky.cloud);
  }
  if (sky.sun) p.r(x + w - 8 - (seed % 4), y + Math.round(h * 0.36), 3, 3, sky.sun);
  for (let cx = 0; cx < w; cx++) {
    const far = Math.round(h * 0.3 + 2.2 * Math.sin((cx + seed * 7) * 0.31));
    const near = Math.round(h * 0.17 + 1.8 * Math.sin((cx + seed * 3) * 0.23 + 1.3));
    p.r(x + cx, y + h - far, 1, far, sky.hillFar);
    p.r(x + cx, y + h - near, 1, near, sky.hillNear);
  }
  const tx = x + 4 + ((seed * 5) % Math.max(1, w - 12));
  const ty = y + h - Math.round(h * 0.17) - 6;
  p.r(tx, ty, 4, 5, sky.tree);
  p.r(tx - 1, ty + 1, 6, 3, sky.tree);
  p.r(tx + 1, ty + 5, 2, 2, shade(sky.tree, -0.25));
  // Glazing bars and sill.
  p.r(x + Math.floor(w / 2), y, 1, h, C.cream);
  p.r(x, y + Math.floor(h * 0.45), w, 1, C.cream);
  p.r(x - 3, y + h + 2, w + 6, 2, C.outline);
  p.r(x - 2, y + h + 2, w + 4, 1, C.cream);
}

export interface DeskStyle {
  top: string;
  front: string;
  kind: 'panel' | 'slats' | 'executive' | 'bench';
}

export const DESK_STYLES = {
  counter: { top: C.woodPale, front: C.wood, kind: 'slats' },
  desk: { top: C.woodLight, front: C.wood, kind: 'panel' },
  side: { top: C.woodLight, front: C.woodDark, kind: 'panel' },
  executive: { top: C.wood, front: C.woodDark, kind: 'executive' },
  bench: { top: C.woodPale, front: C.metalDark, kind: 'bench' },
} as const satisfies Record<string, DeskStyle>;

/** A desk seen from the front: a top slab at DESK_TOP and a front that hides whoever sits behind it. */
export function paintDesk(p: Pen, x: number, w: number, style: DeskStyle): void {
  const top = -DESK_TOP;
  if (style.kind === 'bench') {
    // An open workbench: thick top, metal legs, a low shelf with a crate.
    p.box(x, top, w, 5, style.top);
    p.r(x + 1, top + 1, w - 2, 1, shade(style.top, 0.2));
    p.box(x + 2, top + 4, 4, 9, style.front);
    p.box(x + w - 6, top + 4, 4, 9, style.front);
    p.r(x + 5, -6, w - 10, 2, C.outline);
    p.r(x + 5, -6, w - 10, 1, C.metal);
    p.box(x + w - 19, -11, 11, 6, C.cardboard);
    p.r(x + w - 14, -10, 1, 4, C.cardboardDark);
    return;
  }
  p.box(x, top, w, 4, style.top);
  p.r(x + 1, top + 1, w - 2, 1, shade(style.top, 0.2));
  p.box(x + 1, top + 3, w - 2, 8, style.front);
  p.r(x + 2, top + 4, w - 4, 1, shade(style.front, -0.22));
  p.r(x + 3, -3, 3, 1, C.outline);
  p.r(x + w - 6, -3, 3, 1, C.outline);

  if (style.kind === 'slats') {
    for (let sx = x + 6; sx < x + w - 3; sx += 6) p.r(sx, top + 5, 1, 5, shade(style.front, -0.2));
    p.r(x + 2, top + 5, w - 4, 1, shade(style.front, 0.16));
    p.box(x + Math.floor(w / 2) - 6, top + 6, 12, 4, C.paper, C.woodDark);
    p.r(x + Math.floor(w / 2) - 4, top + 8, 8, 1, C.ink);
  } else if (style.kind === 'executive') {
    const pedestal = shade(style.front, 0.14);
    p.r(x + 2, top + 5, 13, 5, pedestal);
    p.r(x + w - 15, top + 5, 13, 5, pedestal);
    p.r(x + 2, top + 7, 13, 1, shade(style.front, -0.25));
    p.r(x + w - 15, top + 7, 13, 1, shade(style.front, -0.25));
    for (const hx of [x + 7, x + w - 10]) {
      p.r(hx, top + 6, 3, 1, C.brass);
      p.r(hx, top + 8, 3, 1, C.brass);
    }
    p.r(x + 16, top + 5, w - 32, 5, shade(style.front, -0.18));
  } else {
    p.r(x + 3, top + 6, w - 6, 4, shade(style.front, -0.12));
    p.r(x + 3, top + 6, w - 6, 1, shade(style.front, 0.12));
  }
}

/** The back of an office chair, visible above the desk when nobody sits there. */
export function paintChair(p: Pen, seatX: number, color: string, tall = false): void {
  const h = tall ? 13 : 11;
  const top = -(DESK_TOP + h - 1);
  p.r(seatX - 5, top, 10, 1, C.outline);
  p.r(seatX - 6, top + 1, 12, 1, C.outline);
  p.r(seatX - 7, top + 2, 14, h - 2, C.outline);
  p.r(seatX - 5, top + 1, 10, 1, color);
  p.r(seatX - 6, top + 2, 12, h - 2, color);
  p.r(seatX - 4, top + 2, 8, 1, shade(color, 0.22));
  p.r(seatX - 4, top + 5, 8, 1, shade(color, -0.14));
  if (tall) {
    p.px(seatX - 3, top + 3, shade(color, -0.3));
    p.px(seatX + 2, top + 3, shade(color, -0.3));
  }
}

/** A flat monitor on a stand. Its screen interior matches `monitorScreen` in the layout. */
export function paintMonitor(p: Pen, x: number, w = 11): void {
  const mid = x + Math.floor(w / 2);
  p.r(mid - 2, ON_DESK - 1, 5, 1, C.outline);
  p.r(mid - 1, -(DESK_TOP + 1), 3, 2, C.metalDark);
  p.box(x, -(DESK_TOP + 9), w, 8, C.screenOff);
  p.px(x + 2, -(DESK_TOP + 7), C.softLine);
}

export function paintLaptop(p: Pen, x: number, w = 11): void {
  p.r(x - 2, -(DESK_TOP + 1), w + 4, 2, C.outline);
  p.r(x - 1, -(DESK_TOP + 1), w + 2, 1, C.metalLight);
  p.box(x, -(DESK_TOP + 9), w, 8, C.screenOff, C.softLine);
  p.px(x + 2, -(DESK_TOP + 7), C.softLine);
}

export function paintKeyboard(p: Pen, x: number): void {
  p.r(x, ON_DESK - 1, 8, 1, C.metalLight);
  p.r(x + 1, ON_DESK - 1, 1, 1, C.metal);
  p.r(x + 4, ON_DESK - 1, 1, 1, C.metal);
}

export function paintPaperStack(p: Pen, x: number, bottom: number, w: number, h: number): void {
  p.box(x, bottom - h, w, h + 1, C.paper);
  for (let y = bottom - h + 2; y < bottom; y += 2) p.r(x + 1, y, w - 2, 1, C.paperShade);
}

export function paintMug(p: Pen, x: number, color: string = C.paper): void {
  p.box(x, ON_DESK - 4, 4, 5, color);
  p.px(x + 4, ON_DESK - 2, C.outline);
}

export function paintPenCup(p: Pen, x: number): void {
  p.r(x + 1, ON_DESK - 7, 1, 3, ACCENTS[0]);
  p.r(x + 2, ON_DESK - 8, 1, 4, C.softLine);
  p.r(x + 3, ON_DESK - 6, 1, 2, ACCENTS[3]);
  p.box(x, ON_DESK - 4, 5, 5, C.metal);
}

/** A lampshade: narrow at the top, wide at the bottom. `y` is its top row. */
function paintShade(p: Pen, x: number, y: number, w: number, h: number, color: string): void {
  p.r(x + 2, y, w - 4, 1, C.outline);
  p.r(x + 1, y + 1, w - 2, 1, C.outline);
  p.r(x, y + 2, w, h - 2, C.outline);
  p.r(x + 2, y + 1, w - 4, 1, color);
  p.r(x + 1, y + 2, w - 2, h - 3, color);
  p.r(x + 2, y + 2, 1, h - 4, shade(color, 0.35));
  p.r(x + 1, y + h - 2, w - 2, 1, shade(color, -0.18));
}

export function paintDeskLamp(p: Pen, x: number, shadeColor: string): void {
  p.r(x, ON_DESK - 1, 5, 1, C.outline);
  p.r(x + 2, ON_DESK - 6, 1, 5, C.outline);
  paintShade(p, x - 1, ON_DESK - 12, 7, 6, shadeColor);
}

export function paintInboxTrays(p: Pen, x: number): void {
  for (const lift of [0, 5]) {
    const y = ON_DESK - 3 - lift;
    p.r(x + 1, y - 1, 10, 2, C.paper);
    p.r(x + 2, y - 1, 6, 1, C.paperShade);
    p.box(x, y, 12, 3, C.metalDark);
  }
  p.r(x, ON_DESK - 8, 1, 8, C.outline);
  p.r(x + 11, ON_DESK - 8, 1, 8, C.outline);
}

/** The owner's document tray. Papers are drawn separately, only when something needs the owner. */
export function paintTray(p: Pen, x: number, w: number): void {
  p.box(x, ON_DESK - 3, w, 4, C.metalDark);
  p.r(x + 1, ON_DESK - 2, w - 2, 1, C.metal);
}

export function paintBookshelf(p: Pen, x: number, w: number, h: number, seed: number): void {
  const top = -(BACK + h);
  const rand = sequence(seed);
  p.box(x, top, w, h, shade(C.woodDark, -0.3));
  p.r(x - 1, top - 1, w + 2, 2, C.outline);
  p.r(x, top - 1, w, 1, C.wood);
  p.r(x + 1, top + 1, 1, h - 2, C.woodDark);
  p.r(x + w - 2, top + 1, 1, h - 2, C.woodDark);
  const shelfGap = 12;
  for (let sy = top + shelfGap; sy <= top + h - 1; sy += shelfGap) {
    const shelfY = Math.min(sy, top + h - 2);
    p.r(x + 1, shelfY, w - 2, 1, C.wood);
    let bx = x + 3;
    const style = rand();
    while (bx < x + w - 4) {
      const bw = rand() > 0.6 ? 3 : 2;
      if (bx + bw > x + w - 2) break;
      if (rand() > 0.86) {
        bx += 2;
        continue;
      }
      const bh = 6 + Math.floor(rand() * 4);
      const color = ACCENTS[Math.floor(rand() * ACCENTS.length)] ?? ACCENTS[0];
      p.r(bx, shelfY - bh, bw, bh, color);
      p.r(bx, shelfY - bh, 1, bh, shade(color, -0.2));
      if (bw === 3) p.r(bx + 1, shelfY - bh + 2, 1, 1, shade(color, 0.4));
      bx += bw;
      if (style > 0.5 && rand() > 0.8) {
        // A short pile lying flat.
        p.r(bx + 1, shelfY - 2, 6, 2, C.paper);
        p.r(bx + 1, shelfY - 4, 5, 2, ACCENTS[4]);
        bx += 8;
      }
    }
  }
  p.r(x + 1, -(BACK + 1), 2, 1, C.outline);
  p.r(x + w - 3, -(BACK + 1), 2, 1, C.outline);
}

export function paintFilingCabinet(p: Pen, x: number, drawers = 3): void {
  const h = drawers * 8 + 2;
  const top = -(BACK + h);
  p.box(x, top, 14, h, C.metal);
  p.r(x + 1, top + 1, 12, 1, C.metalLight);
  for (let i = 0; i < drawers; i++) {
    const y = top + 1 + i * 8;
    if (i > 0) p.r(x + 1, y, 12, 1, C.metalDark);
    p.r(x + 5, y + 3, 4, 1, C.outline);
    p.r(x + 5, y + 5, 4, 2, C.paper);
  }
}

export function paintPlant(p: Pen, x: number, base: number, size: 'tall' | 'small'): void {
  if (size === 'small') {
    const y = -base;
    p.r(x + 1, y - 9, 4, 4, C.plantDark);
    p.r(x, y - 8, 3, 3, C.plant);
    p.r(x + 4, y - 10, 3, 4, C.plant);
    p.r(x + 2, y - 11, 2, 2, C.plantLight);
    p.box(x + 1, y - 5, 5, 5, C.pot);
    return;
  }
  const y = -base;
  // Leaves from back to front.
  p.softBox(x + 5, y - 31, 7, 11, C.plantDark);
  p.softBox(x - 1, y - 26, 8, 10, C.plant);
  p.softBox(x + 6, y - 22, 7, 9, C.plant);
  p.softBox(x + 2, y - 20, 6, 8, C.plantDark);
  p.r(x + 7, y - 29, 2, 4, C.plantLight);
  p.r(x + 1, y - 24, 2, 4, C.plantLight);
  p.r(x + 8, y - 20, 2, 3, C.plantLight);
  p.r(x + 5, y - 13, 1, 5, C.plantDark);
  p.box(x + 1, y - 9, 10, 9, C.pot);
  p.r(x, y - 10, 12, 2, C.outline);
  p.r(x + 1, y - 10, 10, 1, shade(C.pot, 0.2));
  p.r(x + 2, y - 3, 8, 1, C.potDark);
}

export function paintBench(p: Pen, x: number, w: number): void {
  const y = -BACK;
  p.r(x + 2, y - 6, 2, 6, C.outline);
  p.r(x + w - 4, y - 6, 2, 6, C.outline);
  p.box(x, y - 9, w, 4, C.woodLight);
  p.softBox(x + 1, y - 12, w - 2, 4, '#7D988A');
  p.r(x + 3, y - 11, w - 6, 1, shade('#7D988A', 0.2));
}

const CLOCK_ROWS = [5, 9, 11, 11, 13, 13, 13, 13, 13, 11, 11, 9, 5] as const;

export function paintClock(p: Pen, cx: number, cy: number): void {
  CLOCK_ROWS.forEach((w, i) => p.r(cx - Math.floor(w / 2), cy - 6 + i, w, 1, C.outline));
  CLOCK_ROWS.forEach((w, i) => {
    if (i === 0 || i === CLOCK_ROWS.length - 1) return;
    const inner = Math.max(1, w - 2);
    p.r(cx - Math.floor(inner / 2), cy - 6 + i, inner, 1, C.paper);
  });
  p.r(cx - 1, cy - 5, 3, 1, C.paper);
  p.r(cx - 1, cy + 5, 3, 1, C.paper);
  for (const [dx, dy] of [[0, -4], [4, 0], [0, 4], [-4, 0]] as const) p.px(cx + dx, cy + dy, C.ink);
  p.r(cx, cy - 3, 1, 3, C.outline);
  p.r(cx, cy, 3, 1, C.outline);
  p.px(cx, cy, C.error);
}

export function paintPinboard(p: Pen, x: number, y: number, w: number, h: number): void {
  p.box(x, y, w, h, C.woodLight);
  p.r(x + 2, y + 2, w - 4, h - 4, C.cork);
  p.r(x + 2, y + 2, w - 4, 1, C.corkDark);
  const notes: [number, number, number, number, number][] = [
    [4, 4, 8, 7, 0],
    [14, 5, 7, 6, 1],
    [23, 4, 7, 9, 3],
    [5, 13, 9, 6, 2],
    [16, 13, 6, 7, 0],
  ];
  for (const [nx, ny, nw, nh, tint] of notes) {
    if (nx + nw > w - 2 || ny + nh > h - 2) continue;
    const color = CARD_TINTS[tint] ?? C.paper;
    p.r(x + nx, y + ny, nw, nh, color);
    p.r(x + nx + 1, y + ny + 2, nw - 3, 1, mix(color, C.ink, 0.5));
    if (nh > 6) p.r(x + nx + 1, y + ny + 4, nw - 2, 1, mix(color, C.ink, 0.5));
    p.px(x + nx + Math.floor(nw / 2), y + ny, ACCENTS[0]);
  }
}

export function paintCalendar(p: Pen, x: number, y: number, accent: string): void {
  p.box(x, y, 32, 30, C.paper);
  p.r(x + 1, y + 1, 30, 6, '#8C6F8E');
  p.r(x + 1, y + 6, 30, 1, shade('#8C6F8E', -0.25));
  p.r(x + 8, y - 1, 2, 3, C.outline);
  p.r(x + 22, y - 1, 2, 3, C.outline);
  p.r(x + 11, y + 3, 10, 1, C.paper);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 7; col++) {
      const cx = x + 2 + col * 4;
      const cy = y + 9 + row * 5;
      const isToday = row === 1 && col === 3;
      const marked = (row === 2 && col === 1) || (row === 3 && col === 4) || (row === 1 && col === 5);
      p.r(cx, cy, 3, 4, isToday ? accent : marked ? '#A9C3AC' : col >= 5 ? shade(C.paperShade, -0.06) : C.paperShade);
    }
  }
}

export function paintTaskBoard(p: Pen, x: number, y: number, w: number, h: number): void {
  p.box(x, y, w, h, C.woodLight);
  p.r(x + 2, y + 2, w - 4, h - 4, '#EAE7DD');
  const colW = Math.floor((w - 4) / 3);
  const cards: number[][] = [
    [1, 3, 4],
    [2, 1],
    [2],
  ];
  cards.forEach((list, c) => {
    const cx = x + 2 + c * colW;
    if (c > 0) p.r(cx, y + 2, 1, h - 4, C.paperShade);
    p.r(cx + 3, y + 4, colW - 6, 1, C.ink);
    list.forEach((tint, i) => {
      const color = CARD_TINTS[tint] ?? C.paper;
      const cy = y + 7 + i * 6;
      if (cy + 5 > y + h - 2) return;
      p.r(cx + 2, cy, colW - 4, 5, shade(color, -0.25));
      p.r(cx + 2, cy, colW - 4, 4, color);
      p.r(cx + 3, cy + 1, colW - 7, 1, mix(color, C.ink, 0.55));
    });
  });
  // Tray with markers.
  p.r(x + 4, y + h, w - 8, 2, C.outline);
  p.r(x + 5, y + h, w - 10, 1, C.metalLight);
  p.r(x + 8, y + h - 1, 3, 1, ACCENTS[2]);
  p.r(x + 13, y + h - 1, 3, 1, ACCENTS[0]);
}

export function paintShelving(p: Pen, x: number, w: number, h: number): void {
  const top = -(BACK + h);
  const shelves = [top + 2, top + 18, top + 34, top + 50];
  const boxes: [number, number, number, number, boolean][][] = [
    [
      [3, 12, 9, 1, true],
      [17, 9, 7, 0, false],
    ],
    [
      [3, 8, 10, 0, false],
      [13, 14, 11, 1, true],
    ],
    [
      [4, 14, 10, 1, true],
      [20, 8, 12, 0, false],
    ],
  ];
  p.r(x, top, 2, h, C.outline);
  p.r(x + w - 2, top, 2, h, C.outline);
  p.r(x, top, 1, h, C.metalDark);
  p.r(x + w - 1, top, 1, h, C.metalDark);
  boxes.forEach((row, i) => {
    const shelfY = shelves[i + 1];
    if (shelfY === undefined) return;
    for (const [bx, bw, bh, tone, label] of row) {
      const color = tone === 1 ? C.cardboard : shade(C.cardboard, 0.18);
      p.box(x + bx, shelfY - bh, bw, bh + 1, color);
      p.r(x + bx + Math.floor(bw / 2), shelfY - bh + 1, 1, bh - 1, C.cardboardDark);
      p.r(x + bx + 1, shelfY - bh + 1, bw - 2, 1, shade(color, 0.2));
      if (label) p.r(x + bx + 2, shelfY - Math.floor(bh / 2), 3, 2, C.paper);
    }
  });
  for (const sy of shelves) {
    p.r(x, sy, w, 2, C.outline);
    p.r(x + 1, sy, w - 2, 1, C.metal);
  }
  // A crate on the floor under the bottom shelf.
  p.box(x + 5, -(BACK + 8), 13, 8, '#7F8F9A');
  p.r(x + 6, -(BACK + 5), 11, 1, shade('#7F8F9A', -0.2));
  p.r(x + 9, -(BACK + 7), 5, 1, C.outline);
}

export function paintChecklist(p: Pen, x: number, y: number, w: number, h: number): void {
  p.box(x, y, w, h, C.cardboard);
  p.box(x + 1, y + 2, w - 2, h - 3, C.paper, C.cardboardDark);
  p.box(x + Math.floor(w / 2) - 4, y - 2, 8, 4, C.metal);
  for (let i = 0; i < 5; i++) {
    const cy = y + 6 + i * 5;
    if (cy + 3 > y + h - 2) break;
    const checked = i < 3;
    p.r(x + 3, cy, 3, 3, C.ink);
    p.px(x + 4, cy + 1, checked ? C.plantDark : C.paper);
    p.r(x + 8, cy + 1, w - 12 - (i % 2) * 3, 1, checked ? C.paperShade : C.ink);
  }
}

export function paintCoffeeCounter(p: Pen, x: number, w: number): void {
  const top = -(BACK + 15);
  p.box(x, top + 1, w, 14, C.woodLight);
  p.r(x + Math.floor(w / 2), top + 3, 1, 11, C.woodDark);
  p.px(x + Math.floor(w / 2) - 2, top + 7, C.outline);
  p.px(x + Math.floor(w / 2) + 2, top + 7, C.outline);
  p.r(x - 1, top, w + 2, 2, C.outline);
  p.r(x, top, w, 1, C.metalLight);
  // Coffee machine.
  p.box(x + 2, top - 14, 12, 14, C.exterior);
  p.r(x + 3, top - 13, 10, 3, C.exteriorLight);
  p.px(x + 11, top - 12, C.screen);
  p.r(x + 5, top - 9, 6, 6, C.exteriorDark);
  p.r(x + 7, top - 9, 2, 2, C.metalLight);
  p.r(x + 6, top - 5, 4, 3, C.paper);
  p.r(x + 3, top - 2, 10, 1, C.metalDark);
  // Spare mugs.
  p.box(x + 16, top - 5, 4, 5, C.paper);
  p.box(x + 19, top - 5, 4, 5, '#A9C3AC');
  p.r(x + 17, top - 8, 4, 3, C.outline);
  p.r(x + 18, top - 7, 2, 2, '#D9B3A6');
}

export function paintPicture(p: Pen, x: number, y: number, w: number, h: number, kind: 'landscape' | 'certificate' | 'abstract'): void {
  p.box(x, y, w, h, C.woodDark);
  p.r(x + 2, y + 2, w - 4, h - 4, C.paper);
  const ix = x + 3;
  const iy = y + 3;
  const iw = w - 6;
  const ih = h - 6;
  if (kind === 'landscape') {
    p.r(ix, iy, iw, ih, '#C4D3DA');
    for (let cx = 0; cx < iw; cx++) {
      const hill = Math.round(ih * 0.42 + 2 * Math.sin(cx * 0.4 + 0.6));
      p.r(ix + cx, iy + ih - hill, 1, hill, '#8FA994');
    }
    p.r(ix, iy + ih - 3, iw, 3, '#C9B37A');
    p.r(ix + iw - 6, iy + 2, 3, 3, '#F1E3BF');
  } else if (kind === 'certificate') {
    p.r(ix + 1, iy + 1, iw - 2, 1, C.ink);
    p.r(ix + 2, iy + 3, iw - 4, 1, C.paperShade);
    p.r(ix + 2, iy + 5, iw - 4, 1, C.paperShade);
    p.r(ix + iw - 4, iy + ih - 3, 3, 3, C.brass);
  } else {
    p.r(ix, iy, iw, ih, '#D9CDB4');
    p.r(ix + 1, iy + 1, Math.floor(iw / 2), ih - 3, '#8C6F8E');
    p.r(ix + Math.floor(iw / 2), iy + 3, Math.floor(iw / 2) - 1, ih - 4, '#5E7B6B');
    p.r(ix + 2, iy + ih - 3, iw - 5, 2, '#C2A25A');
  }
}

export function paintFloorLamp(p: Pen, x: number): void {
  const y = -BACK;
  p.r(x + 1, y - 1, 7, 1, C.outline);
  p.r(x + 4, y - 36, 1, 35, C.outline);
  paintShade(p, x - 1, y - 45, 11, 10, C.cream);
}

/** A small writing table with a typewriter, the studio's second desk. */
export function paintTypingTable(p: Pen, x: number, w: number): void {
  const top = -(BACK + 14);
  p.r(x + 2, top + 2, 2, 12, C.outline);
  p.r(x + w - 4, top + 2, 2, 12, C.outline);
  p.r(x + 3, top + 8, w - 6, 1, C.woodDark);
  p.box(x, top, w, 3, C.woodLight);
  // Typewriter with a sheet in the roller.
  p.box(x + 5, top - 10, 8, 8, C.paper);
  p.r(x + 7, top - 8, 4, 1, C.ink);
  p.r(x + 7, top - 6, 3, 1, C.ink);
  p.box(x + 3, top - 5, 12, 6, C.exterior);
  p.r(x + 4, top - 4, 10, 1, C.exteriorLight);
  p.r(x + 5, top - 2, 8, 1, C.metalLight);
  // Pen pot and paper.
  p.r(x + w - 8, top - 7, 1, 3, ACCENTS[0]);
  p.r(x + w - 6, top - 8, 1, 4, ACCENTS[2]);
  p.box(x + w - 9, top - 4, 5, 5, C.metal);
}

export function paintWallShelf(p: Pen, x: number, y: number, w: number): void {
  const books: [number, number, number][] = [
    [2, 7, 0],
    [4, 9, 2],
    [7, 6, 3],
    [9, 8, 4],
    [12, 7, 1],
  ];
  for (const [bx, bh, tint] of books) {
    const color = ACCENTS[tint] ?? ACCENTS[0];
    p.r(x + bx, y - bh, bx === 4 ? 3 : 2, bh, color);
    p.r(x + bx, y - bh, 1, bh, shade(color, -0.2));
  }
  p.r(x + w - 8, y - 6, 4, 4, C.plantDark);
  p.r(x + w - 9, y - 5, 3, 3, C.plant);
  p.r(x + w - 5, y - 7, 2, 3, C.plant);
  p.r(x + w - 8, y - 3, 4, 3, C.pot);
  p.r(x, y, w, 2, C.outline);
  p.r(x + 1, y, w - 2, 1, C.woodLight);
  p.px(x + 3, y + 2, C.outline);
  p.px(x + w - 4, y + 2, C.outline);
}

export function paintSideboard(p: Pen, x: number, w: number): void {
  const top = -(BACK + 14);
  p.box(x, top, w, 14, C.wood);
  p.r(x - 1, top - 1, w + 2, 2, C.outline);
  p.r(x, top - 1, w, 1, C.woodLight);
  const third = Math.floor(w / 3);
  p.r(x + third, top + 2, 1, 11, C.woodDark);
  p.r(x + 2 * third, top + 2, 1, 11, C.woodDark);
  for (const hx of [x + third - 3, x + third + 2, x + 2 * third + 2]) p.r(hx, top + 6, 1, 2, C.brass);
  p.r(x + 2, -(BACK + 1), 2, 1, C.outline);
  p.r(x + w - 4, -(BACK + 1), 2, 1, C.outline);
  // Binders and a plant on top.
  const binders = [ACCENTS[2], ACCENTS[1], ACCENTS[5], ACCENTS[4]];
  binders.forEach((color, i) => {
    p.box(x + 3 + i * 4, top - 10, 5, 10, color);
    p.r(x + 5 + i * 4, top - 7, 1, 2, C.paper);
  });
}

export function paintNoticeBoard(p: Pen, x: number, y: number, w: number, h: number): void {
  p.box(x, y, w, h, C.woodLight);
  p.r(x + 2, y + 2, w - 4, h - 4, '#DDE3D6');
  p.r(x + 4, y + 4, 7, 9, C.paper);
  p.r(x + 5, y + 6, 5, 1, C.ink);
  p.r(x + 5, y + 8, 4, 1, C.paperShade);
  p.r(x + 5, y + 10, 5, 1, C.paperShade);
  p.r(x + 13, y + 5, 5, 5, CARD_TINTS[1]);
  p.r(x + 12, y + 12, 6, 5, CARD_TINTS[2]);
  p.px(x + 7, y + 4, ACCENTS[0]);
  p.px(x + 15, y + 5, ACCENTS[2]);
}

export function paintUmbrellaStand(p: Pen, x: number): void {
  const y = -BACK;
  p.r(x + 2, y - 15, 1, 8, ACCENTS[0]);
  p.r(x + 1, y - 16, 2, 1, ACCENTS[0]);
  p.r(x + 5, y - 13, 1, 6, ACCENTS[2]);
  p.r(x + 5, y - 14, 2, 1, ACCENTS[2]);
  p.box(x, y - 8, 8, 8, C.metalDark);
  p.r(x + 1, y - 7, 6, 1, C.metal);
}
