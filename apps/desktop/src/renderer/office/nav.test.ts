import { describe, expect, it } from 'vitest';
import { ROOM_ORDER, ROOMS } from './layout.ts';
import { NAV, STAIR_NODE_IDS, areAdjacent, doorsBetween, findPath, getNode, ownerNode, seatNode, standNode } from './nav.ts';

const pairs = ROOM_ORDER.flatMap((a) => ROOM_ORDER.filter((b) => b !== a).map((b) => [a, b] as const));

describe('office navigation graph', () => {
  it('connects every room to every other room', () => {
    for (const [a, b] of pairs) {
      const path = findPath(NAV, standNode(a), standNode(b));
      expect(path[0], `${a}→${b}`).toBe(standNode(a));
      expect(path[path.length - 1], `${a}→${b}`).toBe(standNode(b));
    }
  });

  it('never teleports: consecutive nodes are always directly connected', () => {
    for (const [a, b] of pairs) {
      for (const [from, to] of [[standNode(a), standNode(b)], [seatNode(a), ownerNode(b)]] as const) {
        const path = findPath(NAV, from, to);
        for (let i = 1; i < path.length; i += 1) {
          expect(areAdjacent(NAV, path[i - 1] ?? '', path[i] ?? ''), `${path[i - 1]}→${path[i]}`).toBe(true);
        }
      }
    }
  });

  it('changes floors only by walking every step of the stairs', () => {
    for (const [a, b] of pairs) {
      if (ROOMS[a].floor === ROOMS[b].floor) continue;
      const path = findPath(NAV, standNode(a), standNode(b));
      for (const stair of STAIR_NODE_IDS) expect(path, `${a}→${b} misses ${stair}`).toContain(stair);
      // The stair nodes appear as one contiguous run, in order or in reverse.
      const run = path.filter((id) => (STAIR_NODE_IDS as readonly string[]).includes(id));
      const forward = [...STAIR_NODE_IDS];
      expect([forward.join(), [...forward].reverse().join()]).toContain(run.join());
    }
  });

  it('crosses walls on the same floor only through the doorways between the rooms', () => {
    for (const [a, b] of pairs) {
      if (ROOMS[a].floor !== ROOMS[b].floor) continue;
      const path = findPath(NAV, standNode(a), standNode(b));
      const doors = doorsBetween(a, b);
      expect(doors.length, `${a}→${b}`).toBeGreaterThan(0);
      expect(path.filter((id) => doors.includes(id)), `${a}→${b}`).toEqual(doors);
      // No stair node is used when the rooms share a floor.
      expect(path.some((id) => (STAIR_NODE_IDS as readonly string[]).includes(id))).toBe(false);
    }
  });

  it('keeps every non-stair node on its own floor and never links two floors directly', () => {
    for (const [id, neighbours] of NAV.edges) {
      const node = getNode(NAV, id);
      for (const other of neighbours) {
        const next = getNode(NAV, other);
        if (node.floor !== 'stairs' && next.floor !== 'stairs') expect(next.floor, `${id}–${other}`).toBe(node.floor);
        // Edges are symmetric.
        expect(areAdjacent(NAV, other, id), `${other}–${id}`).toBe(true);
      }
    }
  });

  it('puts the owner at the executive desk in the review room and standing elsewhere', () => {
    expect(getNode(NAV, ownerNode('review')).kind).toBe('seat');
    for (const room of ROOM_ORDER.filter((r) => r !== 'review')) expect(getNode(NAV, ownerNode(room)).kind).toBe('stand');
  });
});
