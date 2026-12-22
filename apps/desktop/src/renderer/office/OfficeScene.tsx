import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactElement } from 'react';
import type { AssistantId, RoomId } from '@deskfolk/core/contracts';
import { advanceEngine, createEngine, describeFrame, hasAmbientMotion, isMoving, restingPoint, sendOwnerTo, syncEngine } from './engine.ts';
import type { EngineState } from './engine.ts';
import { LOGICAL_H, LOGICAL_W, ROOM_ORDER, ROOMS, neighbourRoom } from './layout.ts';
import type { Rect } from './layout.ts';
import { sceneAccent } from './palette.ts';
import { OfficeRenderer } from './render.ts';
import { OFFICE_STYLES } from './styles.ts';
import { assistantAriaLabel, computeView, roomAriaLabel, truncateStep, type View } from './view.ts';
import type { OfficeSceneProps, OfficeSceneState, SceneAssistant, SceneRoom } from './types.ts';


const FRAME_MS = 1000 / 30;
const AMBIENT_MS = 110;
const MAX_STEP_MS = 250;

type Mode = 'fast' | 'slow' | 'stop';

/** Runs the animation loop at the lowest rate that still looks right, and stops it when nothing moves. */
class Ticker {
  private raf = 0;
  private timer = 0;
  private last = 0;
  private mode: Mode = 'stop';
  private readonly step: (dtMs: number) => Mode;

  constructor(step: (dtMs: number) => Mode) {
    this.step = step;
  }

  /** Draw now and (re)start the loop if anything needs animating. */
  kick(): void {
    this.cancel();
    this.last = performance.now();
    this.schedule(this.step(0));
  }

  stop(): void {
    this.cancel();
    this.mode = 'stop';
  }

  private cancel(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    this.raf = 0;
    this.timer = 0;
  }

  private schedule(mode: Mode): void {
    this.mode = mode;
    if (mode === 'fast') {
      this.raf = requestAnimationFrame(this.tick);
    } else if (mode === 'slow') {
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.raf = requestAnimationFrame(this.tick);
      }, AMBIENT_MS);
    }
  }

  private readonly tick = (now: number): void => {
    this.raf = 0;
    const elapsed = now - this.last;
    if (this.mode === 'fast' && elapsed < FRAME_MS - 2) {
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    this.last = now;
    this.schedule(this.step(Math.min(Math.max(elapsed, 0), MAX_STEP_MS)));
  };
}

function rectStyle(r: Rect, unit: number): CSSProperties {
  return { left: r.x * unit, top: r.y * unit, width: r.w * unit, height: r.h * unit };
}

const FALLBACK_LABEL: Record<RoomId, string> = {
  intake: 'Intake',
  research: 'Research',
  writing: 'Writing',
  review: 'Review',
  followup: 'Follow-up',
  operations: 'Operations',
};

