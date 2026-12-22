import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { AssistantId, AvatarId, RoomId } from '@deskfolk/core/contracts';
import { ASSISTANT_LOOKS, OWNER_LOOKS, OfficeScene, ROOM_ORDER, buildCharacter } from '../src/renderer/office/index.ts';
import type { AnimName, AssistantActivity, OfficeSceneState, SceneAssistant, SceneRoom } from '../src/renderer/office/index.ts';

/** Standalone harness for the office renderer: flip states by hand, or load a named scenario from the URL. */

const ASSISTANTS: { id: AssistantId; name: string; role: string; room: RoomId }[] = [
  { id: 'chief-of-staff', name: 'Vera', role: 'Chief of staff', room: 'intake' },
  { id: 'research', name: 'Bram', role: 'Research analyst', room: 'research' },
  { id: 'communication', name: 'Lule', role: 'Communication', room: 'writing' },
  { id: 'quality', name: 'Ilir', role: 'Quality reviewer', room: 'review' },
  { id: 'scheduling', name: 'Dita', role: 'Scheduling', room: 'followup' },
  { id: 'operations', name: 'Tomor', role: 'Operations', room: 'operations' },
];

const ROOM_LABELS: Record<RoomId, string> = {
  intake: 'Intake',
  research: 'Research library',
  writing: 'Writing studio',
  review: 'Your office',
  followup: 'Planning & follow-up',
  operations: 'Operations',
};

const STEPS: Record<AssistantId, string> = {
  'chief-of-staff': 'Reading the new request',
  research: 'Checking your sources',
  communication: 'Drafting the reply to Arben at Korabi Trading',
  quality: 'Checking every claim',
  scheduling: 'Planning the follow-up',
  operations: 'Checking requirements',
};

const ACTIVITIES: AssistantActivity[] = ['idle', 'working', 'waiting', 'error', 'paused'];
const AVATARS: AvatarId[] = ['cedar', 'iris', 'sky', 'coral'];

function assistant(id: AssistantId, activity: AssistantActivity, extra: Partial<SceneAssistant> = {}): SceneAssistant {
  const base = ASSISTANTS.find((a) => a.id === id) ?? ASSISTANTS[0]!;
  return { ...base, activity, step: activity === 'idle' ? null : STEPS[id], justFinished: false, ...extra };
}

function rooms(attention: Partial<Record<RoomId, [number, string]>> = {}): SceneRoom[] {
  return ROOM_ORDER.map((id) => ({ id, label: ROOM_LABELS[id], attention: attention[id]?.[0] ?? 0, badge: attention[id]?.[1] ?? null }));
}

function base(overrides: Partial<OfficeSceneState> = {}): OfficeSceneState {
  return {
    owner: { name: 'Mira', avatar: 'cedar', room: 'review' },
    assistants: ASSISTANTS.map((a) => assistant(a.id, 'idle')),
    rooms: rooms(),
    accent: '#5E7B6B',
    partOfDay: 'afternoon',
    selectedRoom: null,
    reducedMotion: false,
    ...overrides,
  };
}

const busyAssistants = (): SceneAssistant[] => [
  assistant('chief-of-staff', 'idle', { justFinished: true }),
  assistant('research', 'working'),
  assistant('communication', 'working'),
  assistant('quality', 'waiting', { step: 'Waiting for your review' }),
  assistant('scheduling', 'paused', { step: 'Paused' }),
  assistant('operations', 'error', { step: 'Could not read the price list' }),
];

const SCENARIOS: Record<string, () => OfficeSceneState> = {
  idle: () => base(),
  busy: () =>
    base({
      owner: { name: 'Mira', avatar: 'cedar', room: 'review' },
      assistants: busyAssistants(),
      rooms: rooms({ review: [2, '2 to review'], followup: [1, '1 due today'] }),
      selectedRoom: 'review',
    }),
  evening: () =>
    base({
      partOfDay: 'evening',
      owner: { name: 'Mira', avatar: 'iris', room: 'followup' },
      assistants: [
        assistant('chief-of-staff', 'idle'),
        assistant('research', 'idle'),
        assistant('communication', 'working'),
        assistant('quality', 'working'),
        assistant('scheduling', 'working'),
        assistant('operations', 'idle'),
      ],
      rooms: rooms({ followup: [3, '3 follow-ups'] }),
      selectedRoom: 'followup',
      accent: '#8C6F8E',
    }),
  reduced: () =>
    base({
      reducedMotion: true,
      partOfDay: 'morning',
      owner: { name: 'Mira', avatar: 'sky', room: 'research' },
      assistants: busyAssistants(),
      rooms: rooms({ review: [2, '2 to review'], followup: [1, '1 due today'] }),
      selectedRoom: 'research',
    }),
  morning: () => base({ partOfDay: 'morning', owner: { name: 'Mira', avatar: 'coral', room: 'intake' }, selectedRoom: 'intake' }),
  allworking: () =>
    base({
      owner: { name: 'Mira', avatar: 'sky', room: 'operations' },
      assistants: ASSISTANTS.map((a) => assistant(a.id, 'working')),
    }),
  allwaiting: () =>
    base({
      owner: { name: 'Mira', avatar: 'coral', room: 'writing' },
      assistants: ASSISTANTS.map((a) => assistant(a.id, 'waiting')),
      rooms: rooms({ intake: [1, '1 new'], writing: [1, '1 draft'] }),
    }),
  // The owner sets off from the top-right room to the bottom-right one: through two doors and down the stair.
  walk: () => base({ owner: { name: 'Mira', avatar: 'cedar', room: 'writing' } }),
};

