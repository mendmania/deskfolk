import type { RoomId } from '@deskfolk/core/contracts';
import { DOORS, HALL_STAND_X, OWNER_DESK, ROOM_ORDER, ROOMS, STAIRS, seatY, walkY } from './layout.ts';
import type { FloorId } from './layout.ts';

/**
 * The walkable navigation graph. Pure data and pure functions.
 *
 * Every node on a floor lies on that floor's walk line and is linked only to
 * its immediate left and right neighbours, so the only way from one room to
 * the next is through the doorway node between them. Seats hang off the node
 * beside their desk. The two floors are joined only by the chain of stair
 * nodes in the hall.
 */

export type NavNodeKind = 'stand' | 'wait' | 'seat' | 'door' | 'hall' | 'stair';

export interface NavNode {
  id: string;
  x: number;
  y: number;
  kind: NavNodeKind;
  /** 'stairs' for nodes between the two floors. */
  floor: FloorId | 'stairs';
  room: RoomId | null;
}

export interface NavGraph {
  nodes: ReadonlyMap<string, NavNode>;
  edges: ReadonlyMap<string, readonly string[]>;
}

export const STAIR_NODE_IDS = ['stair:foot', 'stair:lower-flight', 'stair:landing', 'stair:upper-flight', 'stair:top'] as const;
export const OWNER_SEAT = 'review:owner-seat';
export const OWNER_APPROACH = 'review:stand';

export function standNode(room: RoomId): string {
  return `${room}:stand`;
}
export function waitNode(room: RoomId): string {
  return `${room}:wait`;
}
export function seatNode(room: RoomId): string {
  return `${room}:seat`;
}
export function hallNode(floor: FloorId): string {
  return `hall:${floor}`;
}

/** Where the owner ends up in a room: seated at the executive desk in the review room, standing elsewhere. */
export function ownerNode(room: RoomId): string {
  return room === 'review' ? OWNER_SEAT : standNode(room);
}

function midpoint(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function buildNavGraph(): NavGraph {
  const nodes = new Map<string, NavNode>();
  const edges = new Map<string, string[]>();

  const add = (node: NavNode): void => {
    nodes.set(node.id, node);
    edges.set(node.id, []);
  };
  const link = (a: string, b: string): void => {
    const ea = edges.get(a);
    const eb = edges.get(b);
    if (!ea || !eb) throw new Error(`nav: cannot link unknown node ${a} <-> ${b}`);
    if (!ea.includes(b)) ea.push(b);
    if (!eb.includes(a)) eb.push(a);
  };

  for (const floor of ['upper', 'lower'] as const) {
    const y = walkY(floor);
    const line: NavNode[] = [];

    for (const id of ROOM_ORDER) {
      const room = ROOMS[id];
      if (room.floor !== floor) continue;
      line.push({ id: standNode(id), x: room.standX, y, kind: 'stand', floor, room: id });
      line.push({ id: waitNode(id), x: room.station.waitX, y, kind: 'wait', floor, room: id });
    }
    for (const door of DOORS) {
      if (door.floor === floor) line.push({ id: door.id, x: door.x, y, kind: 'door', floor, room: null });
    }
    line.push({ id: hallNode(floor), x: HALL_STAND_X, y, kind: 'hall', floor, room: null });

    line.sort((a, b) => a.x - b.x);
    line.forEach(add);
    for (let i = 1; i < line.length; i++) {
      const prev = line[i - 1];
      const next = line[i];
      if (prev && next) link(prev.id, next.id);
    }

    // Seats: reached only from the spot beside the desk.
    for (const id of ROOM_ORDER) {
      const room = ROOMS[id];
      if (room.floor !== floor) continue;
      add({ id: seatNode(id), x: room.station.seatX, y: seatY(floor), kind: 'seat', floor, room: id });
      link(seatNode(id), waitNode(id));
    }
  }

  add({ id: OWNER_SEAT, x: OWNER_DESK.seatX, y: seatY('lower'), kind: 'seat', floor: 'lower', room: 'review' });
  link(OWNER_SEAT, OWNER_APPROACH);

  // The stair: foot -> half landing -> top, with a node part-way up each flight.
  const lowerFlight = midpoint(STAIRS.foot, STAIRS.landing);
  const upperFlight = midpoint(STAIRS.landing, STAIRS.top);
  const stair: [string, { x: number; y: number }][] = [
    ['stair:foot', STAIRS.foot],
    ['stair:lower-flight', lowerFlight],
    ['stair:landing', STAIRS.landing],
    ['stair:upper-flight', upperFlight],
    ['stair:top', STAIRS.top],
  ];
  for (const [id, p] of stair) add({ id, x: p.x, y: p.y, kind: 'stair', floor: 'stairs', room: null });
  link(hallNode('lower'), 'stair:foot');
  for (let i = 1; i < stair.length; i++) {
    const prev = stair[i - 1];
    const next = stair[i];
    if (prev && next) link(prev[0], next[0]);
  }
  link('stair:top', hallNode('upper'));

  return { nodes, edges };
}

export const NAV: NavGraph = buildNavGraph();

export function getNode(graph: NavGraph, id: string): NavNode {
  const node = graph.nodes.get(id);
  if (!node) throw new Error(`nav: unknown node ${id}`);
  return node;
}

export function areAdjacent(graph: NavGraph, a: string, b: string): boolean {
  return graph.edges.get(a)?.includes(b) ?? false;
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Shortest path by walking distance (Dijkstra). Includes both ends; empty when there is no route. */
export function findPath(graph: NavGraph, from: string, to: string): string[] {
  if (!graph.nodes.has(from) || !graph.nodes.has(to)) return [];
  if (from === to) return [from];

  const best = new Map<string, number>([[from, 0]]);
  const previous = new Map<string, string>();
  const open = new Set<string>([from]);
  const closed = new Set<string>();

  while (open.size > 0) {
    let current: string | null = null;
    let currentCost = Infinity;
    for (const id of open) {
      const cost = best.get(id) ?? Infinity;
      if (cost < currentCost) {
        current = id;
        currentCost = cost;
      }
    }
    if (current === null) break;
    if (current === to) break;
    open.delete(current);
    closed.add(current);

    const here = getNode(graph, current);
    for (const next of graph.edges.get(current) ?? []) {
      if (closed.has(next)) continue;
      const cost = currentCost + distance(here, getNode(graph, next));
      if (cost < (best.get(next) ?? Infinity)) {
        best.set(next, cost);
        previous.set(next, current);
        open.add(next);
      }
    }
  }

  if (!previous.has(to)) return [];
  const path = [to];
  let step = to;
  while (step !== from) {
    const prev = previous.get(step);
    if (prev === undefined) return [];
    path.push(prev);
    step = prev;
  }
  return path.reverse();
}

export function pathLength(graph: NavGraph, path: readonly string[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (a !== undefined && b !== undefined) total += distance(getNode(graph, a), getNode(graph, b));
  }
  return total;
}

/** The doorway nodes a walk between two rooms on the same floor has to pass, in order. Empty across floors. */
export function doorsBetween(a: RoomId, b: RoomId): string[] {
  const ra = ROOMS[a];
  const rb = ROOMS[b];
  if (ra.floor !== rb.floor || a === b) return [];
  const lo = Math.min(ra.rect.x, rb.rect.x);
  const hi = Math.max(ra.rect.x, rb.rect.x);
  const doors = DOORS.filter((d) => d.floor === ra.floor && d.x > lo && d.x < hi).map((d) => d.id);
  return ra.rect.x < rb.rect.x ? doors : doors.reverse();
}
