import type { RoomId } from '@deskfolk/core/contracts';

/**
 * Geometry of the office, in logical pixels (480 x 270). Pure data: the
 * background painter, the navigation graph and the DOM overlay all read from
 * here, so hit targets, walk paths and pictures can never drift apart.
 *
 * The building is a side-on cutaway: two floors, a stair hall between the
 * first and second column, three rooms per floor.
 */

export const LOGICAL_W = 480;
export const LOGICAL_H = 270;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export type FloorId = 'upper' | 'lower';

/** Visible depth of a floor: the strip of floorboards between back wall and front edge. */
export const FLOOR_DEPTH = 10;
/** Characters walk this far above the front edge of a floor. */
export const WALK_INSET = 3;
/** Seated characters stand this far above the front edge, behind their desks. */
export const SEAT_INSET = 8;
/** Desk tops sit this far above the floor's front edge. */
export const DESK_TOP = 14;

export const BUILDING = { left: 10, right: 470, roofTop: 20, ground: 252 } as const;
export const OUTER_WALL = 4;
export const INNER_WALL = 6;
export const SLAB = 6;
export const DOOR_HEIGHT = 36;

export const FLOORS: Record<FloorId, { ceiling: number; floor: number }> = {
  upper: { ceiling: 28, floor: 134 },
  lower: { ceiling: 140, floor: 246 },
};

export const HALL: Rect = { x: 146, y: 28, w: 56, h: 218 };
const COLUMN_X = [14, 208, 340] as const;
export const ROOM_W = 126;

/** Left edges of the three dividing walls (each INNER_WALL wide). */
export const WALL_X = [140, 202, 334] as const;

export interface Workstation {
  /** Left edge and width of the desk, absolute. */
  deskX: number;
  deskW: number;
  /** Where the assistant sits (feet x), behind the desk. */
  seatX: number;
  /** Where the assistant stands while queued, beside the desk on the walk line. */
  waitX: number;
  /** Which way the assistant looks while seated (toward the screen or the work). */
  look: 1 | -1;
  /** Interior of the screen that glows while the assistant is working, if the desk has one. */
  screens: Rect[];
}

export interface RoomLayout {
  id: RoomId;
  floor: FloorId;
  /** 0, 1, 2 from left to right. */
  col: 0 | 1 | 2;
  /** Interior rectangle from ceiling to the front edge of the floor. */
  rect: Rect;
  floorY: number;
  station: Workstation;
  /** Where the owner stands when visiting (feet x). */
  standX: number;
}

function monitorScreen(x: number, floorY: number, w = 11): Rect {
  return { x: x + 1, y: floorY - 22, w: w - 2, h: 6 };
}

function room(
  id: RoomId,
  floor: FloorId,
  col: 0 | 1 | 2,
  spec: { deskX: number; deskW: number; seatX: number; waitX: number; standX: number; look: 1 | -1; monitors: { x: number; w?: number }[] },
): RoomLayout {
  const x0 = COLUMN_X[col];
  const { ceiling, floor: floorY } = FLOORS[floor];
  return {
    id,
    floor,
    col,
    rect: { x: x0, y: ceiling, w: ROOM_W, h: floorY - ceiling },
    floorY,
    standX: x0 + spec.standX,
    station: {
      deskX: x0 + spec.deskX,
      deskW: spec.deskW,
      seatX: x0 + spec.seatX,
      waitX: x0 + spec.waitX,
      look: spec.look,
      screens: spec.monitors.map((m) => monitorScreen(x0 + m.x, floorY, m.w)),
    },
  };
}

export const ROOMS: Record<RoomId, RoomLayout> = {
  intake: room('intake', 'upper', 0, { deskX: 42, deskW: 54, seatX: 64, waitX: 103, standX: 117, look: 1, monitors: [{ x: 80 }] }),
  research: room('research', 'upper', 1, {
    deskX: 62,
    deskW: 46,
    seatX: 77,
    waitX: 54,
    standX: 22,
    look: 1,
    monitors: [
      { x: 86, w: 10 },
      { x: 96, w: 10 },
    ],
  }),
  writing: room('writing', 'upper', 2, { deskX: 50, deskW: 48, seatX: 70, waitX: 42, standX: 20, look: 1, monitors: [{ x: 83 }] }),
  review: room('review', 'lower', 0, { deskX: 86, deskW: 31, seatX: 100, waitX: 78, standX: 68, look: -1, monitors: [] }),
  followup: room('followup', 'lower', 1, { deskX: 56, deskW: 44, seatX: 73, waitX: 108, standX: 26, look: 1, monitors: [{ x: 85 }] }),
  operations: room('operations', 'lower', 2, { deskX: 40, deskW: 44, seatX: 58, waitX: 91, standX: 20, look: 1, monitors: [{ x: 69 }] }),
};

