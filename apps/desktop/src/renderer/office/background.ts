import type { RoomId } from '@deskfolk/core/contracts';
import {
  BACK,
  DESK_STYLES,
  ON_DESK,
  paintBench,
  paintBookshelf,
  paintCalendar,
  paintChair,
  paintChecklist,
  paintClock,
  paintCoffeeCounter,
  paintDesk,
  paintDeskLamp,
  paintFilingCabinet,
  paintFloorLamp,
  paintInboxTrays,
  paintKeyboard,
  paintLaptop,
  paintMonitor,
  paintMug,
  paintNoticeBoard,
  paintPaperStack,
  paintPenCup,
  paintPicture,
  paintPinboard,
  paintPlant,
  paintShelving,
  paintSideboard,
  paintTaskBoard,
  paintTray,
  paintTypingTable,
  paintWallShelf,
  paintWindow,
} from './furniture.ts';
import type { DeskStyle } from './furniture.ts';
import {
  BUILDING,
  DESK_TOP,
  DOORS,
  FLOOR_DEPTH,
  FLOORS,
  HALL,
  LOGICAL_H,
  LOGICAL_W,
  OWNER_DESK,
  ROOMS,
  SLAB,
  STAIR_FOREGROUND,
  STAIRS,
} from './layout.ts';
import type { Point, Rect, RoomLayout } from './layout.ts';
import { C, HALL_WALL, ROOM_WALL, SKY, WAINSCOT, mix, shade } from './palette.ts';
import type { PartOfDay, SkyPalette } from './palette.ts';
import { Pen } from './sprites.ts';
import type { Ctx2D } from './sprites.ts';

/**
 * Paints the static part of the office: sky, building shell, rooms, stair and
 * furniture. It is rendered once to an offscreen canvas and reused until the
 * part of day or the accent colour changes.
 */

export interface BackgroundOptions {
  partOfDay: PartOfDay;
  accent: string;
}

/** A desk that characters can be behind. Painted into the background and again over anyone seated at it. */
export interface DeskPiece {
  id: string;
  rect: Rect;
  /** Paints the desk and everything standing on it, with a pen in scene coordinates. */
  paint: (pen: Pen) => void;
}

function paintSky(p: Pen, sky: SkyPalette, part: PartOfDay): void {
  const horizon = BUILDING.ground;
  const bandH = horizon / sky.bands.length;
  sky.bands.forEach((color, i) => p.r(0, Math.round(i * bandH), LOGICAL_W, Math.round((i + 1) * bandH) - Math.round(i * bandH), color));
  if (sky.cloud) {
    for (const [cx, cy, w] of [[52, 6, 22], [262, 3, 16], [404, 8, 20]] as const) {
      p.r(cx, cy + 2, w, 3, sky.cloud);
      p.r(cx + 4, cy, w - 10, 2, sky.cloud);
    }
  }
  if (sky.sun) {
    const [sx, sy] = part === 'morning' ? [438, 5] : [30, 9];
    p.r(sx + 1, sy, 5, 7, sky.sun);
    p.r(sx, sy + 1, 7, 5, sky.sun);
  }
  for (let x = 0; x < LOGICAL_W; x++) {
    const far = Math.round(22 + 5 * Math.sin(x * 0.045 + 1) + 2 * Math.sin(x * 0.13));
    const near = Math.round(11 + 3 * Math.sin(x * 0.08 + 2.4));
    p.r(x, horizon - far, 1, far, sky.hillFar);
    p.r(x, horizon - near, 1, near, sky.hillNear);
  }
}

function paintGround(p: Pen): void {
  const y = BUILDING.ground;
  p.r(0, y, LOGICAL_W, 5, C.pavement);
  p.r(0, y, LOGICAL_W, 1, C.pavementDark);
  for (let x = 14; x < LOGICAL_W; x += 34) p.r(x, y + 1, 1, 4, C.pavementDark);
  p.r(0, y + 5, LOGICAL_W, LOGICAL_H - y - 5, C.grass);
  p.r(0, y + 5, LOGICAL_W, 1, C.grassDark);
  for (let x = 5; x < LOGICAL_W; x += 13) {
    const dy = (x * 7) % 9;
    p.r(x, y + 8 + dy, 2, 1, C.grassDark);
    p.px(x + 1, y + 7 + dy, C.grassDark);
  }
}

