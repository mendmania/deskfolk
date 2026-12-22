import type { AssistantId, AvatarId } from '@deskfolk/core/contracts';
import { C, mix, shade } from './palette.ts';
import { PixelGrid } from './sprites.ts';

/**
 * The character sprite system: small paper-doll figures composed from layers
 * (legs, torso, arms, head, hair, accessories, a held prop) with palette
 * swaps, then outlined. Every frame is drawn procedurally; there are no image
 * files. Sprites are built facing right and mirrored for the other direction.
 */

export const SPRITE_W = 20;
export const SPRITE_H = 30;
/** The pixel of the sprite that sits on the character's position (between the feet, on the shoe row). */
export const ANCHOR_X = 10;
export const ANCHOR_Y = 27;
/** Rows above the anchor where the hair starts, for placing icons and bubbles. */
export const HEAD_TOP = 21;

export type HairStyle = 'crop' | 'swoop' | 'bob' | 'long' | 'bun' | 'curly' | 'ponytail';
export type TopStyle = 'plain' | 'jacket' | 'vest' | 'overalls';
export type Accessory = 'glasses' | 'headset' | 'scarf' | 'cap' | 'hairband' | 'beard';

export interface Appearance {
  skin: string;
  hair: string;
  hairStyle: HairStyle;
  top: string;
  topStyle: TopStyle;
  shirt: string;
  bottom: string;
  bottomStyle: 'trousers' | 'skirt';
  shoes: string;
  accessories: readonly Accessory[];
  accessoryColor: string;
}

export type AnimName = 'idle' | 'walk' | 'type' | 'read' | 'think' | 'wait' | 'review' | 'carry' | 'ask' | 'error' | 'paused';
export type IconName = 'done' | 'error' | 'ask' | 'paused' | 'think' | 'queued';

/** Animations that depict work. The engine may only choose these while a real job is running. */
export const WORK_ANIMS: readonly AnimName[] = ['type', 'read', 'think', 'review', 'carry'];

/** Frames per animation and how long each frame is held, in milliseconds. */
export const ANIM_TIMING: Record<AnimName, { frames: number; hold: number }> = {
  idle: { frames: 2, hold: 1500 },
  walk: { frames: 4, hold: 130 },
  carry: { frames: 4, hold: 130 },
  type: { frames: 4, hold: 210 },
  read: { frames: 4, hold: 900 },
  review: { frames: 4, hold: 800 },
  think: { frames: 4, hold: 550 },
  wait: { frames: 8, hold: 520 },
  ask: { frames: 2, hold: 700 },
  error: { frames: 1, hold: 1000 },
  paused: { frames: 2, hold: 1800 },
};

const SKIN = { light: '#E9C7A6', warm: '#D9AE86', olive: '#C99F78', brown: '#A27252', deep: '#80583F' } as const;
const HAIR = {
  auburn: '#8A4B3A',
  dark: '#3B3340',
  brown: '#6A4A36',
  grey: '#A9ABB0',
  blond: '#D8B872',
  black: '#2F2E38',
  copper: '#B5653E',
  chestnut: '#57382C',
} as const;
const SHOES = '#3A3D47';

