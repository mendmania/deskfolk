import type { AssistantId, AvatarId, RoomId } from '@deskfolk/core/contracts';

/**
 * The contract between the application and the office renderer.
 *
 * The renderer is a pure view: it draws this state and reports what the
 * person pointed at. It owns no business state, starts no work, and its
 * animations never decide whether anything has happened.
 */

export type AssistantActivity = 'idle' | 'working' | 'waiting' | 'error' | 'paused';

export interface SceneAssistant {
  id: AssistantId;
  /** Character name, e.g. "Vera". */
  name: string;
  /** Short role label, already localised, e.g. "Chief of staff". */
  role: string;
  /** Home room; the assistant works at its desk there. */
  room: RoomId;
  activity: AssistantActivity;
  /** What it is doing right now, from the persisted run. Null when idle. */
  step: string | null;
  /** True for a few seconds after a run of this assistant finished successfully. */
  justFinished: boolean;
}

export interface SceneRoom {
  id: RoomId;
  /** Localised room name shown on the sign. */
  label: string;
  /** Number of items in this room that need the employee. Zero hides the indicator. */
  attention: number;
  /** Short badge text such as "2 to review". */
  badge: string | null;
}

export interface OfficeSceneState {
  owner: { name: string; avatar: AvatarId; room: RoomId };
  assistants: SceneAssistant[];
  rooms: SceneRoom[];
  /** Brand accent as #RRGGBB, used sparingly (owner's desk lamp, selected room outline). */
  accent: string;
  /** Local part of day, for the scenery outside the windows. */
  partOfDay: 'morning' | 'afternoon' | 'evening';
  selectedRoom: RoomId | null;
  /** Honour the OS/user reduced-motion preference: no walking or idle animation, characters appear in place. */
  reducedMotion: boolean;
}

export interface OfficeSceneProps {
  state: OfficeSceneState;
  /** The person chose a room (click, tap, or keyboard). Fired immediately; never waits for an animation. */
  onSelectRoom: (room: RoomId) => void;
  onSelectAssistant: (assistant: AssistantId) => void;
  className?: string;
}