function paintBuildingShell(p: Pen): void {
  const { left, right, roofTop, ground } = BUILDING;
  p.box(left, roofTop + 6, right - left, ground - roofTop - 6, C.exterior);
  // Flat roof with a coping.
  p.box(left - 4, roofTop, right - left + 8, 8, C.exterior);
  p.r(left - 3, roofTop + 1, right - left + 6, 1, C.exteriorLight);
  p.r(left - 3, roofTop + 6, right - left + 6, 1, C.exteriorDark);
  // Stair head on the roof, above the hall.
  p.box(HALL.x + 4, roofTop - 12, HALL.w - 8, 13, C.exteriorLight);
  p.box(HALL.x + 2, roofTop - 14, HALL.w - 4, 4, C.exterior);
  p.box(HALL.x + 20, roofTop - 8, 9, 6, C.screenOff);
  p.px(HALL.x + 22, roofTop - 6, C.softLine);
  // Roof planter.
  p.r(40, roofTop - 6, 7, 3, C.plantDark);
  p.r(45, roofTop - 8, 8, 5, C.plant);
  p.r(52, roofTop - 6, 9, 3, C.plantDark);
  p.r(47, roofTop - 9, 3, 2, C.plantLight);
  p.box(38, roofTop - 4, 26, 5, C.pot);
  // Vent unit and mast.
  p.box(388, roofTop - 9, 20, 10, C.metal);
  p.r(390, roofTop - 7, 16, 1, C.metalDark);
  p.r(390, roofTop - 5, 16, 1, C.metalDark);
  p.r(390, roofTop - 3, 16, 1, C.metalDark);
  p.r(432, roofTop - 16, 1, 16, C.outline);
  p.r(429, roofTop - 14, 7, 1, C.outline);
  p.r(430, roofTop - 11, 5, 1, C.outline);
  // Foundation line.
  p.r(left + 1, ground - 2, right - left - 2, 1, C.exteriorDark);
}

function paintFloorboards(p: Pen, x: number, floorY: number, w: number): void {
  const y = floorY - FLOOR_DEPTH;
  const seam = mix(C.floor, C.floorDark, 0.55);
  p.r(x, y, w, FLOOR_DEPTH, C.floor);
  p.r(x, y, w, 1, C.floorDark);
  p.r(x, y + 4, w, 1, seam);
  p.r(x, y + 7, w, 1, seam);
  p.r(x, floorY - 1, w, 1, C.floorLight);
  // Board ends, staggered by row, placed on a building-wide grid so neighbouring rooms line up.
  for (let gx = Math.ceil(x / 22) * 22; gx < x + w; gx += 22) p.r(gx, y + 1, 1, 3, seam);
  for (let gx = Math.ceil((x - 11) / 22) * 22 + 11; gx < x + w; gx += 22) if (gx >= x) p.r(gx, y + 5, 1, 2, seam);
  for (let gx = Math.ceil((x - 5) / 22) * 22 + 5; gx < x + w; gx += 22) if (gx >= x) p.r(gx, y + 8, 1, 1, seam);
}

function paintRoomShell(p: Pen, room: Rect, floorY: number, wall: string, wainscot: boolean): void {
  const wallBottom = floorY - FLOOR_DEPTH;
  p.r(room.x, room.y, room.w, wallBottom - room.y, wall);
  p.r(room.x, room.y, room.w, 2, shade(wall, -0.14));
  p.r(room.x, room.y + 2, room.w, 1, shade(wall, -0.05));
  if (wainscot) {
    const top = wallBottom - 30;
    p.r(room.x, top, room.w, 30, WAINSCOT);
    p.r(room.x, top, room.w, 1, shade(WAINSCOT, 0.25));
    p.r(room.x, top + 1, room.w, 1, shade(WAINSCOT, -0.3));
    for (let x = room.x + 3; x < room.x + room.w - 6; x += 15) {
      p.r(x, top + 5, 11, 1, shade(WAINSCOT, -0.2));
      p.r(x, top + 5, 1, 20, shade(WAINSCOT, -0.2));
      p.r(x + 10, top + 5, 1, 20, shade(WAINSCOT, 0.14));
      p.r(x, top + 24, 11, 1, shade(WAINSCOT, 0.14));
    }
  }
  p.r(room.x, wallBottom - 3, room.w, 3, wainscot ? shade(WAINSCOT, -0.3) : shade(wall, -0.3));
  p.r(room.x, wallBottom - 3, room.w, 1, wainscot ? shade(WAINSCOT, -0.1) : shade(wall, -0.16));
  paintFloorboards(p, room.x, floorY, room.w);
}

