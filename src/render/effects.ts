import * as THREE from "three";
import { cellAt, wrap, type Grid, type Point } from "../core/grid";
import type { GameState } from "../core/state";
import { features } from "../core/skill";
import { ghostModel } from "./models";
import { shortest, type CameraView } from "./view";
import { fadeWalls } from "./xray";

// Spec 3D-6 (Effects) and 3 (Nest explosion, A ghost's burst, design principles 5 and 6): how
// the effects look `ms` milliseconds after they began, as pure functions, so that pausing makes
// no difference to them. Places are offsets in cells from the effect's centre, x east and y
// south, so angles are clockwise seen from above; heights are of a part's centre above the floor.

// Spec 3, design principle 3: the palette's colours for the effects.
const RED = 0xf03c3c;
const LIGHT = 0xe8eef5;
const PALE_GREEN = 0xb8ffc8;
const GREEN = 0x3ddc5a;
const BLUE = 0x9fdcff;
const PLASMA_GREEN = 0x8dffa6;
// Spec 3, Nest explosion: the nest colour stages backwards, one for each 100 ms.
const SHARD_STAGES = [RED, 0xf08c20, 0x40c040, 0x30d0d0, RED, 0xf08c20];
// Spec 3D-6, World and Deadly walls.
const WALL_EDGE = 0x3a5bd9;
const DEADLY_EDGE = BLUE;

const EXPLOSION_MS = 600;
const FLASH_MS = 150;
const SWELL_MS = 120;
const BURST_MS = 450;
const WALL_BLAST_MS = 250;
const MAZERAT_EXPLOSION_MS = 400;

// Spec 3D-6, Wall blast: its point is this many cells out from the face.
const FACE_GAP = 0.05;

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

// Spec 3D-6, Wall blast: the blast of a wall contact whose face looks out along (dx, dy), as
// offsets from the contact, or undefined once it has ended.
export function wallBlastParts(
  ms: number,
  dx: number,
  dy: number,
): { glow: Drop; sparks: Drop[] } | undefined {
  if (ms >= WALL_BLAST_MS) return undefined;
  const w = ms / WALL_BLAST_MS;
  const [x, y] = [FACE_GAP * dx, FACE_GAP * dy];
  const length = Math.hypot(dx, dy);
  const [nx, ny] = [dx / length, dy / length];
  const out = 0.8 * ease(w);
  const tilt = Math.PI / 6;
  return {
    glow: {
      x,
      y,
      height: PART_HEIGHT,
      radius: 0.15 + 0.45 * ease(w),
      colour: BLUE,
      opacity: 1 - w,
    },
    // Each 30° from the normal, turned 60° · k round it from straight up toward (−ny, nx).
    sparks: Array.from({ length: 6 }, (_, k) => {
      const round = (k * Math.PI) / 3;
      const along = out * Math.cos(tilt);
      const side = out * Math.sin(tilt) * Math.sin(round);
      return {
        x: x + along * nx - side * ny,
        y: y + along * ny + side * nx,
        height: PART_HEIGHT + out * Math.sin(tilt) * Math.cos(round),
        radius: 0.06,
        colour: LIGHT,
        opacity: 1 - w,
      };
    }),
  };
}

// Spec 3D-6, Mazerat explosion: centred on the face half's 2 x 2 cells, or undefined once it has
// ended.
export function mazeratExplosionParts(
  ms: number,
): { glow: Drop; ring: Ring; spheres: Drop[] } | undefined {
  if (ms >= MAZERAT_EXPLOSION_MS) return undefined;
  const m = ms / MAZERAT_EXPLOSION_MS;
  const out = 1 + 2.5 * ease(m);
  return {
    glow: {
      x: 0,
      y: 0,
      height: PART_HEIGHT,
      radius: 0.6 + 1.4 * ease(m),
      colour: PLASMA_GREEN,
      opacity: 1 - m,
    },
    ring: {
      radius: 1 + 2 * ease(m),
      width: 0.2,
      height: 0,
      colour: GREEN,
      opacity: 1 - m,
    },
    spheres: Array.from({ length: 12 }, (_, k) => {
      const a = (30 * k * Math.PI) / 180;
      return {
        x: out * Math.cos(a),
        y: out * Math.sin(a),
        height: PART_HEIGHT,
        radius: 0.15,
        colour: GREEN,
        opacity: 1 - m,
      };
    }),
  };
}

