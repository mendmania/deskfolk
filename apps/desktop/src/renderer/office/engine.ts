import type { AssistantId, RoomId } from '@deskfolk/core/contracts';
import { ANIM_TIMING, WORK_ANIMS } from './characters.ts';
import type { AnimName, IconName } from './characters.ts';
import { ROOMS } from './layout.ts';
import { NAV, distance, findPath, getNode, ownerNode, pathLength, seatNode, waitNode } from './nav.ts';
import type { NavGraph } from './nav.ts';
import type { AssistantActivity, OfficeSceneState } from './types.ts';

/**
 * The scene state machine: where every character is, where it is heading and
 * which animation frame it shows. It knows nothing about React or about the
 * business; it only projects the `OfficeSceneState` it is given.
 *
 * All functions are pure: they take an engine value and return a new one.
 * Time only moves when `advanceEngine` is called with a delta, so the same
 * sequence of calls always produces the same frames.
 */

export type ActorId = 'owner' | AssistantId;
export type ActorLayer = 'stairs' | 'desk' | 'floor';

export const WALK_SPEED = 62; // logical pixels per second

export interface Actor {
  id: ActorId;
  kind: 'owner' | 'assistant';
  x: number;
  y: number;
  /** The node the actor is standing on, or the one it most recently left. */
  at: string;
  /** The node it is walking toward right now; null when standing still. */
  heading: string | null;
  /** Nodes still to visit after `heading`. */
  route: string[];
  /** Where it wants to end up. */
  target: string;
  facing: 1 | -1;
  room: RoomId;
  activity: AssistantActivity;
  justFinished: boolean;
  /** The actor's home room is asking for the employee. */
  roomNeedsOwner: boolean;
  /** A per-actor offset so the characters do not all breathe in unison. */
  phase: number;
}

export interface EngineState {
  /** Milliseconds of animation time that have been stepped so far. */
  time: number;
  reducedMotion: boolean;
  actors: Actor[];
  reviewAttention: number;
  /** Memory of the last scene, to tell which of owner.room / selectedRoom changed. */
  lastOwnerRoom: RoomId;
  lastSelectedRoom: RoomId | null;
  ownerRoom: RoomId;
}

export interface ActorFrame {
  id: ActorId;
  kind: 'owner' | 'assistant';
  x: number;
  y: number;
  facing: 1 | -1;
  anim: AnimName;
  frame: number;
  icon: IconName | null;
  iconFrame: number;
  layer: ActorLayer;
  moving: boolean;
}

export interface SceneFrame {
  time: number;
  actors: ActorFrame[];
  /** Rooms whose desk screens are lit because their assistant is really working at the desk. */
  litRooms: RoomId[];
  /** Number of sheets to show in the owner's document tray. */
  trayPapers: number;
}

const WORK_ANIM_BY_ROOM: Record<RoomId, AnimName> = {
  intake: 'type',
  research: 'read',
  writing: 'type',
  review: 'review',
  followup: 'type',
  operations: 'type',
};

function phaseFor(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
  return h;
}

function assistantTarget(room: RoomId, activity: AssistantActivity): string {
  return activity === 'waiting' ? waitNode(room) : seatNode(room);
}

function placeAt(actor: Actor, nodeId: string, graph: NavGraph): Actor {
  const node = getNode(graph, nodeId);
  return { ...actor, x: node.x, y: node.y, at: nodeId, heading: null, route: [], target: nodeId };
}

/** Point the actor at a new destination, keeping its current position and never leaving the graph. */
function retarget(actor: Actor, target: string, graph: NavGraph): Actor {
  if (actor.target === target && (actor.heading !== null || actor.at === target)) return actor;

  if (actor.heading === null) {
    const path = findPath(graph, actor.at, target);
    if (path.length < 2) return { ...actor, target };
    return { ...actor, target, heading: path[1] ?? null, route: path.slice(2) };
  }

  // Mid-edge: either carry on to the node ahead or turn back to the one behind, whichever is shorter overall.
  const ahead = findPath(graph, actor.heading, target);
  const behind = findPath(graph, actor.at, target);
  const costAhead = ahead.length ? distance(actor, getNode(graph, actor.heading)) + pathLength(graph, ahead) : Infinity;
  const costBehind = behind.length ? distance(actor, getNode(graph, actor.at)) + pathLength(graph, behind) : Infinity;
  if (costAhead === Infinity && costBehind === Infinity) return { ...actor, target };

  if (costAhead <= costBehind) return { ...actor, target, route: ahead.slice(1) };
  return { ...actor, target, at: actor.heading, heading: actor.at, route: behind.slice(1) };
}

function restingFacing(actor: Actor, graph: NavGraph): 1 | -1 {
  const node = getNode(graph, actor.at);
  if (actor.kind === 'assistant' && node.room) {
    const station = ROOMS[node.room].station;
    if (node.kind === 'seat') return station.look;
    if (node.kind === 'wait') return station.seatX > node.x ? 1 : -1;
  }
  return actor.facing;
}