export const ASSISTANT_LOOKS: Record<AssistantId, Appearance> = {
  // Vera: tidy bun, sage jacket, reception headset.
  'chief-of-staff': {
    skin: SKIN.light,
    hair: HAIR.auburn,
    hairStyle: 'bun',
    top: '#5E7B6B',
    topStyle: 'jacket',
    shirt: C.paper,
    bottom: '#3F4452',
    bottomStyle: 'skirt',
    shoes: SHOES,
    accessories: ['headset'],
    accessoryColor: '#3A3D47',
  },
  // Bram: curls, beard, glasses, dusty-blue cardigan.
  research: {
    skin: SKIN.warm,
    hair: HAIR.brown,
    hairStyle: 'curly',
    top: '#5F7A99',
    topStyle: 'jacket',
    shirt: '#E3DCC8',
    bottom: '#5A4E44',
    bottomStyle: 'trousers',
    shoes: SHOES,
    accessories: ['beard', 'glasses'],
    accessoryColor: '#3A3D47',
  },
  // Lule: long dark hair, ochre top, rust scarf.
  communication: {
    skin: SKIN.olive,
    hair: HAIR.black,
    hairStyle: 'long',
    top: '#C79A3F',
    topStyle: 'plain',
    shirt: C.paper,
    bottom: '#4A4E5A',
    bottomStyle: 'skirt',
    shoes: SHOES,
    accessories: ['scarf'],
    accessoryColor: '#A4553C',
  },
  // Tomor: cap and slate overalls.
  operations: {
    skin: SKIN.brown,
    hair: HAIR.black,
    hairStyle: 'crop',
    top: '#4F6272',
    topStyle: 'overalls',
    shirt: '#D8CDB4',
    bottom: '#4F6272',
    bottomStyle: 'trousers',
    shoes: '#5A4E44',
    accessories: ['cap'],
    accessoryColor: '#69717A',
  },
  // Ilir: grey side-parted hair, glasses, dark green waistcoat.
  quality: {
    skin: SKIN.light,
    hair: HAIR.grey,
    hairStyle: 'swoop',
    top: '#3F5B4E',
    topStyle: 'vest',
    shirt: C.paper,
    bottom: '#3A3D47',
    bottomStyle: 'trousers',
    shoes: SHOES,
    accessories: ['glasses'],
    accessoryColor: '#3A3D47',
  },
  // Dita: dark bob with a pale hairband, plum top.
  scheduling: {
    skin: SKIN.deep,
    hair: HAIR.dark,
    hairStyle: 'bob',
    top: '#8C6F8E',
    topStyle: 'plain',
    shirt: C.paper,
    bottom: '#4F4A5E',
    bottomStyle: 'trousers',
    shoes: SHOES,
    accessories: ['hairband'],
    accessoryColor: '#E3C98A',
  },
};

export const OWNER_LOOKS: Record<AvatarId, Appearance> = {
  cedar: {
    skin: SKIN.warm,
    hair: HAIR.chestnut,
    hairStyle: 'crop',
    top: '#9A5B3C',
    topStyle: 'jacket',
    shirt: C.paper,
    bottom: '#3F4F45',
    bottomStyle: 'trousers',
    shoes: SHOES,
    accessories: [],
    accessoryColor: C.outline,
  },
  iris: {
    skin: SKIN.brown,
    hair: '#33293F',
    hairStyle: 'bob',
    top: '#6E62A8',
    topStyle: 'plain',
    shirt: C.paper,
    bottom: '#3A3D47',
    bottomStyle: 'trousers',
    shoes: SHOES,
    accessories: [],
    accessoryColor: C.outline,
  },
  sky: {
    skin: SKIN.light,
    hair: HAIR.blond,
    hairStyle: 'swoop',
    top: '#6FA3C7',
    topStyle: 'jacket',
    shirt: C.paper,
    bottom: '#4A5568',
    bottomStyle: 'trousers',
    shoes: SHOES,
    accessories: [],
    accessoryColor: C.outline,
  },
  coral: {
    skin: SKIN.olive,
    hair: HAIR.copper,
    hairStyle: 'ponytail',
    top: '#D0705A',
    topStyle: 'plain',
    shirt: C.paper,
    bottom: '#4A4E5A',
    bottomStyle: 'skirt',
    shoes: SHOES,
    accessories: [],
    accessoryColor: C.outline,
  },
};

type ArmMode = 'down' | 'short' | 'deskLow' | 'deskHigh' | 'hold' | 'chin' | 'raise' | 'raiseWave' | 'carry';
type LegMode = 'stand' | 'tap' | 'strideA' | 'strideB' | 'pass';
type EyeMode = 'open' | 'down' | 'up' | 'closed';
type PropMode = 'none' | 'paper' | 'paperUp' | 'book' | 'bookTurn' | 'carry';