// Spec 3D-6, Plasma: unlit and additive, depth-tested but writing no depth, so that it adds light
// to what is behind it.
export function plasmaMaterial(
  colour: number,
  opacity: number,
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: colour,
    opacity,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
  });
}

// Spec 3D-6, Plasma: the opacity of a glowing sphere's halo `distance` cells from its centre.
export function haloOpacity(
  radius: number,
  opacity: number,
  distance: number,
): number {
  return Math.max(0, opacity * (1 - distance / (2 * radius)));
}

// Spec 3D-6, Plasma: a glowing sphere about its own origin with its halo, the part named "halo",
// a disc facing +z that the scene turns to the camera. The halo fades by its vertices' alpha, as
// it has no image texture.
export function glowModel(
  radius: number,
  colour: number,
  opacity: number,
): THREE.Object3D {
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 16, 12),
    plasmaMaterial(colour, opacity),
  );
  const disc = new THREE.CircleGeometry(2 * radius, 32);
  const position = disc.getAttribute("position");
  const alphas = Array.from({ length: position.count }, (_, i) => [
    1,
    1,
    1,
    haloOpacity(radius, 1, Math.hypot(position.getX(i), position.getY(i))),
  ]).flat();
  disc.setAttribute("color", new THREE.Float32BufferAttribute(alphas, 4));
  const material = plasmaMaterial(colour, opacity);
  material.vertexColors = true;
  const halo = new THREE.Mesh(disc, material);
  halo.name = "halo";
  glow.add(halo);
  return glow;
}

// Spec 3D-6: the swell, the ghost's model with its eyes open, scaled by `scale` about the centre
// of its base, (1, 0, 1) in its own coordinates, so that it stays on the floor and centred on its
// 2 x 2 cells.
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

// Spec 3D-6, Death and respawn view: the glide out, the dissolve, the build-up and the glide
// back, in ms, and the dissolve's and build-up's cubes' latest starts and their own lengths.
const GLIDE_OUT_MS = 1200;
const BUILD_UP_MS = 800;
const GLIDE_BACK_MS = 600;
const DISSOLVE_STARTS = 800;
const DISSOLVE_CUBE_MS = 400;
const BUILD_UP_STARTS = 500;
const BUILD_UP_CUBE_MS = 300;

// Spec 3D-6, Camera: first person is 2 cells above the floor, looking 12 cells ahead at that
// height; out of it the camera is 6 cells behind the Vermazer's centre and 8 above the floor,
// looking at the model's centre, 1.5 cells above the floor.
const EYE_HEIGHT = 2;
const LOOK_AHEAD = 12;
const BEHIND = 6;
const OUT_HEIGHT = 8;
const MODEL_HEIGHT = 1.5;

// Spec 3D-6, Figures: the model's box, 4 cells across, 1 deep and 3 tall, in 0.5-cell cubes.
const MODEL_ACROSS = 4;
const MODEL_DEEP = 1;
const MODEL_TALL = 3;
const CUBE = 0.5;

// Spec 3D-6, Death and respawn view: walls within 3 cells of the line to the model fade.
const SEE_THROUGH_REACH = 3;