export function OfficeScene({ state, onSelectRoom, onSelectAssistant, className }: OfficeSceneProps): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const roomButtons = useRef(new Map<RoomId, HTMLButtonElement>());

  const [view, setView] = useState<View>(() => computeView(LOGICAL_W * 2, LOGICAL_H * 2, 1));

  const engineRef = useRef<EngineState | null>(null);
  const rendererRef = useRef<OfficeRenderer | null>(null);
  const stateRef = useRef<OfficeSceneState>(state);
  const viewRef = useRef<View>(view);
  const visibleRef = useRef({ page: true, onScreen: true });
  const tickerRef = useRef<Ticker | null>(null);

  const accent = useMemo(() => sceneAccent(state.accent), [state.accent]);

  const draw = useCallback((): void => {
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!canvas || !engine) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    rendererRef.current ??= new OfficeRenderer();
    const scene = stateRef.current;
    rendererRef.current.draw(ctx, describeFrame(engine), {
      partOfDay: scene.partOfDay,
      accent: sceneAccent(scene.accent),
      ownerAvatar: scene.owner.avatar,
      scale: viewRef.current.scale,
    });
  }, []);

  const getTicker = useCallback((): Ticker => {
    tickerRef.current ??= new Ticker((dtMs) => {
      const engine = engineRef.current;
      if (!engine) return 'stop';
      const next = dtMs > 0 ? advanceEngine(engine, dtMs) : engine;
      engineRef.current = next;
      draw();
      if (!visibleRef.current.page || !visibleRef.current.onScreen) return 'stop';
      return isMoving(next) ? 'fast' : hasAmbientMotion(next) ? 'slow' : 'stop';
    });
    return tickerRef.current;
  }, [draw]);

  // Project the latest state into the engine, then draw (and animate if needed).
  useLayoutEffect(() => {
    stateRef.current = state;
    engineRef.current = engineRef.current ? syncEngine(engineRef.current, state) : createEngine(state);
    getTicker().kick();
  }, [state, getTicker]);

  // The canvas is cleared whenever its backing size changes, so redraw after a resize.
  useLayoutEffect(() => {
    viewRef.current = view;
    getTicker().kick();
  }, [view, getTicker]);

  // Fit the largest whole-number scale into the container.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = (): void => {
      const next = computeView(root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      setView((prev) => (prev.scale === next.scale && prev.unit === next.unit && prev.left === next.left && prev.top === next.top ? prev : next));
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(root);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, []);

  // Stop animating while the page is hidden or the office is scrolled out of view.
  useEffect(() => {
    const ticker = getTicker();
    const update = (): void => {
      if (visibleRef.current.page && visibleRef.current.onScreen) ticker.kick();
      else ticker.stop();
    };
    const onVisibility = (): void => {
      visibleRef.current.page = document.visibilityState !== 'hidden';
      update();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const root = rootRef.current;
    const observer =
      typeof IntersectionObserver === 'undefined' || !root
        ? null
        : new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) return;
            visibleRef.current.onScreen = entry.isIntersecting;
            update();
          });
    if (observer && root) observer.observe(root);
    onVisibility();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      observer?.disconnect();
      ticker.stop();
    };
  }, [getTicker]);

  const selectRoom = useCallback(
    (room: RoomId): void => {
      // Report first: the choice takes effect at once. The walk that follows is only decoration.
      onSelectRoom(room);
      if (engineRef.current) {
        engineRef.current = sendOwnerTo(engineRef.current, room);
        getTicker().kick();
      }
    },
    [onSelectRoom, getTicker],
  );

  const onRoomKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>, room: RoomId): void => {
    const direction =
      event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right' : event.key === 'ArrowUp' ? 'up' : event.key === 'ArrowDown' ? 'down' : null;
    if (!direction) return;
    event.preventDefault();
    const next = neighbourRoom(room, direction);
    if (next) roomButtons.current.get(next)?.focus();
  }, []);

  const unit = view.unit;
  const roomsById = new Map(state.rooms.map((r) => [r.id, r]));
  const rootStyle = { '--dfo-accent': accent, '--dfo-u': `${unit}px` } as CSSProperties;
  const signFont = Math.max(9, Math.round(unit * 5.5));
  const bubbleFont = Math.min(13, Math.max(10, Math.round(unit * 5.5)));

  return (
    <div
      ref={rootRef}
      className={['dfo-root', state.reducedMotion ? 'dfo-still' : '', className ?? ''].filter(Boolean).join(' ')}
      style={rootStyle}
      data-scale={view.scale}
    >
      <style>{OFFICE_STYLES}</style>
      <div className="dfo-stage" style={{ left: view.left, top: view.top, width: LOGICAL_W * unit, height: LOGICAL_H * unit }}>
        <canvas ref={canvasRef} className="dfo-canvas" width={LOGICAL_W * view.scale} height={LOGICAL_H * view.scale} aria-hidden="true" />
        <div className="dfo-overlay" role="group" aria-label="Office">
          {ROOM_ORDER.map((roomId) => {
            const layout = ROOMS[roomId];
            const room: SceneRoom = roomsById.get(roomId) ?? { id: roomId, label: FALLBACK_LABEL[roomId], attention: 0, badge: null };
            const needsOwner = room.attention > 0;
            const selected = state.selectedRoom === roomId;
            const residents = state.assistants.filter((a) => a.room === roomId);
            return (
              <Fragment key={roomId}>
                <button
                  type="button"
                  ref={(el) => {
                    if (el) roomButtons.current.set(roomId, el);
                    else roomButtons.current.delete(roomId);
                  }}
                  className={`dfo-room${selected ? ' dfo-room-selected' : ''}`}
                  style={rectStyle(layout.rect, unit)}
                  aria-label={roomAriaLabel(room)}
                  aria-pressed={selected}
                  data-room={roomId}
                  onClick={() => selectRoom(roomId)}
                  onKeyDown={(event) => onRoomKeyDown(event, roomId)}
                />
                <div
                  className="dfo-sign"
                  aria-hidden="true"
                  style={{ left: (layout.rect.x + 3) * unit, top: (layout.rect.y + 4) * unit, maxWidth: (layout.rect.w - 6) * unit, fontSize: signFont }}
                >
                  <span className={`dfo-plaque${needsOwner ? ' dfo-plaque-attention' : ''}`}>
                    {needsOwner ? <span className="dfo-dot" /> : null}
                    <span className="dfo-plaque-text">{room.label}</span>
                  </span>
                  {needsOwner ? <span className="dfo-badge">{room.badge ?? String(room.attention)}</span> : null}
                </div>
                {residents.map((a) => (
                  <AssistantTarget key={a.id} assistant={a} unit={unit} fontSize={bubbleFont} onSelect={onSelectAssistant} />
                ))}
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface AssistantTargetProps {
  assistant: SceneAssistant;
  unit: number;
  fontSize: number;
  onSelect: (assistant: AssistantId) => void;
}

function AssistantTarget({ assistant, unit, fontSize, onSelect }: AssistantTargetProps): ReactElement {
  const at = restingPoint(assistant.room, assistant.activity);
  const room = ROOMS[assistant.room].rect;
  const hit: Rect = { x: at.x - 10, y: at.y - 31, w: 20, h: 34 };
  const label = assistantAriaLabel(assistant);
  const showBubble = assistant.step !== null && assistant.step.trim() !== '' && assistant.activity !== 'idle';
  const marked = assistant.activity !== 'working' || assistant.justFinished;

  // The bubble lives in a strip as wide as the room and slides along it in proportion to where the
  // character stands, so it points at the character yet can never spill into the next room.
  const strip: Rect = { x: room.x + 2, y: 0, w: room.w - 4, h: 0 };
  const along = Math.min(0.92, Math.max(0.08, (at.x - strip.x) / strip.w));
  const bubbleBottom = at.y - (marked ? 45 : 34);

  return (
    <>
      <button
        type="button"
        className="dfo-assistant"
        style={rectStyle(hit, unit)}
        aria-label={label}
        title={label}
        data-assistant={assistant.id}
        onClick={() => onSelect(assistant.id)}
      />
      {showBubble && assistant.step ? (
        <div className="dfo-bubble-strip" aria-hidden="true" style={{ left: strip.x * unit, width: strip.w * unit, bottom: (LOGICAL_H - bubbleBottom) * unit }}>
          <span style={{ flex: `${along} 1 0px` }} />
          <span
            className={`dfo-bubble dfo-bubble-${assistant.activity}`}
            style={{ fontSize, '--dfo-tail': `${along * 100}%` } as CSSProperties}
            title={assistant.step}
            onClick={() => onSelect(assistant.id)}
          >
            <span className="dfo-bubble-dot" />
            <span className="dfo-bubble-text">{truncateStep(assistant.step)}</span>
          </span>
          <span style={{ flex: `${1 - along} 1 0px` }} />
        </div>
      ) : null}
    </>
  );
}