interface Pose {
  /** Looking toward the facing direction (three-quarter view) rather than straight out. */
  side: boolean;
  /** Upper-body offset in pixels (breathing, the dip of a stride). */
  bob: number;
  headDx: number;
  headDy: number;
  eyes: EyeMode;
  legs: LegMode;
  /** The arm on the far side of the facing direction, and the one on the near side. */
  armBack: ArmMode;
  armFront: ArmMode;
  prop: PropMode;
  grey: boolean;
}

const BASE: Pose = {
  side: false,
  bob: 0,
  headDx: 0,
  headDy: 0,
  eyes: 'open',
  legs: 'stand',
  armBack: 'down',
  armFront: 'down',
  prop: 'none',
  grey: false,
};

export function poseFor(anim: AnimName, frame: number): Pose {
  const f = ((frame % ANIM_TIMING[anim].frames) + ANIM_TIMING[anim].frames) % ANIM_TIMING[anim].frames;
  switch (anim) {
    case 'idle':
      return { ...BASE, bob: f };
    case 'walk':
    case 'carry': {
      const legs: LegMode = f === 0 ? 'strideA' : f === 2 ? 'strideB' : 'pass';
      const stride = f === 0 || f === 2;
      const carrying = anim === 'carry';
      return {
        ...BASE,
        side: true,
        bob: stride ? 1 : 0,
        legs,
        armBack: f === 0 ? 'short' : 'down',
        armFront: carrying ? 'carry' : f === 2 ? 'short' : 'down',
        prop: carrying ? 'carry' : 'none',
      };
    }
    case 'type':
      return {
        ...BASE,
        side: true,
        armBack: f === 0 || f === 3 ? 'deskLow' : 'deskHigh',
        armFront: f === 1 || f === 3 ? 'deskLow' : 'deskHigh',
      };
    case 'read':
      return { ...BASE, eyes: 'down', armBack: 'hold', armFront: 'hold', prop: f === 3 ? 'bookTurn' : 'book', bob: f === 1 ? 1 : 0 };
    case 'review':
      return { ...BASE, eyes: 'down', armBack: 'hold', armFront: 'hold', prop: f === 1 ? 'paperUp' : 'paper', headDx: f === 3 ? 1 : 0 };
    case 'think':
      return { ...BASE, eyes: 'up', armFront: 'chin', headDx: f >= 2 ? 1 : 0 };
    case 'wait':
      return { ...BASE, side: f === 7, eyes: f === 7 ? 'up' : 'open', legs: f === 4 || f === 6 ? 'tap' : 'stand', bob: f === 2 ? 1 : 0 };
    case 'ask':
      return { ...BASE, armFront: f === 0 ? 'raise' : 'raiseWave' };
    case 'error':
      return { ...BASE, bob: 1, headDy: 2, headDx: 1, eyes: 'closed' };
    case 'paused':
      return { ...BASE, headDy: 1, eyes: 'closed', grey: true, bob: f };
  }
}

function drawLegs(g: PixelGrid, a: Appearance, mode: LegMode, bob: number): void {
  const skirt = a.bottomStyle === 'skirt';
  const near = skirt ? a.skin : a.bottom;
  const far = shade(near, -0.2);
  const top = 23;
  const shoeFar = shade(a.shoes, -0.15);

  const leg = (x: number, from: number, color: string, w = 3): void => g.rect(x, from, w, 27 - from, color);

  switch (mode) {
    case 'stand':
    case 'tap':
      leg(6, top, near);
      leg(11, top, near);
      g.rect(6, 27, 3, 1, a.shoes);
      g.rect(11, 27, mode === 'tap' ? 4 : 3, 1, a.shoes);
      if (mode === 'tap') g.set(14, 26, a.shoes);
      break;
    case 'strideA':
    case 'strideB': {
      const frontNear = mode === 'strideA';
      leg(5, top + 1, frontNear ? far : near);
      leg(12, top + 1, frontNear ? near : far);
      g.rect(4, 27, 4, 1, frontNear ? shoeFar : a.shoes);
      g.rect(12, 27, 4, 1, frontNear ? a.shoes : shoeFar);
      break;
    }
    case 'pass':
      leg(7, top, far);
      leg(10, top, near);
      g.rect(7, 26, 3, 1, shoeFar);
      g.rect(7, 27, 3, 1, null);
      g.rect(10, 27, 4, 1, a.shoes);
      break;
  }

  if (skirt) {
    const stride = mode === 'strideA' || mode === 'strideB';
    g.rect(stride ? 5 : 6, top + bob, stride ? 10 : 8, 2, a.bottom);
    g.rect(stride ? 5 : 6, top + bob + 1, stride ? 10 : 8, 1, shade(a.bottom, -0.15));
  }
}