// A place in map cells and its height above the floor.
export interface Place3 {
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

// Where the camera is and the point it looks at.
export interface Eye {
  readonly camera: Place3;
  readonly target: Place3;
}

// A cube's centre in the model's frame: across to its right, along its heading, and up.
export interface CubePlace {
  readonly across: number;
  readonly along: number;
  readonly height: number;
}

export interface CubeLook {
  readonly scale: number;
  readonly opacity: number;
}

// Spec 3D-6, Dissolve: the model's cubes that hold part of it; the sprite's triangles leave the
// two bottom outer corners empty.
const ACROSS_CUBES = MODEL_ACROSS / CUBE;
const DEEP_CUBES = MODEL_DEEP / CUBE;
const CUBES: readonly CubePlace[] = Array.from(
  { length: ACROSS_CUBES * DEEP_CUBES * (MODEL_TALL / CUBE) },
  (_, i) => ({
    across: -MODEL_ACROSS / 2 + CUBE * ((i % ACROSS_CUBES) + 0.5),
    along:
      -MODEL_DEEP / 2 +
      CUBE * ((Math.floor(i / ACROSS_CUBES) % DEEP_CUBES) + 0.5),
    height: CUBE * (Math.floor(i / (ACROSS_CUBES * DEEP_CUBES)) + 0.5),
  }),
).filter(
  ({ across, height }) =>
    height > CUBE || Math.abs(across) < MODEL_ACROSS / 2 - CUBE,
);

// Spec 3D-6, Death and respawn view: after a death, the glide out from `from` and the dissolve of
// the model at `centre` and `heading`, each cube from its start, or hidden (undefined); after a
// respawn, the build-up, each cube from its start, and the glide back. Both from frame time
// `time`.
export type DeathView =
  | {
      readonly kind: "out";
      readonly time: number;
      readonly from: Eye;
      readonly centre: Point;
      readonly heading: number;
      readonly starts: readonly (number | undefined)[];
    }
  | {
      readonly kind: "back";
      readonly time: number;
      readonly starts: readonly number[];
    };

// Spec 3D-6, Dissolve: a cube `ms` after the dissolve began, from its start `start`.
export function dissolveCube(ms: number, start: number): CubeLook | undefined {
  if (ms < start) return { scale: 1, opacity: 1 };
  const left = 1 - (ms - start) / DISSOLVE_CUBE_MS;
  return left > 0 ? { scale: left, opacity: left } : undefined;
}

// Spec 3D-6, Respawn: a cube `ms` after the build-up began, from its start `start`.
export function buildUpCube(ms: number, start: number): CubeLook | undefined {
  if (ms < start) return undefined;
  const grown = Math.min(1, (ms - start) / BUILD_UP_CUBE_MS);
  return { scale: grown, opacity: grown };
}

function unit(heading: number): [number, number] {
  const r = (heading * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r)];
}

function firstPersonEye(view: CameraView): Eye {
  const [dx, dy] = unit(view.heading);
  return {
    camera: { x: view.x, y: view.y, height: EYE_HEIGHT },
    target: {
      x: view.x + LOOK_AHEAD * dx,
      y: view.y + LOOK_AHEAD * dy,
      height: EYE_HEIGHT,
    },
  };
}

function outEye(centre: Point, heading: number): Eye {
  const [dx, dy] = unit(heading);
  return {
    camera: {
      x: centre.x - BEHIND * dx,
      y: centre.y - BEHIND * dy,
      height: OUT_HEIGHT,
    },
    target: { x: centre.x, y: centre.y, height: MODEL_HEIGHT },
  };
}

function towards(a: Place3, b: Place3, e: number): Place3 {
  return {
    x: a.x + e * (b.x - a.x),
    y: a.y + e * (b.y - a.y),
    height: a.height + e * (b.height - a.height),
  };
}

// Spec 3D-6: a glide from `a` to `b`, eased, `t` of the way through its time.
function glide(a: Eye, b: Eye, t: number): Eye {
  const e = ease(Math.min(1, t));
  return {
    camera: towards(a.camera, b.camera, e),
    target: towards(a.target, b.target, e),
  };
}

