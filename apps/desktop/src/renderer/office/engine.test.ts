import type { AssistantId, RoomId } from '@deskfolk/core/contracts';
import { describe, expect, it } from 'vitest';
import { advanceEngine, createEngine, describeFrame, isMoving, sendOwnerTo, syncEngine, type EngineState } from './engine.ts';
import { WORK_ANIMS } from './characters.ts';
import { NAV, areAdjacent, ownerNode } from './nav.ts';
import type { AssistantActivity, OfficeSceneState } from './types.ts';

const HOMES: Record<AssistantId, RoomId> = {
  'chief-of-staff': 'intake',
  research: 'research',
  communication: 'writing',
  quality: 'review',
  scheduling: 'followup',
  operations: 'operations',
};

function scene(overrides: Partial<OfficeSceneState> = {}, activities: Partial<Record<AssistantId, AssistantActivity>> = {}): OfficeSceneState {
  return {
    owner: { name: 'Arta', avatar: 'cedar', room: 'review' },
    assistants: (Object.keys(HOMES) as AssistantId[]).map((id) => ({
      id,
      name: id,
      role: id,
      room: HOMES[id],
      activity: activities[id] ?? 'idle',
      step: null,
      justFinished: false,
    })),
    rooms: (['intake', 'research', 'writing', 'review', 'followup', 'operations'] as RoomId[]).map((id) => ({ id, label: id, attention: 0, badge: null })),
    accent: '#16685A',
    partOfDay: 'morning',
    selectedRoom: null,
    reducedMotion: false,
    ...overrides,
  };
}

const owner = (engine: EngineState) => engine.actors.find((a) => a.id === 'owner');

/** Steps time in small slices and records every node the owner stands on. */
function walk(engine: EngineState, maxMs = 60_000): { engine: EngineState; visited: string[] } {
  let current = engine;
  const visited = [owner(current)?.at ?? ''];
  for (let t = 0; t < maxMs && isMoving(current); t += 16) {
    current = advanceEngine(current, 16);
    const at = owner(current)?.at ?? '';
    if (at !== visited[visited.length - 1]) visited.push(at);
  }
  return { engine: current, visited };
}

describe('office engine', () => {
  it('starts with everyone in place and nobody walking', () => {
    const engine = createEngine(scene());
    expect(isMoving(engine)).toBe(false);
    expect(owner(engine)?.at).toBe(ownerNode('review'));
  });

  it('places the owner at the target immediately with reduced motion', () => {
    const engine = sendOwnerTo(createEngine(scene({ reducedMotion: true })), 'writing');
    expect(isMoving(engine)).toBe(false);
    expect(owner(engine)?.at).toBe(ownerNode('writing'));
    // Time does not move anything under reduced motion.
    expect(advanceEngine(engine, 5000)).toBe(engine);
  });

  it('walks the owner along valid nodes only, and arrives', () => {
    const start = sendOwnerTo(createEngine(scene()), 'writing');
    expect(isMoving(start)).toBe(true);
    const { engine, visited } = walk(start);
    expect(isMoving(engine)).toBe(false);
    expect(owner(engine)?.at).toBe(ownerNode('writing'));
    for (let i = 1; i < visited.length; i += 1) {
      expect(areAdjacent(NAV, visited[i - 1] ?? '', visited[i] ?? ''), `${visited[i - 1]}→${visited[i]}`).toBe(true);
    }
    // From the lower floor to the upper floor the walk uses the stairs.
    expect(visited).toContain('stair:landing');
  });

  it('re-routes when the target changes mid-walk', () => {
    let engine = sendOwnerTo(createEngine(scene()), 'writing');
    engine = advanceEngine(engine, 400);
    engine = sendOwnerTo(engine, 'operations');
    const { engine: done, visited } = walk(engine);
    expect(owner(done)?.at).toBe(ownerNode('operations'));
    for (let i = 1; i < visited.length; i += 1) expect(areAdjacent(NAV, visited[i - 1] ?? '', visited[i] ?? '')).toBe(true);
  });

  it('follows the room the employee selects', () => {
    const engine = syncEngine(createEngine(scene()), scene({ selectedRoom: 'followup' }));
    expect(owner(walk(engine).engine)?.at).toBe(ownerNode('followup'));
  });

  it('never shows a working animation for an assistant that is not working', () => {
    for (const activity of ['idle', 'waiting', 'paused', 'error'] as const) {
      let engine = createEngine(scene({}, { research: activity, communication: activity }));
      for (let t = 0; t < 4000; t += 250) {
        engine = advanceEngine(engine, 250);
        for (const frame of describeFrame(engine).actors.filter((a) => a.kind === 'assistant')) {
          expect(WORK_ANIMS.includes(frame.anim), `${frame.id} ${activity} → ${frame.anim}`).toBe(false);
        }
      }
      expect(describeFrame(engine).litRooms).toEqual([]);
    }
  });

  it('shows the room-appropriate work only while a run is really working', () => {
    let engine = createEngine(scene({}, { research: 'working' }));
    engine = walk(engine).engine;
    for (let i = 0; i < 40 && isMoving(engine); i += 1) engine = advanceEngine(engine, 250);
    const frame = describeFrame(advanceEngine(engine, 1000));
    expect(frame.actors.find((a) => a.id === 'research')?.anim).toBe('read');
    expect(frame.litRooms).toEqual(['research']);

    const stopped = syncEngine(engine, scene({}, { research: 'idle' }));
    expect(WORK_ANIMS.includes(describeFrame(stopped).actors.find((a) => a.id === 'research')?.anim ?? 'idle')).toBe(false);
  });

  it('shows papers in the review tray only when something waits for review', () => {
    expect(describeFrame(createEngine(scene())).trayPapers).toBe(0);
    const busy = scene();
    busy.rooms = busy.rooms.map((r) => (r.id === 'review' ? { ...r, attention: 2 } : r));
    expect(describeFrame(createEngine(busy)).trayPapers).toBe(2);
  });
});