function sleeveColor(a: Appearance): string {
  return a.topStyle === 'vest' || a.topStyle === 'overalls' ? shade(a.shirt, -0.1) : shade(a.top, -0.14);
}

function drawTorso(g: PixelGrid, a: Appearance, dy: number): void {
  const y = 16 + dy;
  g.rect(6, y, 8, 7, a.top);
  switch (a.topStyle) {
    case 'plain':
      g.rect(6, y + 6, 8, 1, shade(a.top, -0.12));
      g.rect(9, y, 2, 1, shade(a.top, 0.25));
      break;
    case 'jacket':
      g.rect(9, y, 2, 5, a.shirt);
      g.set(8, y, shade(a.top, 0.2));
      g.set(11, y, shade(a.top, 0.2));
      g.rect(6, y + 6, 8, 1, shade(a.top, -0.12));
      break;
    case 'vest':
      g.rect(9, y, 2, 3, a.shirt);
      g.rect(9, y + 3, 2, 4, shade(a.top, -0.15));
      break;
    case 'overalls':
      g.rect(6, y, 8, 7, a.shirt);
      g.rect(7, y + 2, 6, 5, a.bottom);
      g.rect(7, y, 1, 2, a.bottom);
      g.rect(12, y, 1, 2, a.bottom);
      g.set(9, y + 3, shade(a.bottom, 0.3));
      g.set(10, y + 3, shade(a.bottom, 0.3));
      break;
  }
}

function drawArm(g: PixelGrid, a: Appearance, which: 'back' | 'front', mode: ArmMode, dy: number): void {
  const x = which === 'back' ? 5 : 14;
  const inward = which === 'back' ? 1 : -1;
  const out = -inward;
  const sleeve = sleeveColor(a);
  const y = 16 + dy;
  switch (mode) {
    case 'down':
      g.rect(x, y, 1, 5, sleeve);
      g.set(x, y + 5, a.skin);
      break;
    case 'short':
      g.rect(x, y, 1, 4, sleeve);
      g.set(x, y + 4, a.skin);
      break;
    case 'deskLow':
      g.rect(x, y, 1, 5, sleeve);
      g.set(x + inward, y + 4, sleeve);
      g.set(x + 2 * inward, y + 4, a.skin);
      break;
    case 'deskHigh':
      g.rect(x, y, 1, 4, sleeve);
      g.set(x + inward, y + 3, sleeve);
      g.set(x + 2 * inward, y + 3, a.skin);
      break;
    case 'hold':
      g.rect(x, y, 1, 1, sleeve);
      g.set(x, y + 1, a.skin);
      break;
    case 'chin':
      g.rect(x, y, 1, 3, sleeve);
      g.set(x + inward, y, sleeve);
      g.set(x + inward, y - 1, a.skin);
      break;
    case 'raise':
    case 'raiseWave':
      g.set(x, y, sleeve);
      g.rect(x + out, y - 3, 1, 3, sleeve);
      g.rect(x + (mode === 'raise' ? out : 2 * out), y - 5, 1, 2, a.skin);
      break;
    case 'carry':
      g.rect(x, y, 1, 3, sleeve);
      g.set(x, y + 3, a.skin);
      break;
  }
}

type Cells = [x: number, y: number][];

