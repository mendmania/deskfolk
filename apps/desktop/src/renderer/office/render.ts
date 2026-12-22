import type { AssistantId, AvatarId } from '@deskfolk/core/contracts';
import { STAIR_FOREGROUND_RECT, deskPieces, paintBackground, paintStairForeground } from './background.ts';
import type { BackgroundOptions } from './background.ts';
import { ANCHOR_X, ANCHOR_Y, ASSISTANT_LOOKS, HEAD_TOP, ICON_H, ICON_W, OWNER_LOOKS, buildCharacter, buildIcon } from './characters.ts';
import type { Appearance } from './characters.ts';
import type { ActorFrame, SceneFrame } from './engine.ts';
import { LOGICAL_H, LOGICAL_W, OWNER_DESK, ROOMS } from './layout.ts';
import { C } from './palette.ts';
import type { PartOfDay } from './palette.ts';
import { Pen, createCanvas, gridToCanvas } from './sprites.ts';
import type { Ctx2D } from './sprites.ts';

/**
 * Draws a SceneFrame to a 2D context. The static background and every sprite
 * frame are rendered once to small offscreen canvases and reused, so a frame
 * costs one background blit plus a handful of small ones.
 */

export interface RenderOptions {
  partOfDay: PartOfDay;
  accent: string;
  ownerAvatar: AvatarId;
  /** Device pixels per logical pixel; always a whole number. */
  scale: number;
}

interface DeskLayer {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
}

export class OfficeRenderer {
  private background: HTMLCanvasElement | null = null;
  private desks: DeskLayer[] = [];
  private stairFront: DeskLayer | null = null;
  private backgroundKey = '';
  private readonly sprites = new Map<string, HTMLCanvasElement | null>();

  private ensureBackground(opts: BackgroundOptions): HTMLCanvasElement | null {
    const key = `${opts.partOfDay}|${opts.accent}`;
    if (this.background && this.backgroundKey === key) return this.background;

    const canvas = createCanvas(LOGICAL_W, LOGICAL_H);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    paintBackground(ctx, opts);

    this.desks = [];
    for (const piece of deskPieces(opts)) {
      const layer = createCanvas(piece.rect.w, piece.rect.h);
      const layerCtx = layer.getContext('2d');
      if (!layerCtx) continue;
      piece.paint(new Pen(layerCtx, -piece.rect.x, -piece.rect.y));
      this.desks.push({ canvas: layer, x: piece.rect.x, y: piece.rect.y });
    }

    const front = createCanvas(STAIR_FOREGROUND_RECT.w, STAIR_FOREGROUND_RECT.h);
    const frontCtx = front.getContext('2d');
    if (frontCtx) paintStairForeground(new Pen(frontCtx, -STAIR_FOREGROUND_RECT.x, -STAIR_FOREGROUND_RECT.y));
    this.stairFront = { canvas: front, x: STAIR_FOREGROUND_RECT.x, y: STAIR_FOREGROUND_RECT.y };

    this.background = canvas;
    this.backgroundKey = key;
    return canvas;
  }

  private sprite(key: string, build: () => HTMLCanvasElement | null): HTMLCanvasElement | null {
    const cached = this.sprites.get(key);
    if (cached !== undefined) return cached;
    const made = build();
    this.sprites.set(key, made);
    return made;
  }

  private look(actor: ActorFrame, ownerAvatar: AvatarId): { key: string; look: Appearance } {
    if (actor.kind === 'owner') return { key: `owner:${ownerAvatar}`, look: OWNER_LOOKS[ownerAvatar] };
    const id = actor.id as AssistantId;
    return { key: id, look: ASSISTANT_LOOKS[id] };
  }

  private drawActor(ctx: Ctx2D, actor: ActorFrame, ownerAvatar: AvatarId): void {
    const { key, look } = this.look(actor, ownerAvatar);
    const sprite = this.sprite(`c|${key}|${actor.anim}|${actor.frame}|${actor.facing}`, () =>
      gridToCanvas(buildCharacter(look, actor.anim, actor.frame, actor.facing)),
    );
    if (sprite) ctx.drawImage(sprite, actor.x - ANCHOR_X, actor.y - ANCHOR_Y);
  }

