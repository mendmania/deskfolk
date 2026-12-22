import { C } from './palette.ts';

/**
 * Pixel-map helpers. A PixelGrid is a tiny image held as colour strings so
 * sprites can be composed, outlined, tinted and mirrored without a canvas
 * (which keeps the character code testable).
 */
export class PixelGrid {
  readonly w: number;
  readonly h: number;
  private readonly cells: (string | null)[];

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.cells = new Array<string | null>(w * h).fill(null);
  }

  get(x: number, y: number): string | null {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.cells[y * this.w + x] ?? null;
  }

  set(x: number, y: number, color: string | null): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.cells[y * this.w + x] = color;
  }

  rect(x: number, y: number, w: number, h: number, color: string | null): void {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, color);
  }

  /** Paint rows described as strings; each character is looked up in `key` ('.' and ' ' are transparent). */
  stamp(x: number, y: number, rows: readonly string[], key: Readonly<Record<string, string>>): void {
    rows.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) {
        const ch = row[dx];
        if (ch === undefined || ch === '.' || ch === ' ') continue;
        const color = key[ch];
        if (color !== undefined) this.set(x + dx, y + dy, color);
      }
    });
  }

  /** Surround the silhouette with a one-pixel outline (4-neighbourhood). */
  outline(color: string = C.outline): this {
    const edge: number[] = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y) !== null) continue;
        if (this.get(x - 1, y) !== null || this.get(x + 1, y) !== null || this.get(x, y - 1) !== null || this.get(x, y + 1) !== null) {
          edge.push(y * this.w + x);
        }
      }
    }
    for (const i of edge) this.cells[i] = color;
    return this;
  }

  flipX(): PixelGrid {
    const out = new PixelGrid(this.w, this.h);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) out.set(this.w - 1 - x, y, this.get(x, y));
    return out;
  }

  /** Recolour every pixel; return null to make a pixel transparent. */
  map(fn: (color: string, x: number, y: number) => string | null): PixelGrid {
    const out = new PixelGrid(this.w, this.h);
    this.forEach((color, x, y) => out.set(x, y, fn(color, x, y)));
    return out;
  }

  forEach(fn: (color: string, x: number, y: number) => void): void {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const c = this.get(x, y);
        if (c !== null) fn(c, x, y);
      }
    }
  }

  count(): number {
    let n = 0;
    this.forEach(() => {
      n++;
    });
    return n;
  }

  /** A stable text form, handy for comparing frames in tests. */
  signature(): string {
    return this.cells.map((c) => c ?? '-').join('');
  }
}

export type Ctx2D = CanvasRenderingContext2D;

/** Integer-pixel drawing on a 2D context, with an origin so furniture can be drawn in local coordinates. */
export class Pen {
  private readonly ctx: Ctx2D;
  private readonly ox: number;
  private readonly oy: number;

  constructor(ctx: Ctx2D, ox = 0, oy = 0) {
    this.ctx = ctx;
    this.ox = ox;
    this.oy = oy;
  }

  at(dx: number, dy: number): Pen {
    return new Pen(this.ctx, this.ox + dx, this.oy + dy);
  }

  r(x: number, y: number, w: number, h: number, color: string): void {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(Math.round(this.ox + x), Math.round(this.oy + y), Math.round(w), Math.round(h));
  }

  px(x: number, y: number, color: string): void {
    this.r(x, y, 1, 1, color);
  }

  /** A filled box with a one-pixel outline drawn inside its bounds. */
  box(x: number, y: number, w: number, h: number, fill: string, line: string = C.outline): void {
    this.r(x, y, w, h, line);
    this.r(x + 1, y + 1, w - 2, h - 2, fill);
  }

  /** A box whose four corner pixels are left open, for a softer silhouette. */
  softBox(x: number, y: number, w: number, h: number, fill: string, line: string = C.outline): void {
    this.r(x + 1, y, w - 2, h, line);
    this.r(x, y + 1, w, h - 2, line);
    this.r(x + 1, y + 1, w - 2, h - 2, fill);
  }

  /** Run `paint` with drawing limited to a rectangle. */
  clipped(x: number, y: number, w: number, h: number, paint: () => void): void {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(Math.round(this.ox + x), Math.round(this.oy + y), Math.round(w), Math.round(h));
    this.ctx.clip();
    paint();
    this.ctx.restore();
  }

  grid(x: number, y: number, grid: PixelGrid): void {
    grid.forEach((color, gx, gy) => this.px(x + gx, y + gy, color));
  }
}

export function createCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

export function gridToCanvas(grid: PixelGrid): HTMLCanvasElement | null {
  const canvas = createCanvas(grid.w, grid.h);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  new Pen(ctx).grid(0, 0, grid);
  return canvas;
}

/** A small deterministic pseudo-random sequence so procedural details never change between renders. */
export function sequence(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