const params = new URLSearchParams(window.location.search);

function Preview(): ReactElement {
  const scenario = params.get('scenario') ?? 'busy';
  const [state, setState] = useState<OfficeSceneState>(() => (SCENARIOS[scenario] ?? SCENARIOS.busy!)());
  const [log, setLog] = useState('');
  const bare = params.has('bare');
  const dark = params.get('bg') === 'dark';

  useEffect(() => {
    if (scenario !== 'walk') return;
    const to = (params.get('to') ?? 'operations') as RoomId;
    const id = window.setTimeout(() => setState((s) => ({ ...s, owner: { ...s.owner, room: to }, selectedRoom: to })), 300);
    return () => window.clearTimeout(id);
  }, [scenario]);

  const patch = (next: Partial<OfficeSceneState>): void => setState((s) => ({ ...s, ...next }));
  const setActivity = (id: AssistantId, activity: AssistantActivity): void =>
    setState((s) => ({ ...s, assistants: s.assistants.map((a) => (a.id === id ? assistant(id, activity) : a)) }));
  const setAttention = (id: RoomId, n: number): void =>
    setState((s) => ({ ...s, rooms: s.rooms.map((r) => (r.id === id ? { ...r, attention: n, badge: n > 0 ? `${n} to review` : null } : r)) }));

  return (
    <div className={`pv-app${bare ? ' pv-bare' : ''}${dark ? ' pv-dark' : ''}`}>
      <div className="pv-scene">
        <OfficeScene
          state={state}
          onSelectRoom={(room) => {
            setLog(`room: ${room} @ ${Math.round(performance.now())}ms`);
            patch({ selectedRoom: room, owner: { ...state.owner, room } });
          }}
          onSelectAssistant={(id) => setLog(`assistant: ${id}`)}
        />
      </div>
      {bare ? null : (
        <div className="pv-controls">
          <label>
            Scenario
            <select value={scenario} onChange={(e) => (window.location.search = `?scenario=${e.target.value}`)}>
              {Object.keys(SCENARIOS).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Owner room
            <select value={state.owner.room} onChange={(e) => patch({ owner: { ...state.owner, room: e.target.value as RoomId } })}>
              {ROOM_ORDER.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label>
            Avatar
            <select value={state.owner.avatar} onChange={(e) => patch({ owner: { ...state.owner, avatar: e.target.value as AvatarId } })}>
              {AVATARS.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <label>
            Part of day
            <select value={state.partOfDay} onChange={(e) => patch({ partOfDay: e.target.value as OfficeSceneState['partOfDay'] })}>
              <option>morning</option>
              <option>afternoon</option>
              <option>evening</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={state.reducedMotion} onChange={(e) => patch({ reducedMotion: e.target.checked })} />
            Reduced motion
          </label>
          <label>
            Accent
            <input type="color" value={state.accent} onChange={(e) => patch({ accent: e.target.value })} />
          </label>
          {state.assistants.map((a) => (
            <label key={a.id}>
              {a.name}
              <select value={a.activity} onChange={(e) => setActivity(a.id, e.target.value as AssistantActivity)}>
                {ACTIVITIES.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          ))}
          {state.rooms.map((r) => (
            <label key={r.id}>
              {r.id} needs
              <input type="number" min={0} max={9} style={{ width: 36 }} value={r.attention} onChange={(e) => setAttention(r.id, Number(e.target.value))} />
            </label>
          ))}
          <span className="pv-log">{log}</span>
        </div>
      )}
    </div>
  );
}

const SHEET_ANIMS: [AnimName, number][] = [
  ['idle', 2],
  ['walk', 4],
  ['carry', 4],
  ['type', 4],
  ['read', 4],
  ['review', 4],
  ['think', 2],
  ['wait', 8],
  ['ask', 2],
  ['error', 1],
  ['paused', 1],
];

/** Every character in every animation frame, enlarged, for judging the sprites on their own. */
function Sheet(): ReactElement {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const zoom = Number(params.get('zoom') ?? 4);
  const looks = useMemo(() => [...Object.values(OWNER_LOOKS), ...Object.values(ASSISTANT_LOOKS)], []);
  const columns = SHEET_ANIMS.reduce((n, [, frames]) => n + frames + 1, 0);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(zoom, 0, 0, zoom, 0, 0);
    ctx.fillStyle = '#C9D3C4';
    ctx.fillRect(0, 0, columns * 15, looks.length * 30);
    looks.forEach((look, row) => {
      let col = 0;
      for (const [anim, frames] of SHEET_ANIMS) {
        for (let f = 0; f < frames; f++) {
          buildCharacter(look, anim, f, row % 2 === 0 || anim !== 'walk' ? 1 : -1).forEach((color, x, y) => {
            ctx.fillStyle = color;
            ctx.fillRect(col * 15 + x - 2, row * 30 + y, 1, 1);
          });
          col++;
        }
        col++;
      }
    });
  }, [looks, zoom, columns]);
  return (
    <div className="pv-sheet">
      <canvas ref={ref} width={columns * 15 * zoom} height={looks.length * 30 * zoom} style={{ width: columns * 15 * zoom, height: looks.length * 30 * zoom }} />
    </div>
  );
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(<StrictMode>{params.has('sheet') ? <Sheet /> : <Preview />}</StrictMode>);
}
