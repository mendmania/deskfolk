export { OfficeScene } from './OfficeScene.tsx';
export { STEP_TEXT_LIMIT, assistantAriaLabel, computeView, roomAriaLabel, truncateStep } from './view.ts';
export type { AssistantActivity, OfficeSceneProps, OfficeSceneState, SceneAssistant, SceneRoom } from './types.ts';

// Pure parts, exported for tests and for anything that wants to reason about the office without drawing it.
export { NAV, areAdjacent, buildNavGraph, doorsBetween, findPath, getNode, ownerNode, pathLength, seatNode, standNode, waitNode, STAIR_NODE_IDS } from './nav.ts';
export type { NavGraph, NavNode, NavNodeKind } from './nav.ts';
export { advanceEngine, createEngine, describeFrame, hasAmbientMotion, isMoving, sendOwnerTo, syncEngine, WALK_SPEED } from './engine.ts';
export type { Actor, ActorFrame, ActorId, ActorLayer, EngineState, SceneFrame } from './engine.ts';
export { LOGICAL_H, LOGICAL_W, ROOM_GRID, ROOM_ORDER, ROOMS, neighbourRoom } from './layout.ts';
export type { RoomLayout } from './layout.ts';
export { ASSISTANT_LOOKS, OWNER_LOOKS, WORK_ANIMS, buildCharacter } from './characters.ts';
export type { AnimName, Appearance, IconName } from './characters.ts';