// The view's eye, model and cubes at frame time `time`, before the box test; `firstPerson` is the
// Vermazer's drawn first-person camera.
function viewAt(
  view: DeathView | undefined,
  firstPerson: CameraView,
  time: number,
): {
  eye: Eye;
  firstPerson: boolean;
  model: Point & { heading: number };
  looks: readonly (CubeLook | undefined)[];
} {
  const drawn = { x: firstPerson.x, y: firstPerson.y };
  const model = { ...drawn, heading: firstPerson.heading };
  const fp = firstPersonEye(firstPerson);
  const whole = CUBES.map(() => ({ scale: 1, opacity: 1 }));
  const ms = view === undefined ? 0 : time - view.time;
  if (view?.kind === "out") {
    return {
      eye: glide(
        view.from,
        outEye(view.centre, view.heading),
        ms / GLIDE_OUT_MS,
      ),
      firstPerson: false,
      model: { ...view.centre, heading: view.heading },
      looks: view.starts.map((s) =>
        s === undefined ? undefined : dissolveCube(ms, s),
      ),
    };
  }
  if (view === undefined || ms >= BUILD_UP_MS + GLIDE_BACK_MS) {
    return { eye: fp, firstPerson: true, model, looks: whole };
  }
  const out = outEye(drawn, firstPerson.heading);
  if (ms < BUILD_UP_MS) {
    return {
      eye: out,
      firstPerson: false,
      model,
      looks: view.starts.map((s) => buildUpCube(ms, s)),
    };
  }
  return {
    eye: glide(out, fp, (ms - BUILD_UP_MS) / GLIDE_BACK_MS),
    firstPerson: false,
    model,
    looks: whole,
  };
}

// Spec 3D-6, Figures: whether `at` is inside the model's box, turned with it.
function insideModel(at: Place3, model: Point & { heading: number }): boolean {
  const [ux, uy] = unit(model.heading);
  const [dx, dy] = [at.x - model.x, at.y - model.y];
  return (
    Math.abs(dx * ux + dy * uy) <= MODEL_DEEP / 2 &&
    Math.abs(dy * ux - dx * uy) <= MODEL_ACROSS / 2 &&
    at.height >= 0 &&
    at.height <= MODEL_TALL
  );
}

export interface DeathFrame extends Eye {
  readonly firstPerson: boolean;
  readonly model: Point & { readonly heading: number };
  readonly cubes: readonly (CubePlace & CubeLook)[];
}

// Spec 3D-6, Camera and Death and respawn view: what the view `view` draws at frame time `time`,
// with `firstPerson` the Vermazer's drawn first-person camera: where the camera is and looks,
// whether it is in first person, the model's centre and heading, and its cubes drawn, none in
// first person or while the camera is inside the model's box.
export function deathFrame(
  view: DeathView | undefined,
  firstPerson: CameraView,
  time: number,
): DeathFrame {
  const at = viewAt(view, firstPerson, time);
  const hidden = at.firstPerson || insideModel(at.eye.camera, at.model);
  const cubes = hidden
    ? []
    : CUBES.flatMap((place, i) => {
        const look = at.looks[i];
        return look === undefined ? [] : [{ ...place, ...look }];
      });
  return { ...at.eye, firstPerson: at.firstPerson, model: at.model, cubes };
}

// Spec 3D-6, Death and respawn view: the view after a frame at frame time `time`, from the game
// states before and after its ticks, or with no game (undefined, the splash) none, and `random`
// for the cubes' starts. A death glides out from where the camera is and dissolves the cubes
// shown; a respawn builds up; a new game's or campaign level's first frame drops the earlier one.
export function nextDeathView(
  view: DeathView | undefined,
  before: GameState | undefined,
  after: GameState | undefined,
  time: number,
  random: () => number,
): DeathView | undefined {
  if (before === undefined || after === undefined) return undefined;
  const kept = before.ticks === 0 ? undefined : view;
  if (after.lives < before.lives) {
    const { x, y, heading } = after.vermazer;
    const centre = { x: x + 2, y: y + 2 };
    const was = viewAt(kept, { ...centre, height: EYE_HEIGHT, heading }, time);
    // The glide starts in the copy of the maze nearest the model, so it goes the short way.
    const { width, height } = after.maze;
    const near = (p: Place3): Place3 => ({
      ...p,
      x: centre.x + shortest(centre.x, p.x, width),
      y: centre.y + shortest(centre.y, p.y, height),
    });
    return {
      kind: "out",
      time,
      from: { camera: near(was.eye.camera), target: near(was.eye.target) },
      centre,
      heading,
      starts: was.looks.map((look) =>
        look === undefined ? undefined : DISSOLVE_STARTS * random(),
      ),
    };
  }
  if (before.respawn > 0 && after.respawn === 0) {
    return {
      kind: "back",
      time,
      starts: CUBES.map(() => BUILD_UP_STARTS * random()),
    };
  }
  return kept;
}

