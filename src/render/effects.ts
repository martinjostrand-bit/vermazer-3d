import * as THREE from "three";
import type { GameState } from "../core/state";
import { features } from "../core/skill";
import { ghostModel } from "./models";

// Spec 3D-6 (Effects) and 3 (Nest explosion, A ghost's burst, design principles 5 and 6): how
// the effects look `ms` milliseconds after they began, as pure functions, so that pausing makes
// no difference to them. Places are offsets in cells from the effect's centre, x east and y
// south, so angles are clockwise seen from above; heights are of a part's centre above the floor.

// Spec 3, design principle 3: the palette's colours for the effects.
const RED = 0xf03c3c;
const LIGHT = 0xe8eef5;
const PALE_GREEN = 0xb8ffc8;
const GREEN = 0x3ddc5a;
// Spec 3, Nest explosion: the nest colour stages backwards, one for each 100 ms.
const SHARD_STAGES = [RED, 0xf08c20, 0x40c040, 0x30d0d0, RED, 0xf08c20];
// Spec 3D-6, World and Deadly walls.
const WALL_EDGE = 0x3a5bd9;
const DEADLY_EDGE = 0x9fdcff;

const EXPLOSION_MS = 600;
const FLASH_MS = 150;
const SWELL_MS = 120;
const BURST_MS = 450;

// Spec 3D-6: the explosion's cubes and the burst's spheres are centred 1 cell above the floor,
// and the flash 2 cells, the middle of the nest.
const PART_HEIGHT = 1;
const FLASH_HEIGHT = 2;

// The 8 directions of 2.4, straight ones first.
const STRAIGHT = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const DIAGONAL = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];

export interface Ring {
  readonly radius: number;
  readonly width: number;
  readonly height: number;
  readonly colour: number;
  readonly opacity: number;
}

export interface Cube {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly size: number;
  /** Degrees clockwise seen from above, about its own vertical axis. */
  readonly angle: number;
  readonly colour: number;
  readonly opacity: number;
}

export interface Drop {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly radius: number;
  readonly colour: number;
  readonly opacity: number;
}

// Spec 3: 1 − (1 − f)², the easing of the explosion's and the burst's distances.
function ease(f: number): number {
  return 1 - (1 - f) ** 2;
}

// Spec 3D-6 and 3 (Nest explosion): the explosion, centred on the nest's 4 x 4 cells, or
// undefined once it has ended.
export function explosionParts(ms: number):
  | {
      ring: Ring;
      cubes: Cube[];
      flash: { radius: number; height: number; colour: number } | undefined;
    }
  | undefined {
  if (ms >= EXPLOSION_MS) return undefined;
  const u = ms / EXPLOSION_MS;
  const out = 1 + 3.5 * ease(u);
  const colour = SHARD_STAGES[Math.floor(ms / 100)];
  const opacity = Math.min(1, (EXPLOSION_MS - ms) / 200);
  const cube = (dx: number, dy: number, angle: number): Cube => {
    const length = Math.hypot(dx, dy);
    return {
      x: (out * dx) / length,
      y: (out * dy) / length,
      height: PART_HEIGHT,
      size: 0.5,
      angle,
      colour,
      opacity,
    };
  };
  return {
    ring: {
      radius: 1 + 3 * ease(u),
      width: 0.25,
      height: 0,
      colour: RED,
      opacity: 1 - u,
    },
    cubes: [
      ...STRAIGHT.map(([dx, dy]) => cube(dx, dy, 360 * u)),
      ...DIAGONAL.map(([dx, dy]) => cube(dx, dy, -360 * u)),
    ],
    flash:
      ms < FLASH_MS
        ? {
            radius: 1.5 * (1 - ms / FLASH_MS),
            height: FLASH_HEIGHT,
            colour: LIGHT,
          }
        : undefined,
  };
}

// Spec 3D-6: the flash, a sphere about its own origin, unlit and drawn from both sides, so that
// standing inside it turns the view #e8eef5.
export function flashModel(radius: number): THREE.Object3D {
  return new THREE.Mesh(
    new THREE.SphereGeometry(radius, 16, 12),
    new THREE.MeshBasicMaterial({ color: LIGHT, side: THREE.DoubleSide }),
  );
}

// Spec 3D-6 and 3 (A ghost's burst): the burst, centred on the ghost's 2 x 2 cells, or undefined
// once it has ended.
export function burstParts(ms: number):
  | {
      swell: { scale: number } | undefined;
      ring: Ring | undefined;
      drops: Drop[];
    }
  | undefined {
  if (ms >= BURST_MS) return undefined;
  if (ms < SWELL_MS) {
    return {
      swell: { scale: 1 + 0.4 * (ms / SWELL_MS) },
      ring: undefined,
      drops: [],
    };
  }
  const v = (ms - SWELL_MS) / (BURST_MS - SWELL_MS);
  const out = 0.6 + 1.8 * ease(v);
  return {
    swell: undefined,
    ring: {
      radius: 0.6 + 1.6 * ease(v),
      width: 0.15,
      height: 0,
      colour: PALE_GREEN,
      opacity: 1 - v,
    },
    drops: Array.from({ length: 10 }, (_, k) => {
      const a = (36 * k * Math.PI) / 180;
      return {
        x: out * Math.cos(a),
        y: out * Math.sin(a),
        height: PART_HEIGHT,
        radius: 0.18,
        colour: GREEN,
        opacity: 1 - v,
      };
    }),
  };
}

// Spec 3D-6: the swell, the ghost's model scaled by `scale` about the centre of its base, (1, 0,
// 1) in its own coordinates, so that it stays on the floor and centred on its 2 x 2 cells.
export function burstSwellModel(
  dx: number,
  dy: number,
  scale: number,
): THREE.Object3D {
  const model = ghostModel(dx, dy);
  model.scale.setScalar(scale);
  model.position.set(1 - scale, 0, 1 - scale);
  const swell = new THREE.Group();
  swell.add(model);
  return swell;
}

// Spec 3D-6, Death and respawn: the cover's opacity `from` at frame time `at`, changing by
// `rate` per ms.
export interface Cover {
  readonly from: number;
  readonly at: number;
  readonly rate: number;
}

// Spec 3D-6, Death and respawn: the cover after a frame at frame time `time`, from the game states
// before and after its ticks, or with no game (undefined, the splash) none. A death makes it rise
// and a respawn fall, from its opacity then; a new game's or campaign level's first frame drops
// the earlier one.
export function nextCover(
  cover: Cover | undefined,
  before: GameState | undefined,
  after: GameState | undefined,
  time: number,
): Cover | undefined {
  if (before === undefined || after === undefined) return undefined;
  const kept = before.ticks === 0 ? undefined : cover;
  const died = before.respawn === 0 && after.respawn > 0;
  const back = before.respawn > 0 && after.respawn === 0;
  if (!died && !back) return kept;
  return {
    from: coverOpacity(kept, time),
    at: time,
    rate: died ? 1 / 600 : -1 / 400,
  };
}

// Spec 3D-6, Death and respawn: the cover's opacity at frame time `time`.
export function coverOpacity(cover: Cover | undefined, time: number): number {
  if (cover === undefined) return 0;
  const opacity = cover.from + cover.rate * (time - cover.at);
  return Math.min(1, Math.max(0, opacity));
}

// Spec 3D-6, World and Deadly walls: the wall edges' colour for a game at `skill`, or with no
// game (the splash's drift).
export function wallEdgeColour(skill?: string): number {
  return skill !== undefined && features(skill).deadlyWalls
    ? DEADLY_EDGE
    : WALL_EDGE;
}
