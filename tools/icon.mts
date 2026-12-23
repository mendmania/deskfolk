#!/usr/bin/env tsx
// Draws the app icon from the office's own people and colours:
//   pnpm exec tsx tools/icon.mts        writes apps/desktop/build/icon.png; electron-builder makes the .icns and .ico from it
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { ASSISTANT_LOOKS, buildCharacter } from '../apps/desktop/src/renderer/office/characters.ts';
import { C } from '../apps/desktop/src/renderer/office/palette.ts';

const SIZE = 1024;
/** 32 cells across: the drawing stays sharp at every size a Mac shows, down to one pixel per cell. */
const CELLS = 32;
const WALL = '#16685A';
/** Apple's grid for a Mac icon: an 824 px rounded square in the middle of 1024. */
const HALF = 412;
const RADIUS = 185;

const cells = Array.from({ length: CELLS }, () => Array<string>(CELLS).fill(WALL));

function box(x: number, y: number, w: number, h: number, color: string): void {
  for (const row of cells.slice(y, y + h)) row.fill(color, x, x + w);
}

function scene(): void {
  buildCharacter(ASSISTANT_LOOKS['chief-of-staff'], 'idle', 0, 1).forEach((color, x, y) => box(x + 6, y + 2, 1, 1, color));
  box(0, 22, CELLS, 1, C.outline);
  box(0, 23, CELLS, 1, C.woodPale);
  box(0, 24, CELLS, 8, C.wood);
  box(9, 20, 14, 8, C.outline);
  box(10, 21, 12, 6, C.paper);
  for (let i = 0; i < 6; i++) {
    box(10 + i, 21 + Math.min(i, 3), 1, 1, C.ink);
    box(21 - i, 21 + Math.min(i, 3), 1, 1, C.ink);
  }
}

/** How much of a pixel lies inside the rounded square, from 0 to 1. */
function coverage(x: number, y: number): number {
  const dx = Math.abs(x + 0.5 - SIZE / 2) - (HALF - RADIUS);
  const dy = Math.abs(y + 0.5 - SIZE / 2) - (HALF - RADIUS);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - RADIUS;
  return Math.min(1, Math.max(0, 0.5 - outside));
}

function pixels(): Uint8Array {
  const out = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const color = cells[Math.floor((y * CELLS) / SIZE)]?.[Math.floor((x * CELLS) / SIZE)] ?? WALL;
      const at = (y * SIZE + x) * 4;
      out.set(Buffer.from(color.slice(1), 'hex'), at);
      out[at + 3] = Math.round(255 * coverage(x, y));
    }
  }
  return out;
}

function png(size: number, rgba: Uint8Array): Buffer {
  const number = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([number(data.length), body, number(crc32(body))]);
  };
  const rows = Array.from({ length: size }, (_, y) => Buffer.concat([Buffer.alloc(1), rgba.subarray(y * size * 4, (y + 1) * size * 4)]));
  const eightBitRgba = Buffer.from([8, 6, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', Buffer.concat([number(size), number(size), eightBitRgba])),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

scene();
const file = join(dirname(fileURLToPath(import.meta.url)), '../apps/desktop/build/icon.png');
writeFileSync(file, png(SIZE, pixels()));
console.log(file);