function span(y: number, x0: number, x1: number): Cells {
  const out: Cells = [];
  for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
}

function column(x: number, y0: number, y1: number): Cells {
  const out: Cells = [];
  for (let y = y0; y <= y1; y++) out.push([x, y]);
  return out;
}

/** Hair as a list of cells for a head whose top-left is (5, 7), facing right when `side` is true. */
function hairCells(style: HairStyle, side: boolean): Cells {
  const cap: Cells = [...span(7, 6, 13), ...span(8, 5, 14), ...span(9, 5, 14)];
  switch (style) {
    case 'crop':
      return side ? [...cap, ...span(10, 5, 6), ...column(5, 11, 12)] : [...cap, [5, 10], [14, 10]];
    case 'swoop':
      return side
        ? [...cap, ...span(10, 5, 11), ...span(11, 5, 6), ...column(5, 12, 13)]
        : [...cap, ...span(10, 5, 10), ...span(11, 5, 7), [14, 10]];
    case 'bob':
      return side
        ? [...cap, ...span(10, 5, 13), ...column(5, 11, 15), ...column(6, 11, 14), ...column(4, 12, 15), [14, 10]]
        : [...cap, ...span(10, 5, 14), ...column(5, 11, 15), ...column(14, 11, 15), ...column(4, 12, 15), ...column(15, 12, 15)];
    case 'long':
      return side
        ? [...cap, ...span(10, 5, 8), ...column(5, 11, 19), ...column(6, 11, 15), ...column(4, 12, 18), ...column(14, 10, 10)]
        : [...cap, ...span(10, 5, 7), ...span(10, 12, 14), ...column(5, 11, 19), ...column(14, 11, 19), ...column(4, 12, 18), ...column(15, 12, 18)];
    case 'bun':
      return [...cap, ...span(4, 8, 11), ...span(5, 7, 12), ...span(6, 7, 12), ...(side ? [...span(10, 5, 6), ...column(5, 11, 12)] : ([[5, 10], [14, 10]] as Cells))];
    case 'curly':
      return [
        ...span(6, 6, 7),
        ...span(6, 9, 10),
        ...span(6, 12, 13),
        ...span(7, 4, 15),
        ...span(8, 4, 15),
        ...span(9, 4, 15),
        ...span(10, 4, 5),
        [4, 11],
        ...(side ? ([[5, 11], [4, 12], [14, 10]] as Cells) : ([[14, 10], [15, 10], [15, 11]] as Cells)),
      ];
    case 'ponytail':
      return [...cap, ...span(10, 5, side ? 6 : 5), ...(side ? column(5, 11, 12) : ([[14, 10]] as Cells)), ...column(4, 9, 12), ...column(3, 10, 14)];
  }
}