export const ROOM_ORDER: readonly RoomId[] = ['intake', 'research', 'writing', 'review', 'followup', 'operations'];

/** Rooms as rows (upper, lower) and columns, for spatial keyboard movement. */
export const ROOM_GRID: readonly (readonly RoomId[])[] = [
  ['intake', 'research', 'writing'],
  ['review', 'followup', 'operations'],
];

/** The owner's executive desk in the review room. */
export const OWNER_DESK = {
  deskX: COLUMN_X[0] + 8,
  deskW: 54,
  seatX: COLUMN_X[0] + 33,
  /** Document tray on the desk; papers appear here when something needs the owner. */
  tray: { x: COLUMN_X[0] + 45, y: FLOORS.lower.floor - 17, w: 14, h: 4 } satisfies Rect,
  lampX: COLUMN_X[0] + 11,
} as const;

export interface DoorLayout {
  id: string;
  floor: FloorId;
  /** The gap in the wall. */
  rect: Rect;
  /** Where a character's feet pass through. */
  x: number;
}

export const DOORS: readonly DoorLayout[] = (['upper', 'lower'] as const).flatMap((floor) =>
  WALL_X.map((wx, i) => ({
    id: `door:${floor}:${i}`,
    floor,
    rect: { x: wx, y: FLOORS[floor].floor - DOOR_HEIGHT, w: INNER_WALL, h: DOOR_HEIGHT },
    x: wx + INNER_WALL / 2,
  })),
);

/**
 * A dog-leg stair at the back of the hall: up to the right to a half landing,
 * then up to the left, arriving through an opening in the upper hall floor.
 */
export const STAIRS = {
  foot: { x: 155, y: FLOORS.lower.floor - SEAT_INSET } satisfies Point,
  landing: { x: 193, y: 182 } satisfies Point,
  top: { x: 157, y: FLOORS.upper.floor - SEAT_INSET } satisfies Point,
  stepsPerFlight: 14,
  /** Opening in the upper hall floor that the stair comes up through. */
  opening: { x: 151, y: FLOORS.upper.floor - FLOOR_DEPTH, w: 30, h: 7 } satisfies Rect,
  landingRect: { x: 187, y: 182, w: 15, h: 4 } satisfies Rect,
} as const;

/** Where characters stand in the hall, on each floor's walk line, beside the stair. */
export const HALL_STAND_X = 152;

/**
 * Parts of the upper hall floor that sit in front of the stair. A character on
 * the stair is drawn first and these (plus the balustrade) are painted back
 * over it, so it appears to come up through the opening rather than through
 * the floor.
 */
export const STAIR_FOREGROUND: readonly Rect[] = [
  { x: HALL.x, y: FLOORS.upper.floor - 3, w: HALL.w, h: 3 + SLAB },
  { x: HALL.x, y: STAIRS.opening.y, w: STAIRS.opening.x - HALL.x, h: FLOOR_DEPTH - 3 },
  {
    x: STAIRS.opening.x + STAIRS.opening.w,
    y: STAIRS.opening.y,
    w: HALL.x + HALL.w - (STAIRS.opening.x + STAIRS.opening.w),
    h: FLOOR_DEPTH - 3,
  },
];

export function walkY(floor: FloorId): number {
  return FLOORS[floor].floor - WALK_INSET;
}

export function seatY(floor: FloorId): number {
  return FLOORS[floor].floor - SEAT_INSET;
}

/** The room in the given direction on the room grid, or null at the edge of the building. */
export function neighbourRoom(from: RoomId, direction: 'left' | 'right' | 'up' | 'down'): RoomId | null {
  const row = ROOM_GRID.findIndex((r) => r.includes(from));
  const col = ROOM_GRID[row]?.indexOf(from) ?? -1;
  if (row < 0 || col < 0) return null;
  const next =
    direction === 'left' ? [row, col - 1] : direction === 'right' ? [row, col + 1] : direction === 'up' ? [row - 1, col] : [row + 1, col];
  return ROOM_GRID[next[0] ?? -1]?.[next[1] ?? -1] ?? null;
}