/** The two spaces a dividing wall separates, left then right, so a doorway can borrow their colours. */
function wallColorsAt(door: { rect: Rect; floor: 'upper' | 'lower' }): [string, string] {
  const sides = Object.values(ROOMS).filter((r) => r.floor === door.floor);
  const left = sides.find((r) => r.rect.x + r.rect.w === door.rect.x);
  const right = sides.find((r) => r.rect.x === door.rect.x + door.rect.w);
  return [left ? ROOM_WALL[left.id] : HALL_WALL, right ? ROOM_WALL[right.id] : HALL_WALL];
}

function paintDoorways(p: Pen): void {
  for (const door of DOORS) {
    const { x, y, w, h } = door.rect;
    const floorY = y + h;
    const [left, right] = wallColorsAt(door);
    // An open archway: the passage is in shadow, the floorboards run straight through.
    p.r(x, y, w, h - FLOOR_DEPTH, shade(mix(left, right, 0.5), -0.36));
    p.r(x, y, w, 3, shade(mix(left, right, 0.5), -0.5));
    paintFloorboards(p, x, floorY, w);
    p.r(x, floorY - FLOOR_DEPTH, 1, FLOOR_DEPTH - 1, C.floorDark);
    p.r(x + w - 1, floorY - FLOOR_DEPTH, 1, FLOOR_DEPTH - 1, C.floorDark);
    // Timber frame on the faces of the wall.
    p.r(x - 2, y - 3, w + 4, 3, C.outline);
    p.r(x - 1, y - 2, w + 2, 1, C.woodLight);
    p.r(x - 2, y, 2, h - FLOOR_DEPTH, C.outline);
    p.r(x - 1, y, 1, h - FLOOR_DEPTH, C.wood);
    p.r(x + w, y, 2, h - FLOOR_DEPTH, C.outline);
    p.r(x + w, y, 1, h - FLOOR_DEPTH, C.wood);
  }
}

function flightStep(from: Point, to: Point, steps: number, i: number): { x0: number; x1: number; treadY: number } {
  const run = (to.x - from.x) / steps;
  const a = from.x + run * i;
  const b = from.x + run * (i + 1);
  const rise = (from.y - to.y) / steps;
  return { x0: Math.round(Math.min(a, b)), x1: Math.round(Math.max(a, b)), treadY: Math.round(from.y - 1 - rise * i) };
}

const STRINGER = 11;

/**
 * One flight seen from the side. `closedTo` fills the space under it down to a
 * floor (a panelled spandrel); without it the flight is a thick open stringer.
 */
function paintFlight(p: Pen, from: Point, to: Point, steps: number, closedTo: number | null): void {
  const dir = to.x > from.x ? 1 : -1;
  const each = (fn: (s: { x0: number; x1: number; treadY: number }, i: number) => void): void => {
    for (let i = 0; i < steps; i++) fn(flightStep(from, to, steps, i), i);
  };
  const bottom = (treadY: number): number => closedTo ?? treadY + STRINGER;

  // Silhouette, then the timber.
  each(({ x0, x1, treadY }) => p.r(x0 - 1, treadY - 1, x1 - x0 + 2, bottom(treadY) - treadY + 2, C.outline));
  each(({ x0, x1, treadY }, i) => {
    const w = x1 - x0;
    p.r(x0, treadY, w, bottom(treadY) - treadY, i % 2 === 0 ? C.wood : shade(C.wood, -0.06));
    p.r(x0, treadY, w, 1, C.woodPale);
    p.r(x0, treadY + 1, w, 1, C.woodLight);
    p.r(dir > 0 ? x0 : x1 - 1, treadY + 2, 1, 3, C.woodDark);
  });
  // A closed flight's first tread is level with the floor, so its newel stands at the first visible step.
  const first = flightStep(from, to, steps, closedTo !== null ? 1 : 0);
  const last = flightStep(from, to, steps, steps - 1);
  for (const x of [dir > 0 ? first.x0 - 2 : first.x1 - 1, dir > 0 ? last.x1 - 1 : last.x0 - 2]) {
    const top = (x === (dir > 0 ? first.x0 - 2 : first.x1 - 1) ? first.treadY : last.treadY) - 18;
    p.r(x, top, 3, 18, C.outline);
    p.r(x + 1, top + 1, 1, 16, C.wood);
  }
}