function drawHead(g: PixelGrid, a: Appearance, pose: Pose): void {
  const dx = pose.headDx;
  const dy = pose.bob + pose.headDy;
  const put = (x: number, y: number, color: string): void => g.set(x + dx, y + dy, color);

  for (let y = 7; y <= 15; y++) {
    const rounded = y === 7 || y === 15;
    for (let x = rounded ? 6 : 5; x <= (rounded ? 13 : 14); x++) put(x, y, a.skin);
  }
  // A touch of shade under the fringe and on the cheek keeps the face from looking flat.
  put(pose.side ? 6 : 5, 14, shade(a.skin, -0.1));
  if (!pose.side) put(14, 14, shade(a.skin, -0.1));

  const hairDark = shade(a.hair, -0.18);
  for (const [x, y] of hairCells(a.hairStyle, pose.side)) put(x, y, y >= 10 || x <= 5 ? hairDark : a.hair);
  put(8, 8, shade(a.hair, 0.22));
  put(9, 8, shade(a.hair, 0.22));

  const e1 = pose.side ? 8 : 7;
  const e2 = pose.side ? 13 : 12;
  const eye = C.outline;
  const eyeRows: number[] = pose.eyes === 'open' ? [12, 13] : pose.eyes === 'up' ? [11, 12] : pose.eyes === 'down' ? [13] : [13];
  const eyeColor = pose.eyes === 'closed' ? shade(a.skin, -0.5) : eye;
  for (const row of eyeRows) {
    put(e1, row, eyeColor);
    put(e2, row, eyeColor);
  }
  if (pose.eyes === 'closed') {
    put(e1 - 1, 13, eyeColor);
    put(e2 - 1, 13, eyeColor);
  }

  for (const acc of a.accessories) {
    switch (acc) {
      case 'beard': {
        const beard = shade(a.hair, -0.05);
        for (let x = 6; x <= 13; x++) put(x, 15, beard);
        put(5, 14, beard);
        put(6, 14, beard);
        put(13, 14, beard);
        put(14, 14, beard);
        put(5, 13, beard);
        if (!pose.side) put(14, 13, beard);
        break;
      }
      case 'glasses': {
        const frame = a.accessoryColor;
        const lens = mix(a.skin, '#E6EEF1', 0.7);
        for (const e of [e1, e2]) {
          for (const lx of [e - 1, e + 1]) {
            if (lx > 14) continue;
            put(lx, 12, lens);
            put(lx, 13, lens);
          }
          for (let lx = e - 1; lx <= Math.min(14, e + 1); lx++) put(lx, 11, frame);
        }
        put(e1 + 2, 12, frame);
        if (e2 - 2 > e1 + 2) put(e2 - 2, 12, frame);
        break;
      }
      case 'headset': {
        const band = a.accessoryColor;
        for (let x = 6; x <= 13; x++) put(x, 6, band);
        put(5, 7, band);
        put(14, 7, band);
        g.rect(4 + dx, 10 + dy, 1, 3, band);
        if (!pose.side) g.rect(15 + dx, 10 + dy, 1, 3, band);
        put(5, 13, band);
        put(6, 14, band);
        put(7, 14, C.metalLight);
        break;
      }
      case 'cap': {
        const cap = a.accessoryColor;
        for (let x = 6; x <= 13; x++) put(x, 6, cap);
        for (let x = 5; x <= 14; x++) {
          put(x, 7, cap);
          put(x, 8, cap);
        }
        const brim = shade(cap, -0.25);
        for (let x = 5; x <= (pose.side ? 16 : 14); x++) put(x, 9, brim);
        put(9, 7, shade(cap, 0.25));
        put(10, 7, shade(cap, 0.25));
        break;
      }
      case 'hairband':
        for (let x = 5; x <= 14; x++) put(x, 8, a.accessoryColor);
        break;
      case 'scarf':
        break;
    }
  }
}

function drawScarf(g: PixelGrid, a: Appearance, dy: number): void {
  g.rect(6, 16 + dy, 8, 1, a.accessoryColor);
  g.rect(11, 17 + dy, 2, 3, shade(a.accessoryColor, -0.12));
}

function drawProp(g: PixelGrid, mode: PropMode, dy: number): void {
  switch (mode) {
    case 'none':
      return;
    case 'paper':
    case 'paperUp': {
      const y = (mode === 'paperUp' ? 16 : 17) + dy;
      g.rect(7, y, 6, 5, C.paper);
      g.rect(8, y + 1, 4, 1, C.ink);
      g.rect(8, y + 3, 3, 1, C.ink);
      g.rect(7, y + 4, 6, 1, C.paperShade);
      return;
    }
    case 'book':
    case 'bookTurn': {
      const y = 17 + dy;
      const cover = '#8C5A4E';
      g.rect(6, y, 8, 4, cover);
      g.rect(7, y, 6, 3, C.paper);
      g.rect(9, y, 2, 3, C.paperShade);
      g.set(7, y + 1, C.ink);
      g.set(8, y + 1, C.ink);
      g.set(11, y + 1, C.ink);
      g.set(12, y + 1, C.ink);
      if (mode === 'bookTurn') {
        g.rect(10, y - 1, 3, 1, C.paper);
        g.set(12, y + 1, C.paper);
      }
      return;
    }
    case 'carry': {
      const y = 16 + dy;
      g.rect(13, y, 5, 6, C.paper);
      g.rect(14, y + 1, 3, 1, C.ink);
      g.rect(14, y + 3, 2, 1, C.ink);
      g.rect(13, y + 5, 5, 1, C.paperShade);
      g.set(13, y + 3, C.paperShade);
      return;
    }
  }
}