function syncActors(engine: EngineState, scene: OfficeSceneState, graph: NavGraph): Actor[] {
  const existing = new Map(engine.actors.map((a) => [a.id, a]));
  const attention = new Map(scene.rooms.map((r) => [r.id, r.attention > 0]));
  const taken = new Set<RoomId>();
  const next: Actor[] = [];

  const settle = (actor: Actor | undefined, fresh: Actor, target: string): Actor => {
    if (!actor) return { ...placeAt(fresh, target, graph) };
    const updated: Actor = { ...actor, room: fresh.room, activity: fresh.activity, justFinished: fresh.justFinished, roomNeedsOwner: fresh.roomNeedsOwner };
    if (scene.reducedMotion) return placeAt(updated, target, graph);
    return retarget(updated, target, graph);
  };

  const ownerTarget = ownerNode(engine.ownerRoom);
  next.push(
    settle(
      existing.get('owner'),
      {
        id: 'owner',
        kind: 'owner',
        x: 0,
        y: 0,
        at: ownerTarget,
        heading: null,
        route: [],
        target: ownerTarget,
        facing: 1,
        room: engine.ownerRoom,
        activity: 'idle',
        justFinished: false,
        roomNeedsOwner: false,
        phase: phaseFor('owner'),
      },
      ownerTarget,
    ),
  );

  for (const a of scene.assistants) {
    if (next.some((n) => n.id === a.id)) continue;
    // One desk per room: a second assistant given the same home room stands beside the desk instead.
    const seatFree = !taken.has(a.room);
    taken.add(a.room);
    const target = seatFree ? assistantTarget(a.room, a.activity) : waitNode(a.room);
    next.push(
      settle(
        existing.get(a.id),
        {
          id: a.id,
          kind: 'assistant',
          x: 0,
          y: 0,
          at: target,
          heading: null,
          route: [],
          target,
          facing: ROOMS[a.room].station.look,
          room: a.room,
          activity: a.activity,
          justFinished: a.justFinished,
          roomNeedsOwner: attention.get(a.room) ?? false,
          phase: phaseFor(a.id),
        },
        target,
      ),
    );
  }

  return next.map((actor) => (actor.heading === null ? { ...actor, facing: restingFacing(actor, graph) } : actor));
}

/** Start a scene: everyone is already where the state says they are; nobody walks in. */
export function createEngine(scene: OfficeSceneState, graph: NavGraph = NAV): EngineState {
  const base: EngineState = {
    time: 0,
    reducedMotion: scene.reducedMotion,
    actors: [],
    reviewAttention: 0,
    lastOwnerRoom: scene.owner.room,
    lastSelectedRoom: scene.selectedRoom,
    ownerRoom: scene.owner.room,
  };
  return syncEngine(base, scene, graph);
}

/**
 * Apply a new scene state. The owner heads for whichever of `owner.room` and
 * `selectedRoom` changed most recently; assistants head for their desk or the
 * spot beside it. With reduced motion everyone is placed directly.
 */
export function syncEngine(engine: EngineState, scene: OfficeSceneState, graph: NavGraph = NAV): EngineState {
  let ownerRoom = engine.ownerRoom;
  if (scene.owner.room !== engine.lastOwnerRoom) ownerRoom = scene.owner.room;
  else if (scene.selectedRoom !== engine.lastSelectedRoom && scene.selectedRoom !== null) ownerRoom = scene.selectedRoom;

  const next: EngineState = {
    ...engine,
    reducedMotion: scene.reducedMotion,
    reviewAttention: scene.rooms.find((r) => r.id === 'review')?.attention ?? 0,
    lastOwnerRoom: scene.owner.room,
    lastSelectedRoom: scene.selectedRoom,
    ownerRoom,
  };
  return { ...next, actors: syncActors(next, scene, graph) };
}

/** Send the owner toward a room straight away (used for the click itself, before the app's state comes back). */
export function sendOwnerTo(engine: EngineState, room: RoomId, graph: NavGraph = NAV): EngineState {
  const target = ownerNode(room);
  const actors = engine.actors.map((actor) => {
    if (actor.id !== 'owner') return actor;
    return engine.reducedMotion ? placeAt({ ...actor, room }, target, graph) : retarget({ ...actor, room }, target, graph);
  });
  return { ...engine, ownerRoom: room, actors };
}

function stepActor(actor: Actor, dtMs: number, graph: NavGraph): Actor {
  if (actor.heading === null) return actor;
  let { x, y, at, facing } = actor;
  let heading: string | null = actor.heading;
  let route = actor.route;
  let budget = (WALK_SPEED * dtMs) / 1000;

  while (heading !== null && budget > 0) {
    const node = getNode(graph, heading);
    const d = distance({ x, y }, node);
    if (Math.abs(node.x - x) > 0.01) facing = node.x > x ? 1 : -1;
    if (d <= budget) {
      x = node.x;
      y = node.y;
      at = heading;
      budget -= d;
      heading = route[0] ?? null;
      route = route.slice(1);
    } else {
      x += ((node.x - x) / d) * budget;
      y += ((node.y - y) / d) * budget;
      budget = 0;
    }
  }

  const moved: Actor = { ...actor, x, y, at, heading, route, facing };
  return heading === null ? { ...moved, facing: restingFacing(moved, graph) } : moved;
}