function paintUpperHallFloor(p: Pen): void {
  const floorY = FLOORS.upper.floor;
  paintFloorboards(p, HALL.x, floorY, HALL.w);
  p.r(HALL.x, floorY, HALL.w, SLAB, C.exterior);
}

/**
 * Everything in the upper hall that stands in front of the stair: the floor
 * around and in front of the opening, the slab edge, and the balustrade along
 * the opening. Painted into the background and again over anyone on the stair.
 */
export function paintStairForeground(p: Pen): void {
  for (const fg of STAIR_FOREGROUND) p.clipped(fg.x, fg.y, fg.w, fg.h, () => paintUpperHallFloor(p));
  const o = STAIRS.opening;
  const x0 = o.x + 13;
  const x1 = o.x + o.w;
  const base = o.y + o.h;
  const railY = base - 14;
  for (let x = x0 + 3; x < x1 - 1; x += 3) p.r(x, railY + 2, 1, 12, C.woodDark);
  p.r(x0, railY, x1 - x0, 2, C.outline);
  p.r(x0, railY, x1 - x0, 1, C.woodLight);
  p.r(x0 - 1, railY - 2, 3, 16, C.outline);
  p.r(x0, railY - 1, 1, 14, C.wood);
  p.r(x1 - 1, railY - 2, 3, 16, C.outline);
  p.r(x1, railY - 1, 1, 14, C.wood);
}

export const STAIR_FOREGROUND_RECT: Rect = {
  x: HALL.x,
  y: STAIRS.opening.y - 12,
  w: HALL.w,
  h: 12 + FLOOR_DEPTH + SLAB,
};

function paintHall(p: Pen, sky: SkyPalette): void {
  const upper = FLOORS.upper;
  const lower = FLOORS.lower;
  const lowerBack = lower.floor - FLOOR_DEPTH;
  // One tall wall behind both hall levels.
  p.r(HALL.x, upper.ceiling, HALL.w, lowerBack - upper.ceiling, HALL_WALL);
  p.r(HALL.x, upper.ceiling, HALL.w, 2, shade(HALL_WALL, -0.14));
  p.r(HALL.x, upper.floor - FLOOR_DEPTH - 3, HALL.w, 3, shade(HALL_WALL, -0.3));
  p.r(HALL.x, lower.ceiling, HALL.w, 2, shade(HALL_WALL, -0.14));
  p.r(HALL.x, lowerBack - 3, HALL.w, 3, shade(HALL_WALL, -0.3));
  paintFloorboards(p, HALL.x, lower.floor, HALL.w);

  // Upper hall: a window and a plant.
  paintWindow(p, HALL.x + 22, upper.ceiling + 18, 20, 24, sky, 4);
  paintPlant(p.at(HALL.x, upper.floor), 42, BACK, 'tall');
  // Lower hall: a small picture on the wall between the flights.
  paintPicture(p, HALL.x + 5, lower.ceiling + 18, 16, 14, 'abstract');

  // Lower flight with a panelled side, the half landing, and a cupboard under it.
  const { landingRect, foot, landing, stepsPerFlight } = STAIRS;
  const hallRight = HALL.x + HALL.w;
  p.box(landing.x - 2, landingRect.y + 1, hallRight - landing.x + 2, lowerBack - landingRect.y, C.wood);
  paintFlight(p, foot, landing, stepsPerFlight, lowerBack + 1);
  for (let x = foot.x + 9; x < landing.x - 2; x += 8) {
    const t = (x - foot.x) / (landing.x - foot.x);
    const top = Math.round(foot.y - t * (foot.y - landing.y)) + 7;
    if (lowerBack - top > 5) p.r(x, top, 1, lowerBack - top - 2, shade(C.wood, -0.16));
  }
  p.box(landingRect.x, landingRect.y + 1, landingRect.w, 4, C.woodLight);
  p.r(landingRect.x + 1, landingRect.y + 2, landingRect.w - 2, 1, C.woodPale);
  p.box(landing.x - 1, landingRect.y + 12, hallRight - landing.x - 1, lowerBack - landingRect.y - 14, shade(C.wood, -0.14));
  p.px(landing.x + 1, landingRect.y + 30, C.brass);

  // Upper hall floor with the stair opening, the upper flight coming up through it, then what stands in front.
  paintUpperHallFloor(p);
  const o = STAIRS.opening;
  p.r(o.x, o.y, o.w, o.h, mix(C.woodDark, C.outline, 0.6));
  p.r(o.x, o.y, o.w, 1, C.outline);
  p.clipped(HALL.x, o.y + 1, HALL.w, landingRect.y - o.y, () =>
    paintFlight(p, { x: landing.x - 2, y: landing.y }, STAIRS.top, stepsPerFlight, null),
  );
  paintStairForeground(p);
}