const GREY = '#9A9DA3';

/** Build one frame of a character. Pure: the same arguments always give the same pixels. */
export function buildCharacter(a: Appearance, anim: AnimName, frame: number, facing: 1 | -1): PixelGrid {
  const pose = poseFor(anim, frame);
  const g = new PixelGrid(SPRITE_W, SPRITE_H);

  drawLegs(g, a, pose.legs, pose.bob);
  drawTorso(g, a, pose.bob);
  drawArm(g, a, 'back', pose.armBack, pose.bob);
  drawArm(g, a, 'front', pose.armFront, pose.bob);
  if (a.accessories.includes('scarf')) drawScarf(g, a, pose.bob);
  drawHead(g, a, pose);
  drawProp(g, pose.prop, pose.bob);
  g.outline(C.outline);

  const toned = pose.grey ? g.map((color) => (color === C.outline ? color : mix(color, GREY, 0.55))) : g;
  return facing === -1 ? toned.flipX() : toned;
}

const ICON_KEYS: Record<string, string> = {
  a: C.attention,
  e: C.error,
  g: C.done,
  p: C.paper,
  o: C.outline,
  i: C.ink,
  s: C.paperShade,
};

const ICONS: Record<Exclude<IconName, 'think' | 'paused' | 'queued'>, readonly string[]> = {
  ask: ['.aaaaa.', 'aaaoaaa', 'aaaoaaa', 'aaaoaaa', 'aaaaaaa', 'aaaoaaa', '.aaaaa.', '...a...'],
  error: ['.eeeee.', 'eeepeee', 'eeepeee', 'eeepeee', 'eeeeeee', 'eeepeee', '.eeeee.', '...e...'],
  done: ['.ggggg.', 'ggggggg', 'gggggpg', 'ggggpgg', 'gpgpggg', 'ggpgggg', '.ggggg.', '...g...'],
};

export const ICON_W = 11;
export const ICON_H = 11;

/** Small status marks shown above a character's head. Drawn on an 11 x 11 grid, bottom-centre anchored. */
export function buildIcon(name: IconName, frame: number): PixelGrid {
  const g = new PixelGrid(ICON_W, ICON_H);
  switch (name) {
    case 'ask':
    case 'error':
    case 'done':
      g.stamp(2, 2, ICONS[name], ICON_KEYS);
      break;
    case 'queued': {
      g.stamp(2, 3, ['.ppppp.', 'ppppppp', 'ppppppp', 'ppppppp', '.ppppp.', '...p...'], ICON_KEYS);
      const lit = ((frame % 3) + 3) % 3;
      for (let i = 0; i < 3; i++) g.set(3 + i * 2, 5, i === lit ? C.outline : C.metal);
      break;
    }
    case 'think': {
      const n = (((frame % 4) + 4) % 4) + 1;
      g.set(2, 9, C.paper);
      if (n >= 2) g.rect(3, 6, 2, 2, C.paper);
      if (n >= 3) {
        g.rect(6, 2, 3, 3, C.paper);
        g.rect(5, 3, 5, 1, C.paper);
        g.rect(7, 1, 1, 5, C.paper);
      }
      if (n >= 4) g.set(7, 3, C.metal);
      break;
    }
    case 'paused': {
      const up = frame % 2 === 0 ? 0 : 1;
      g.stamp(1, 6 - up, ['ppp', '.p.', 'ppp'], ICON_KEYS);
      g.stamp(5, 1 + up, ['pppp', '..p.', '.p..', 'pppp'], ICON_KEYS);
      break;
    }
  }
  return g.outline(C.outline);
}