/** Step animation time forward. Walkers move along their routes; nothing else changes. */
export function advanceEngine(engine: EngineState, dtMs: number, graph: NavGraph = NAV): EngineState {
  const dt = Math.max(0, dtMs);
  if (engine.reducedMotion) return engine;
  return { ...engine, time: engine.time + dt, actors: engine.actors.map((a) => stepActor(a, dt, graph)) };
}

export function isMoving(engine: EngineState): boolean {
  return engine.actors.some((a) => a.heading !== null);
}

/** True when something on screen changes over time even though nobody is walking. */
export function hasAmbientMotion(engine: EngineState): boolean {
  return !engine.reducedMotion && engine.actors.length > 0;
}

function layerFor(actor: Actor, graph: NavGraph): ActorLayer {
  const at = getNode(graph, actor.at);
  const heading = actor.heading ? getNode(graph, actor.heading) : null;
  // On a flight (both ends of the current edge are stair nodes) the actor is behind the upper hall floor.
  if (at.kind === 'stair' && (heading === null || heading.kind === 'stair')) return 'stairs';
  // Seated, or walking round the end of the desk to the seat: behind the desk.
  if (at.kind === 'seat' || heading?.kind === 'seat') return 'desk';
  return 'floor';
}

interface Pick {
  anim: AnimName;
  icon: IconName | null;
}

function pickAnimation(actor: Actor, time: number, graph: NavGraph): Pick {
  if (actor.heading !== null) {
    const carrying = actor.kind === 'assistant' && actor.activity === 'working' && getNode(graph, actor.target).kind === 'seat';
    return { anim: carrying ? 'carry' : 'walk', icon: null };
  }
  if (actor.kind === 'owner') return { anim: 'idle', icon: null };

  const here = getNode(graph, actor.at);
  switch (actor.activity) {
    case 'working': {
      if (here.kind !== 'seat') return { anim: 'idle', icon: null };
      const base = WORK_ANIM_BY_ROOM[actor.room];
      // Now and then a typist or reader pauses to think. It is still work, and only shown while working.
      const cycle = (time + actor.phase * 13) % 11000;
      if (base !== 'review' && cycle > 8800) return { anim: 'think', icon: 'think' };
      return { anim: base, icon: null };
    }
    case 'waiting':
      return actor.roomNeedsOwner ? { anim: 'ask', icon: 'ask' } : { anim: 'wait', icon: 'queued' };
    case 'error':
      return { anim: 'error', icon: 'error' };
    case 'paused':
      return { anim: 'paused', icon: 'paused' };
    case 'idle':
      return { anim: 'idle', icon: null };
  }
}

function frameIndex(anim: AnimName, time: number, phase: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  const { frames, hold } = ANIM_TIMING[anim];
  const offset = anim === 'walk' || anim === 'carry' ? 0 : phase * 37;
  return Math.floor((time + offset) / hold) % frames;
}

/** Describe what to draw right now. Pure function of the engine value. */
export function describeFrame(engine: EngineState, graph: NavGraph = NAV): SceneFrame {
  const litRooms: RoomId[] = [];
  const actors = engine.actors.map((actor): ActorFrame => {
    const pick = pickAnimation(actor, engine.time, graph);
    const anim: AnimName = WORK_ANIMS.includes(pick.anim) && actor.activity !== 'working' ? 'idle' : pick.anim;
    const icon: IconName | null = actor.justFinished && pick.icon !== 'error' ? 'done' : pick.icon;
    const atSeat = actor.heading === null && getNode(graph, actor.at).kind === 'seat';
    if (actor.kind === 'assistant' && actor.activity === 'working' && atSeat) litRooms.push(actor.room);
    return {
      id: actor.id,
      kind: actor.kind,
      x: Math.round(actor.x),
      y: Math.round(actor.y),
      facing: actor.facing,
      anim,
      frame: frameIndex(anim, engine.time, actor.phase, engine.reducedMotion),
      icon,
      iconFrame: engine.reducedMotion ? (icon === 'think' ? 3 : 0) : Math.floor(engine.time / 500),
      layer: layerFor(actor, graph),
      moving: actor.heading !== null,
    };
  });
  return { time: engine.time, actors, litRooms, trayPapers: Math.min(3, Math.max(0, engine.reviewAttention)) };
}

/** Where a character's status bubble should be anchored: its resting place, not its animated position. */
export function restingPoint(room: RoomId, activity: AssistantActivity, graph: NavGraph = NAV): { x: number; y: number } {
  const node = getNode(graph, assistantTarget(room, activity));
  return { x: node.x, y: node.y };
}