interface RoomPaint {
  back: (p: Pen, sky: SkyPalette, opts: BackgroundOptions) => void;
  /** Painted after the desk: things that stand in front of the back wall but are never in front of people. */
  desk: (p: Pen, opts: BackgroundOptions) => void;
  style: DeskStyle;
  chair: string | null;
}

const CHAIR = '#6F8F8C';

const ROOM_PAINT: Record<RoomId, RoomPaint> = {
  intake: {
    style: DESK_STYLES.counter,
    chair: CHAIR,
    back: (p, sky) => {
      paintWindow(p, 8, -88, 24, 28, sky, 1);
      paintBench(p, 4, 27);
      paintPlant(p, 31, BACK, 'tall');
      paintClock(p, 64, -78);
      paintNoticeBoard(p, 98, -90, 22, 22);
    },
    desk: (p) => {
      paintInboxTrays(p, 45);
      paintKeyboard(p, 61);
      paintMonitor(p, 80);
    },
  },
  research: {
    style: DESK_STYLES.desk,
    chair: CHAIR,
    back: (p, sky) => {
      paintBookshelf(p, 5, 27, 64, 11);
      paintBookshelf(p, 32, 27, 64, 29);
      paintWindow(p, 70, -90, 26, 26, sky, 2);
      paintFilingCabinet(p, 110);
      paintPaperStack(p, 112, -(BACK + 27), 9, 4);
      paintPicture(p, 106, -78, 16, 14, 'certificate');
    },
    desk: (p) => {
      paintPaperStack(p, 64, ON_DESK, 8, 5);
      paintKeyboard(p, 74);
      paintMonitor(p, 86, 10);
      paintMonitor(p, 96, 10);
    },
  },
  writing: {
    style: DESK_STYLES.desk,
    chair: CHAIR,
    back: (p, sky) => {
      paintPinboard(p, 5, -88, 36, 24);
      paintTypingTable(p, 6, 30);
      paintWindow(p, 58, -90, 26, 26, sky, 3);
      paintWallShelf(p, 98, -64, 22);
      paintFloorLamp(p, 108);
    },
    desk: (p) => {
      paintDeskLamp(p, 53, C.cream);
      paintPaperStack(p, 60, ON_DESK, 6, 2);
      paintLaptop(p, 83);
      paintMug(p, 76, '#D9B3A6');
    },
  },
  review: {
    style: DESK_STYLES.side,
    chair: CHAIR,
    back: (p, sky, opts) => {
      paintPicture(p, 18, -90, 30, 22, 'landscape');
      paintPicture(p, 60, -86, 14, 16, 'certificate');
      paintWindow(p, 90, -88, 24, 24, sky, 5);
      // The owner's own chair and executive desk.
      paintChair(p, OWNER_DESK.seatX - ROOMS.review.rect.x, '#9A6F55', true);
      paintOwnerDesk(p, opts);
    },
    desk: (p) => {
      paintPaperStack(p, 88, ON_DESK, 7, 4);
      paintPenCup(p, 110);
    },
  },
  followup: {
    style: DESK_STYLES.desk,
    chair: CHAIR,
    back: (p, _sky, opts) => {
      paintCalendar(p, 9, -89, opts.accent);
      paintSideboard(p, 8, 34);
      paintTaskBoard(p, 50, -89, 46, 28);
      paintClock(p, 111, -80);
      paintPlant(p, 113, BACK, 'small');
    },
    desk: (p) => {
      paintMug(p, 59, '#A9C3AC');
      paintKeyboard(p, 69);
      paintMonitor(p, 85);
    },
  },
  operations: {
    style: DESK_STYLES.bench,
    chair: null,
    back: (p, sky) => {
      paintChecklist(p, 8, -86, 22, 32);
      paintCoffeeCounter(p, 5, 26);
      paintWindow(p, 46, -90, 26, 26, sky, 6);
      paintShelving(p, 92, 31, 66);
    },
    desk: (p) => {
      p.box(42, ON_DESK - 7, 10, 7, C.cardboard);
      p.r(46, ON_DESK - 6, 1, 5, C.cardboardDark);
      p.r(44, ON_DESK - 4, 3, 2, C.paper);
      paintKeyboard(p, 54);
      paintMonitor(p, 69);
    },
  },
};