// Spec 3D-6, Death and respawn view: the wall cells whose nearest point is within 3 cells of the
// segment from `from` to `to` on the floor, the short way across a maze edge, each in the maze.
// A cell the segment crosses has a corner within 0.71 cells of it, so the distances between the
// segment's ends and the cell and between the cell's corners and the segment are enough.
export function wallsBetween(maze: Grid, from: Point, to: Point): Point[] {
  const end = {
    x: from.x + shortest(from.x, to.x, maze.width),
    y: from.y + shortest(from.y, to.y, maze.height),
  };
  const toSegment = (p: Point): number => {
    const [dx, dy] = [end.x - from.x, end.y - from.y];
    const length = dx * dx + dy * dy;
    const f =
      length === 0
        ? 0
        : Math.max(
            0,
            Math.min(1, ((p.x - from.x) * dx + (p.y - from.y) * dy) / length),
          );
    return Math.hypot(p.x - from.x - f * dx, p.y - from.y - f * dy);
  };
  const toCell = (p: Point, x: number, y: number): number =>
    Math.hypot(
      p.x - Math.max(x, Math.min(x + 1, p.x)),
      p.y - Math.max(y, Math.min(y + 1, p.y)),
    );
  const cells: Point[] = [];
  const reach = SEE_THROUGH_REACH;
  for (
    let y = Math.floor(Math.min(from.y, end.y) - reach);
    y <= Math.max(from.y, end.y) + reach;
    y++
  ) {
    for (
      let x = Math.floor(Math.min(from.x, end.x) - reach);
      x <= Math.max(from.x, end.x) + reach;
      x++
    ) {
      if (cellAt(maze, { x, y }) !== "wall") continue;
      const distance = Math.min(
        toCell(from, x, y),
        toCell(end, x, y),
        ...[
          [x, y],
          [x + 1, y],
          [x, y + 1],
          [x + 1, y + 1],
        ].map(([cx, cy]) => toSegment({ x: cx, y: cy })),
      );
      if (distance <= reach) cells.push(wrap(maze, { x, y }));
    }
  }
  return cells;
}

// A wall cell turned see-through and its surface's opacity.
export interface Fade extends Point {
  readonly opacity: number;
}

// Spec 3D-6, Death and respawn view, and 3D-10, Look: the see-through walls `elapsedMs` after
// `fades`, each cell `near` the line fading toward 0.25 and every other back toward 1, as X-ray
// fades the walls; those back at 1 are left out.
export function fadeSeeThrough(
  fades: readonly Fade[],
  near: readonly Point[],
  elapsedMs: number,
): Fade[] {
  const key = ({ x, y }: Point): string => `${x},${y}`;
  const close = new Set(near.map(key));
  const was = new Map(fades.map((fade) => [key(fade), fade.opacity]));
  return [
    ...fades
      .filter((fade) => !close.has(key(fade)))
      .map((fade) => ({
        ...fade,
        opacity: fadeWalls(fade.opacity, false, elapsedMs),
      })),
    ...near.map(({ x, y }) => ({
      x,
      y,
      opacity: fadeWalls(was.get(key({ x, y })) ?? 1, true, elapsedMs),
    })),
  ].filter((fade) => fade.opacity < 1);
}

// Spec 3D-6, World and Deadly walls: the wall edges' colour for a game at `skill`, or with no
// game (the splash's drift).
export function wallEdgeColour(skill?: string): number {
  return skill !== undefined && features(skill).deadlyWalls
    ? DEADLY_EDGE
    : WALL_EDGE;
}