  private drawIcon(ctx: Ctx2D, actor: ActorFrame): void {
    if (!actor.icon) return;
    const frame = actor.icon === 'think' ? actor.iconFrame % 4 : actor.icon === 'queued' ? actor.iconFrame % 3 : actor.icon === 'paused' ? Math.floor(actor.iconFrame / 3) % 2 : 0;
    const name = actor.icon;
    const sprite = this.sprite(`i|${name}|${frame}`, () => gridToCanvas(buildIcon(name, frame)));
    if (!sprite) return;
    const lift = actor.anim === 'error' ? 1 : 0;
    ctx.drawImage(sprite, actor.x - Math.floor(ICON_W / 2) + (actor.icon === 'think' ? 6 * actor.facing : 0), actor.y - HEAD_TOP - ICON_H - 2 + lift);
  }

  /** Paint one frame. The context is left scaled; callers do not need to reset it. */
  draw(ctx: Ctx2D, frame: SceneFrame, opts: RenderOptions): void {
    const background = this.ensureBackground({ partOfDay: opts.partOfDay, accent: opts.accent });
    if (!background) return;

    ctx.setTransform(opts.scale, 0, 0, opts.scale, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(background, 0, 0);
    const pen = new Pen(ctx);

    const byDepth = (a: ActorFrame, b: ActorFrame): number => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);
    const onStairs = frame.actors.filter((a) => a.layer === 'stairs').sort(byDepth);
    const atDesks = frame.actors.filter((a) => a.layer === 'desk').sort(byDepth);
    const onFloor = frame.actors.filter((a) => a.layer === 'floor').sort(byDepth);

    // 1. Anyone on the stair, then the hall floor in front of the stair.
    if (onStairs.length > 0) {
      for (const actor of onStairs) this.drawActor(ctx, actor, opts.ownerAvatar);
      if (this.stairFront) ctx.drawImage(this.stairFront.canvas, this.stairFront.x, this.stairFront.y);
    }

    // 2. People behind desks, then the desks over them.
    if (atDesks.length > 0) {
      for (const actor of atDesks) this.drawActor(ctx, actor, opts.ownerAvatar);
      for (const desk of this.desks) ctx.drawImage(desk.canvas, desk.x, desk.y);
    }

    // 3. Things on desks that reflect real state: lit screens and the owner's tray.
    for (const roomId of frame.litRooms) {
      for (const s of ROOMS[roomId].station.screens) {
        pen.r(s.x, s.y, s.w, s.h, C.screen);
        const scroll = Math.floor(frame.time / 420);
        for (let row = 0; row < 3; row++) {
          const len = 2 + ((row * 3 + scroll * (row + 1)) % Math.max(1, s.w - 3));
          pen.r(s.x + 1, s.y + 1 + row * 2, Math.min(len, s.w - 2), 1, C.screenDeep);
        }
      }
    }
    if (frame.trayPapers > 0) {
      const t = OWNER_DESK.tray;
      const h = 1 + frame.trayPapers;
      pen.r(t.x + 1, t.y - h, t.w - 2, h + 1, C.outline);
      pen.r(t.x + 2, t.y - h + 1, t.w - 4, h, C.paper);
      for (let i = 1; i < frame.trayPapers; i++) pen.r(t.x + 2, t.y - h + 1 + i, t.w - 4, 1, i % 2 === 1 ? C.paperShade : C.paper);
      pen.r(t.x + 3, t.y - h + 1, 3, 1, C.attention);
    }

    // 4. Everyone on the walk line, nearest last, each with a soft contact shadow.
    for (const actor of onFloor) {
      ctx.fillStyle = 'rgba(43, 45, 54, 0.22)';
      ctx.fillRect(actor.x - 5, actor.y + 1, 10, 1);
      this.drawActor(ctx, actor, opts.ownerAvatar);
    }

    // 5. Status marks last so nothing covers them.
    for (const actor of frame.actors) this.drawIcon(ctx, actor);
  }
}