function paintOwnerDesk(p: Pen, opts: BackgroundOptions): void {
  const x0 = ROOMS.review.rect.x;
  paintDesk(p, OWNER_DESK.deskX - x0, OWNER_DESK.deskW, DESK_STYLES.executive);
  paintDeskLamp(p, OWNER_DESK.lampX - x0, opts.accent);
  paintTray(p, OWNER_DESK.tray.x - x0, OWNER_DESK.tray.w);
  // A closed notebook and a nameplate.
  p.r(21, ON_DESK - 2, 8, 2, C.outline);
  p.r(22, ON_DESK - 2, 6, 1, '#7A6A8C');
  p.box(36, ON_DESK - 3, 7, 4, C.brass);
}

function deskRect(deskX: number, deskW: number, floorY: number): Rect {
  return { x: deskX - 3, y: floorY - DESK_TOP - 14, w: deskW + 6, h: DESK_TOP + 14 - 2 };
}

function localPen(pen: Pen, room: RoomLayout): Pen {
  return pen.at(room.rect.x, room.floorY);
}

/** The desks that people sit behind, as separately paintable pieces. */
export function deskPieces(opts: BackgroundOptions): DeskPiece[] {
  const pieces: DeskPiece[] = Object.values(ROOMS).map((room) => {
    const paint = ROOM_PAINT[room.id];
    return {
      id: room.id,
      rect: deskRect(room.station.deskX, room.station.deskW, room.floorY),
      paint: (pen: Pen) => {
        const p = localPen(pen, room);
        paintDesk(p, room.station.deskX - room.rect.x, room.station.deskW, paint.style);
        paint.desk(p, opts);
      },
    };
  });
  pieces.push({
    id: 'owner',
    rect: deskRect(OWNER_DESK.deskX, OWNER_DESK.deskW, FLOORS.lower.floor),
    paint: (pen: Pen) => paintOwnerDesk(localPen(pen, ROOMS.review), opts),
  });
  return pieces;
}

function paintShrub(p: Pen, x: number, w: number, h: number): void {
  const g = BUILDING.ground;
  p.softBox(x, g - h + 2, w, h, C.plantDark);
  p.softBox(x + 2, g - h, w - 5, h - 2, C.plant);
  p.r(x + 4, g - h + 2, 2, 2, C.plantLight);
  p.r(x + w - 5, g - h + 5, 2, 1, C.plantLight);
}

function paintExteriorForeground(p: Pen): void {
  paintShrub(p, -4, 13, 11);
  paintShrub(p, 6, 10, 7);
  paintShrub(p, 465, 12, 9);
  paintShrub(p, 472, 11, 13);
}

/** Paint the whole static scene at logical size. */
export function paintBackground(ctx: Ctx2D, opts: BackgroundOptions): void {
  const p = new Pen(ctx);
  const sky = SKY[opts.partOfDay];
  paintSky(p, sky, opts.partOfDay);
  paintGround(p);
  paintBuildingShell(p);

  for (const room of Object.values(ROOMS)) {
    const paint = ROOM_PAINT[room.id];
    paintRoomShell(p, room.rect, room.floorY, ROOM_WALL[room.id], room.id === 'review');
    const local = localPen(p, room);
    p.clipped(room.rect.x, room.rect.y, room.rect.w, room.rect.h, () => {
      paint.back(local, sky, opts);
      if (paint.chair) paintChair(local, room.station.seatX - room.rect.x, paint.chair);
      paintDesk(local, room.station.deskX - room.rect.x, room.station.deskW, paint.style);
      paint.desk(local, opts);
    });
  }

  paintHall(p, sky);
  paintDoorways(p);
  paintExteriorForeground(p);
}
