import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGrid } from "../../src/core/grid";
import { createGame, NO_INPUT, type GameState } from "../../src/core/state";
// Namespace imports, so that a missing export fails these tests one by one.
import * as models from "../../src/render/models";
import * as preview from "../../src/render/preview";
import { FIRE } from "../aim";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-6 (Figures), 3 (Mazerat: the head's shapes and colours; Nest: the stage colours;
// Shots: the Vermazer's shots alternate), 2.4 (the face and spear halves), 2.10 (footprints),
// 3D-11 (Previews), 3D-14 (Dec 25, 2026) and 3D-12.1 WP 12, WP 15b and WP 15f: the low-poly
// models of the figures, from functions in `src/render/models.ts`, each returning a new Three.js
// `Object3D`:
//
// - `mazeratModel(dx, dy, face?)`: a Mazerat whose direction is (dx, dy), each -1, 0 or 1 and not
//   both 0 (2.4: x toward increasing columns, y toward increasing rows). `face` is
//   `{ eyesShut, mouthOpen }`, both booleans, how its face is drawn on this tick (3D-6, Blinking
//   and mouth); without it its eyes are open and its mouth shut.
// - `ghostModel(dx, dy, face?)`: a ghost whose direction is (dx, dy); `face` is `{ eyesShut }`,
//   its eyes open without it. A ghost's mouth never opens (3D-6, Ghost).
// - `nestModel(hits)`: a nest that has taken `hits` hits, 0 to 19 (2.3).
// - `vermazerShotModel(number)`: the Vermazer's shot with that number among its shots fired in
//   the game, from 1 (3: `shot.number` in the game state).
// - `mazeratShotModel(dx, dy)`: a Mazerat's shot flying in direction (dx, dy).
// - `previewModels()` in `src/render/preview.ts`: the models `?preview=models` shows, in its
//   order, each `[name, model]` with its name as the page shows it and its model as made by the
//   functions above, in its own coordinates (3D-11, Previews).
//
// The functions may take further optional arguments (such as a time for the nest's flashing
// core); these tests call them as above.
//
// Each model is in its figure's own coordinates, with the top-left corner of its footprint at the
// origin: as in the renderer (scene.ts), map cells (x, y) are world (x, z), and world y is up, the
// floor at y = 0, one world unit being one cell (3D-6, World). So a figure whose footprint is
// w x h cells (2.10) covers x from 0 to w and z from 0 to h.
//
// What is checked is what 3D-6 fixes, read from the model's visible meshes and lines in world
// space (their vertices), with their materials' colours and opacities. A part that is not drawn
// (an object or material that is not visible) is left out.
//
// - The head (WP 15f), of the Mazerat's face half (2.4: the right half when its direction is
//   down-left, left or up-left, else the left half) and of the ghost: the head of 3 (Mazerat) as
//   a model, standing upright in the plane across its direction and facing it. Its centre is the
//   centre of its 2 x 2 cells, 0.9 cells above the floor, and it is turned about the vertical line
//   through it to the direction. The sprite's x 0-100 spans 2 cells across, from its left to its
//   right as seen from in front, and its y 0-90 spans from 1.8 cells above the floor down to the
//   floor: 1 unit is 0.02 cells. So a point of the model is read in the head's frame as
//   - `along`, cells from the centre along the direction (the unit vector of (dx, dy) on the
//     floor plane), and
//   - the sprite's (x, y): x = 50 + (cells from the centre across the direction) / 0.02, and
//     y = (1.8 - height) / 0.02.
//   The sprite is symmetric (3D-6), so the checks give the same whichever side its x 0 is on.
//   Its shapes, in their colours of 3:
//   - head #3ddc5a: the rounded rectangle 100 x 90 (radius 8), extruded 2 cells along the
//     direction, centred on the centre: along from -1 to 1.
//   - shade facet #24a844: the rounded rectangle 100 x 24 at (0, 66) (radius 6) grown 0.5 units on
//     its left, right and top, so x from -0.5 to 100.5 and y from 65.5 to 90, extruded 2.02 cells:
//     along from -1.01 to 1.01, 0.01 cells beyond the head's ends, a band round its bottom.
//   - the face, on the head's front only (along 1, the side facing the direction), each part a
//     flat prism from along 1 out to 1.02 (eyes and mouth) or 1.04 (glints and teeth): the eyes,
//     #05070d polygons (16, 28) (44, 37) (44, 50) (16, 45) and (84, 28) (56, 37) (56, 50)
//     (84, 45); the glints, #b8ffc8 rectangles 4 x 6 at (37, 40) and (59, 40); the mouth, a
//     #05070d rounded rectangle 52 x 16 at (24, 58) (radius 2); the teeth, #e8eef5 triangles
//     (27, 58) (35, 58) (31, 66), (39, 58) (47, 58) (43, 66), (53, 58) (61, 58) (57, 66) and
//     (65, 58) (73, 58) (69, 66) above, and (33, 74) (39, 67) (45, 74) and (55, 74) (61, 67)
//     (67, 74) below. A polygon's prism has its corners as its vertices.
//   - With its eyes shut, its eyes and glints are not drawn (3, Mazerat). With its mouth open, the
//     mouth's bottom edge and the lower teeth are drawn 6 units lower: the mouth 52 x 22.
// - The Mazerat is 1.8 cells tall. Its spear half holds the arrow-shaped prism #8dffa6 of WP 12,
//   the arrow of 3 at twice the head's scale (0.04 cells per unit: 1.6 cells long and 1.04 wide,
//   its centre (124, 45) on the spear half's centre), 0.4 cells thick, from 0.1 to 0.5 cells above
//   the floor, pointing in its direction: its point is on the line through the spear half's
//   centre along the direction, ahead of that centre. The Mazerat uses only its six colours.
// - The ghost: the Mazerat's head alone, centred on its 2 x 2 cells and turned as a Mazerat's
//   head is, all at opacity 0.6.
// - At straight directions a figure fits its footprint of 2.10, to a tenth of a cell (TOL): the
//   facet and the face stand a little out of the head's 2 x 2 cells. At diagonal directions the
//   head is turned about its centre and reaches beyond them (3D-6).
// - The nest: a frame of the edges of a 4 x 4 x 4 box in its colour stage (3, Nest: #30d0d0 for
//   0-4 hits taken, #40c040 for 5-9, #f08c20 for 10-14, #f03c3c for 15-19) around a core cube.
// - Shots, 1 cell above the floor, centred on their 2 x 2 cells, so at (1, 1, 1): the Vermazer's
//   1st, 3rd, 5th ... shot a spiked sphere #9fdcff (WP 15b): a body, a sphere of radius 0.25, and
//   12 cones of base radius 0.08, their bases' centres on the body's surface, pointing to the
//   vertices of a regular icosahedron (each tip has 5 neighbours at arccos(1/√5) ≈ 63.43°, 5 at
//   180° minus that and one opposite) and reaching 0.5 cells from the centre; its 2nd, 4th ... a
//   sphere #ffd84a of radius 0.5 (3, Shots; 3D-14, Dec 23, 2026); a Mazerat's shot its arrow prism
//   #8dffa6, pointing in its direction, centred on its cells.
//
// The sizes WP 15b and WP 15f give are checked to EXACT, a thousandth of a cell (0.05 units of the
// head's sprite), on the vertices: a sphere's vertices lie on it (its centre and radius are fitted
// to them), and a cone's on its surface.
//
// Colours are read as sRGB hex numbers (`Color.getHex()`), as the palette gives them; a
// material with vertex colours counts each vertex's colour times the material's.
//
// 6.3 rule 2, WP 15f: this replaces the WP 15b tests of the sphere head (a sphere of radius 1 with
// a band, eyes, pupils and a mouth, 2 cells tall), with the Mazerat's and ghost's heights and
// footprints, and the WP 12 arrow's place 1 cell above the floor.

const TOL = 0.1;
const CLOSE = 1e-6;
const EXACT = 1e-3;

const HEAD = 0x3ddc5a;
const FACET = 0x24a844;
const DARK = 0x05070d;
const GLINT = 0xb8ffc8;
const WHITE = 0xe8eef5;
const ARROW = 0x8dffa6;
const STAR = 0x9fdcff;
const SPHERE = 0xffd84a;
const STAGES = [0x30d0d0, 0x40c040, 0xf08c20, 0xf03c3c] as const;

type Axis = -1 | 0 | 1;
const EIGHT: readonly [name: string, dx: Axis, dy: Axis][] = [
  ["up", 0, -1],
  ["up-right", 1, -1],
  ["right", 1, 0],
  ["down-right", 1, 1],
  ["down", 0, 1],
  ["down-left", -1, 1],
  ["left", -1, 0],
  ["up-left", -1, -1],
];
const STRAIGHT = EIGHT.filter(([, dx, dy]) => dx === 0 || dy === 0);
const DIAGONAL = EIGHT.filter(([, dx, dy]) => dx !== 0 && dy !== 0);

interface Part {
  /** The sRGB colour, or undefined for a material without one. */
  readonly colour: number | undefined;
  readonly opacity: number;
  readonly transparent: boolean;
  /** Its vertices in world space. */
  readonly points: readonly THREE.Vector3[];
}

interface Drawn {
  readonly geometry?: THREE.BufferGeometry;
  readonly material?: THREE.Material | THREE.Material[];
}

function hexOf(colour: THREE.Color): number {
  return colour.getHex();
}

// The parts of `model`: each mesh, line or point set, split by material and by vertex colour,
// with its vertices in world space. Hidden objects and materials are left out unless `hidden`.
function partsOf(model: THREE.Object3D, hidden = false): Part[] {
  model.updateMatrixWorld(true);
  const parts: Part[] = [];
  const visit = (object: THREE.Object3D): void => {
    const { geometry, material } = object as THREE.Object3D & Drawn;
    if (geometry?.isBufferGeometry !== true || material === undefined) return;
    const position = geometry.getAttribute("position") as
      THREE.BufferAttribute | undefined;
    if (position === undefined) return;
    const instances: THREE.Matrix4[] = [];
    if (object instanceof THREE.InstancedMesh) {
      for (let i = 0; i < object.count; i++) {
        const m = new THREE.Matrix4();
        object.getMatrixAt(i, m);
        instances.push(m);
      }
    } else {
      instances.push(new THREE.Matrix4());
    }
    const materials = Array.isArray(material) ? material : [material];
    const index = geometry.getIndex();
    const total = index ? index.count : position.count;
    const groups =
      Array.isArray(material) && geometry.groups.length > 0
        ? geometry.groups
        : [{ start: 0, count: total, materialIndex: 0 }];
    const colours = geometry.getAttribute("color") as
      THREE.BufferAttribute | undefined;
    for (const group of groups) {
      const used = materials[group.materialIndex ?? 0];
      if (used === undefined || (!hidden && !used.visible)) continue;
      const own = (used as THREE.Material & { color?: THREE.Color }).color;
      const vertexColours =
        (used as THREE.Material & { vertexColors?: boolean }).vertexColors ===
          true && colours !== undefined;
      const byColour = new Map<string, THREE.Vector3[]>();
      const colourOf = new Map<string, number | undefined>();
      const end = Math.min(total, group.start + group.count);
      for (let i = group.start; i < end; i++) {
        const v = index ? index.getX(i) : i;
        let colour = own ? hexOf(own) : undefined;
        if (vertexColours) {
          const c = new THREE.Color().setRGB(
            colours.getX(v),
            colours.getY(v),
            colours.getZ(v),
            THREE.LinearSRGBColorSpace,
          );
          if (own) c.multiply(own);
          colour = hexOf(c);
        }
        const key = String(colour);
        colourOf.set(key, colour);
        const list = byColour.get(key) ?? [];
        for (const m of instances) {
          list.push(
            new THREE.Vector3()
              .fromBufferAttribute(position, v)
              .applyMatrix4(m)
              .applyMatrix4(object.matrixWorld),
          );
        }
        byColour.set(key, list);
      }
      for (const [key, points] of byColour) {
        parts.push({
          colour: colourOf.get(key),
          opacity: used.opacity,
          transparent: used.transparent,
          points,
        });
      }
    }
  };
  if (hidden) model.traverse(visit);
  else model.traverseVisible(visit);
  return parts.filter((p) => p.points.length > 0);
}

function boundsOf(parts: readonly Part[]): THREE.Box3 {
  return new THREE.Box3().setFromPoints(parts.flatMap((p) => [...p.points]));
}

function coloured(parts: readonly Part[], ...colours: number[]): Part[] {
  return parts.filter(
    (p) => p.colour !== undefined && colours.includes(p.colour),
  );
}

function coloursOf(parts: readonly Part[]): number[] {
  return [
    ...new Set(
      parts.flatMap((p) => (p.colour === undefined ? [] : [p.colour])),
    ),
  ].sort((a, b) => a - b);
}

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, "0")}`;
}

// Expects `box` to be the box from `min` to `max`, each bound within `tolerance`.
function expectBox(
  box: THREE.Box3,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
  what: string,
  tolerance = TOL,
): void {
  expect(box.isEmpty(), `${what}: has something drawn`).toBe(false);
  const got = [
    box.min.x,
    box.min.y,
    box.min.z,
    box.max.x,
    box.max.y,
    box.max.z,
  ];
  const want = [...min, ...max];
  const names = ["min x", "min y", "min z", "max x", "max y", "max z"];
  got.forEach((value, i) => {
    expect(
      Math.abs(value - want[i]),
      `${what}: ${names[i]} is ${value}, expected ${want[i]}`,
    ).toBeLessThanOrEqual(tolerance);
  });
}

// Expects `box` to lie within the box from `min` to `max`, give or take `tolerance`.
function expectWithin(
  box: THREE.Box3,
  min: readonly [number, number, number],
  max: readonly [number, number, number],
  what: string,
  tolerance = TOL,
): void {
  expect(box.isEmpty(), `${what}: has something drawn`).toBe(false);
  expect(box.min.x, `${what}: min x`).toBeGreaterThanOrEqual(
    min[0] - tolerance,
  );
  expect(box.min.y, `${what}: min y`).toBeGreaterThanOrEqual(
    min[1] - tolerance,
  );
  expect(box.min.z, `${what}: min z`).toBeGreaterThanOrEqual(
    min[2] - tolerance,
  );
  expect(box.max.x, `${what}: max x`).toBeLessThanOrEqual(max[0] + tolerance);
  expect(box.max.y, `${what}: max y`).toBeLessThanOrEqual(max[1] + tolerance);
  expect(box.max.z, `${what}: max z`).toBeLessThanOrEqual(max[2] + tolerance);
}

// Expects the parts' point to be on the floor-plane line through (cx, cz) along (dx, dy), ahead
// of (cx, cz): the vertices farthest along the direction lie on that line.
function expectPointing(
  parts: readonly Part[],
  cx: number,
  cz: number,
  dx: number,
  dy: number,
  what: string,
): void {
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uz = dy / length;
  const points = parts.flatMap((p) => [...p.points]);
  expect(points.length, `${what}: has vertices`).toBeGreaterThan(0);
  const along = (p: THREE.Vector3) => (p.x - cx) * ux + (p.z - cz) * uz;
  const across = (p: THREE.Vector3) => (p.x - cx) * uz - (p.z - cz) * ux;
  const ahead = Math.max(...points.map(along));
  expect(ahead, `${what}: its point is ahead of its centre`).toBeGreaterThan(
    TOL,
  );
  for (const p of points.filter((q) => along(q) >= ahead - CLOSE)) {
    expect(
      Math.abs(across(p)),
      `${what}: its foremost vertex (${p.x}, ${p.z}) is on its centre line`,
    ).toBeLessThanOrEqual(0.05);
  }
}

// Spec 2.4: the face half is the right half when the direction is down-left, left or up-left.
function faceX(dx: number): number {
  return dx < 0 ? 2 : 0;
}

function pointsOf(parts: readonly Part[]): THREE.Vector3[] {
  return parts.flatMap((p) => [...p.points]);
}

// Expects `value` to be within `tolerance` of `want`.
function expectNear(
  value: number,
  want: number,
  tolerance: number,
  what: string,
): void {
  expect(
    Math.abs(value - want),
    `${what} is ${value}, expected ${want}`,
  ).toBeLessThanOrEqual(tolerance);
}

// The solution of the linear system m · x = v, by Gaussian elimination with partial pivoting.
function solve(m: readonly number[][], v: readonly number[]): number[] {
  const n = v.length;
  const a = m.map((row, i) => [...row, v[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      for (let k = col; k <= n; k++) a[r][k] -= f * a[col][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

interface Sphere {
  readonly centre: THREE.Vector3;
  readonly radius: number;
  /** The largest distance of a point from the sphere's surface. */
  readonly misfit: number;
}

// The sphere fitted to `points` by least squares, solving |p|² = 2 c·p + (r² − |c|²) for the
// centre c and the radius r, which is exact for points on a sphere.
function fitSphere(points: readonly THREE.Vector3[]): Sphere {
  const mean = new THREE.Vector3();
  for (const p of points) mean.add(p);
  mean.divideScalar(points.length);
  const m = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
  const v = [0, 0, 0, 0];
  for (const p of points) {
    const q = p.clone().sub(mean);
    const row = [2 * q.x, 2 * q.y, 2 * q.z, 1];
    const rhs = q.lengthSq();
    for (let i = 0; i < 4; i++) {
      v[i] += row[i] * rhs;
      for (let j = 0; j < 4; j++) m[i][j] += row[i] * row[j];
    }
  }
  const [a, b, c, d] = solve(m, v);
  const centre = new THREE.Vector3(a, b, c).add(mean);
  const radius = Math.sqrt(d + a * a + b * b + c * c);
  const misfit = Math.max(
    ...points.map((p) => Math.abs(p.distanceTo(centre) - radius)),
  );
  return { centre, radius, misfit };
}

// Expects `points` to lie on a sphere centred at `centre` with radius `radius`, to EXACT.
function expectSphere(
  points: readonly THREE.Vector3[],
  centre: THREE.Vector3,
  radius: number,
  what: string,
): void {
  expect(points.length, `${what}: has something drawn`).toBeGreaterThan(0);
  const sphere = fitSphere(points);
  expect(
    sphere.misfit,
    `${what}: its vertices lie on a sphere`,
  ).toBeLessThanOrEqual(EXACT);
  expectNear(sphere.radius, radius, EXACT, `${what}: its radius`);
  expectNear(sphere.centre.x, centre.x, EXACT, `${what}: its centre's x`);
  expectNear(sphere.centre.y, centre.y, EXACT, `${what}: its centre's height`);
  expectNear(sphere.centre.z, centre.z, EXACT, `${what}: its centre's z`);
}

// The points of `points` that differ by more than `eps`.
function distinct(
  points: readonly THREE.Vector3[],
  eps = EXACT,
): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const p of points) {
    if (!out.some((q) => q.distanceTo(p) <= eps)) out.push(p);
  }
  return out;
}

// --- The head of 3 as a model (WP 15f) ------------------------------------------------------

// Spec 3D-6: 1 unit of the sprite is 0.02 cells; the head is 1.8 cells tall, its centre 0.9 cells
// above the floor. Sprite places are compared to UNIT_TOL units, a thousandth of a cell.
const UNIT = 0.02;
const HEAD_TALL = 1.8;
const UNIT_TOL = EXACT / UNIT;

type P2 = readonly [x: number, y: number];

// Spec 3 (Mazerat): the shapes of the face, in the sprite's units.
function rect(x: number, y: number, width: number, height: number): P2[] {
  return [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
}
const EYE_CORNERS: readonly P2[] = [
  [16, 28],
  [44, 37],
  [44, 50],
  [16, 45],
  [84, 28],
  [56, 37],
  [56, 50],
  [84, 45],
];
const GLINT_CORNERS: readonly P2[] = [
  ...rect(37, 40, 4, 6),
  ...rect(59, 40, 4, 6),
];
const UPPER_TEETH: readonly P2[] = [
  [27, 58],
  [35, 58],
  [31, 66],
  [39, 58],
  [47, 58],
  [43, 66],
  [53, 58],
  [61, 58],
  [57, 66],
  [65, 58],
  [73, 58],
  [69, 66],
];
const LOWER_TEETH: readonly P2[] = [
  [33, 74],
  [39, 67],
  [45, 74],
  [55, 74],
  [61, 67],
  [67, 74],
];
// Spec 3 (Mazerat): an open mouth's bottom edge and lower teeth are drawn 6 units lower.
const OPEN_DROP = 6;
const LOWER_TEETH_OPEN: readonly P2[] = LOWER_TEETH.map(([x, y]) => [
  x,
  y + OPEN_DROP,
]);
// The eyes lie above this sprite y, the mouth below it.
const EYES_ABOVE = 54;

// Spec 3D-6: the head's frame for a figure whose face half's top-left corner is at x = `x`, going
// (dx, dy): its centre, a point's cells from it along the direction, and the point in the sprite's
// units.
interface HeadFrame {
  readonly centre: THREE.Vector3;
  readonly along: (p: THREE.Vector3) => number;
  readonly sprite: (p: THREE.Vector3) => P2;
}

function headFrame(x: number, dx: number, dy: number): HeadFrame {
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uz = dy / length;
  const centre = new THREE.Vector3(x + 1, HEAD_TALL / 2, 1);
  const across = (p: THREE.Vector3) =>
    (p.x - centre.x) * uz - (p.z - centre.z) * ux;
  return {
    centre,
    along: (p) => (p.x - centre.x) * ux + (p.z - centre.z) * uz,
    sprite: (p) => [50 + across(p) / UNIT, (HEAD_TALL - p.y) / UNIT],
  };
}

// The parts of a figure's head and face, by colour (and the dark ones by where they are).
interface Head {
  readonly frame: HeadFrame;
  readonly head: THREE.Vector3[];
  readonly facet: THREE.Vector3[];
  readonly eyes: THREE.Vector3[];
  readonly mouth: THREE.Vector3[];
  readonly glints: THREE.Vector3[];
  readonly teeth: THREE.Vector3[];
}

function headOf(
  model: THREE.Object3D,
  x: number,
  dx: number,
  dy: number,
): Head {
  const parts = partsOf(model);
  const frame = headFrame(x, dx, dy);
  const dark = pointsOf(coloured(parts, DARK));
  return {
    frame,
    head: pointsOf(coloured(parts, HEAD)),
    facet: pointsOf(coloured(parts, FACET)),
    eyes: dark.filter((p) => frame.sprite(p)[1] < EYES_ABOVE),
    mouth: dark.filter((p) => frame.sprite(p)[1] >= EYES_ABOVE),
    glints: pointsOf(coloured(parts, GLINT)),
    teeth: pointsOf(coloured(parts, WHITE)),
  };
}

function spriteBounds(
  frame: HeadFrame,
  points: readonly THREE.Vector3[],
): { left: number; right: number; top: number; bottom: number } {
  const at = points.map(frame.sprite);
  return {
    left: Math.min(...at.map(([x]) => x)),
    right: Math.max(...at.map(([x]) => x)),
    top: Math.min(...at.map(([, y]) => y)),
    bottom: Math.max(...at.map(([, y]) => y)),
  };
}

// Expects `points` to span the sprite's x from `left` to `right` and y from `top` to `bottom`.
function expectSpriteBox(
  frame: HeadFrame,
  points: readonly THREE.Vector3[],
  [left, top, right, bottom]: readonly [number, number, number, number],
  what: string,
): void {
  expect(points.length, `${what}: is drawn`).toBeGreaterThan(0);
  const got = spriteBounds(frame, points);
  expectNear(got.left, left, UNIT_TOL, `${what}: its left edge, in units,`);
  expectNear(got.right, right, UNIT_TOL, `${what}: its right edge, in units,`);
  expectNear(got.top, top, UNIT_TOL, `${what}: its top edge, in units,`);
  expectNear(
    got.bottom,
    bottom,
    UNIT_TOL,
    `${what}: its bottom edge, in units,`,
  );
}

// Expects `points` to reach from `from` to `to` cells along the direction from the head's centre.
function expectDepth(
  frame: HeadFrame,
  points: readonly THREE.Vector3[],
  from: number,
  to: number,
  what: string,
): void {
  expect(points.length, `${what}: is drawn`).toBeGreaterThan(0);
  const along = points.map(frame.along);
  expectNear(Math.min(...along), from, EXACT, `${what}: its back, along`);
  expectNear(Math.max(...along), to, EXACT, `${what}: its front, along`);
}

// Expects the vertices of `points`, in the sprite's units, to be exactly the corners `want`.
function expectCorners(
  frame: HeadFrame,
  points: readonly THREE.Vector3[],
  want: readonly P2[],
  what: string,
): void {
  expect(points.length, `${what}: is drawn`).toBeGreaterThan(0);
  const got: P2[] = [];
  const near = (a: P2, b: P2) =>
    Math.abs(a[0] - b[0]) <= UNIT_TOL && Math.abs(a[1] - b[1]) <= UNIT_TOL;
  for (const p of points.map(frame.sprite)) {
    if (!got.some((q) => near(p, q))) got.push(p);
  }
  const round = ([x, y]: P2) => `(${x.toFixed(2)}, ${y.toFixed(2)})`;
  expect(
    want.filter((w) => !got.some((g) => near(g, w))).map(round),
    `${what}: corners not drawn`,
  ).toEqual([]);
  expect(
    got.filter((g) => !want.some((w) => near(g, w))).map(round),
    `${what}: vertices that are not its corners`,
  ).toEqual([]);
}

// Expects the sprite points of `points` to lie in the rectangle at (x, y) of `width` x `height`
// with corners rounded to `radius`, and each corner to be rounded: vertices on its arc, and none
// at the rectangle's corner point.
function expectRounded(
  frame: HeadFrame,
  points: readonly THREE.Vector3[],
  [x, y, width, height, radius]: readonly [
    number,
    number,
    number,
    number,
    number,
  ],
  what: string,
): void {
  const at = points.map(frame.sprite);
  expect(at.length, `${what}: is drawn`).toBeGreaterThan(0);
  const corners: readonly [cx: number, cy: number, sx: number, sy: number][] = [
    [x + radius, y + radius, -1, -1],
    [x + width - radius, y + radius, 1, -1],
    [x + radius, y + height - radius, -1, 1],
    [x + width - radius, y + height - radius, 1, 1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    const where = `${what}: its corner toward (${sx}, ${sy})`;
    const zone = at.filter(
      ([px, py]) => (px - cx) * sx > 0 && (py - cy) * sy > 0,
    );
    for (const [px, py] of zone) {
      expect(
        Math.hypot(px - cx, py - cy),
        `${where}: the vertex (${px.toFixed(2)}, ${py.toFixed(2)}) is within its rounding`,
      ).toBeLessThanOrEqual(radius + UNIT_TOL);
    }
    const onArc = zone.filter(
      ([px, py]) =>
        Math.abs(Math.hypot(px - cx, py - cy) - radius) <= UNIT_TOL &&
        Math.abs(px - cx) > radius / 8 &&
        Math.abs(py - cy) > radius / 8,
    );
    expect(onArc.length, `${where}: has vertices on its arc`).toBeGreaterThan(
      0,
    );
  }
}

interface Face {
  readonly eyesShut: boolean;
  readonly mouthOpen: boolean;
}

const OPEN_EYES: Face = { eyesShut: false, mouthOpen: false };
const FACES: readonly [name: string, face: Face][] = [
  ["eyes open, mouth shut", OPEN_EYES],
  ["eyes shut, mouth shut", { eyesShut: true, mouthOpen: false }],
  ["eyes open, mouth open", { eyesShut: false, mouthOpen: true }],
  ["eyes shut, mouth open", { eyesShut: true, mouthOpen: true }],
];

// Spec 3D-6, Figures (WP 15f): the checks of the head, shared by the Mazerat, on its face half,
// and the ghost. `make` makes the figure with eyes open or shut; `face` gives its face half's x.
function describeHead(
  make: (dx: Axis, dy: Axis, eyesShut?: boolean) => THREE.Object3D,
  face: (dx: number) => number,
): void {
  const headAt = (dx: Axis, dy: Axis, eyesShut?: boolean): Head =>
    headOf(make(dx, dy, eyesShut), face(dx), dx, dy);

  it.each(EIGHT)(
    "facing %s, its head is a #3ddc5a rounded rectangle 100 x 90 standing upright across its direction: 2 cells across, from the floor to 1.8 cells up, centred on its 2 x 2 cells",
    (_name, dx, dy) => {
      const { frame, head } = headAt(dx, dy);
      expectSpriteBox(frame, head, [0, 0, 100, 90], "head");
      const box = new THREE.Box3().setFromPoints(head);
      const centre = box.getCenter(new THREE.Vector3());
      expectNear(centre.x, frame.centre.x, EXACT, "the head's centre x");
      expectNear(centre.z, frame.centre.z, EXACT, "the head's centre z");
      expectNear(box.min.y, 0, EXACT, "the head's lowest point");
      expectNear(box.max.y, HEAD_TALL, EXACT, "the head's top");
    },
  );

  it.each(EIGHT)(
    "facing %s, its head's corners are rounded with radius 8 units",
    (_name, dx, dy) => {
      const { frame, head } = headAt(dx, dy);
      expectRounded(frame, head, [0, 0, 100, 90, 8], "head");
    },
  );

  it.each(EIGHT)(
    "facing %s, its head is extruded 2 cells along its direction, centred on its centre",
    (_name, dx, dy) => {
      const { frame, head } = headAt(dx, dy);
      expectDepth(frame, head, -1, 1, "head");
    },
  );

  it.each(EIGHT)(
    "facing %s, its #24a844 facet is a band round the bottom of the head, 0.01 cells beyond it on its sides, top and ends",
    (_name, dx, dy) => {
      const { frame, facet } = headAt(dx, dy);
      // The rounded rectangle 100 x 24 at (0, 66), grown 0.5 units on its left, right and top.
      expectSpriteBox(frame, facet, [-0.5, 65.5, 100.5, 90], "facet");
      // Extruded 2.02 cells.
      expectDepth(frame, facet, -1.01, 1.01, "facet");
    },
  );

  it.each(EIGHT)(
    "facing %s, its face is on the head's front only, the side facing its direction",
    (_name, dx, dy) => {
      const { frame, eyes, mouth, glints, teeth } = headAt(dx, dy);
      const face = [...eyes, ...mouth, ...glints, ...teeth];
      expect(face.length, "has a face").toBeGreaterThan(0);
      for (const p of face) {
        expect(
          frame.along(p),
          `the face's vertex (${p.x}, ${p.y}, ${p.z}) is on the front`,
        ).toBeGreaterThanOrEqual(1 - EXACT);
      }
    },
  );

  it.each(EIGHT)(
    "facing %s, its eyes are the #05070d polygons of 3, prisms from the head's front out to 0.02 cells",
    (_name, dx, dy) => {
      const { frame, eyes } = headAt(dx, dy);
      expectCorners(frame, eyes, EYE_CORNERS, "eyes");
      expectDepth(frame, eyes, 1, 1.02, "eyes");
    },
  );

  it.each(EIGHT)(
    "facing %s, its glints are the #b8ffc8 rectangles 4 x 6 of 3, prisms from the head's front out to 0.04 cells",
    (_name, dx, dy) => {
      const { frame, glints } = headAt(dx, dy);
      expectCorners(frame, glints, GLINT_CORNERS, "glints");
      expectDepth(frame, glints, 1, 1.04, "glints");
    },
  );

  it.each(EIGHT)(
    "facing %s, its mouth is the #05070d rounded rectangle 52 x 16 at (24, 58), a prism from the head's front out to 0.02 cells",
    (_name, dx, dy) => {
      const { frame, mouth } = headAt(dx, dy);
      expectSpriteBox(frame, mouth, [24, 58, 76, 74], "mouth");
      expectRounded(frame, mouth, [24, 58, 52, 16, 2], "mouth");
      expectDepth(frame, mouth, 1, 1.02, "mouth");
    },
  );

  it.each(EIGHT)(
    "facing %s, its teeth are the #e8eef5 triangles of 3, prisms from the head's front out to 0.04 cells",
    (_name, dx, dy) => {
      const { frame, teeth } = headAt(dx, dy);
      expectCorners(frame, teeth, [...UPPER_TEETH, ...LOWER_TEETH], "teeth");
      expectDepth(frame, teeth, 1, 1.04, "teeth");
    },
  );

  it.each(EIGHT)(
    "facing %s with its eyes shut, its eyes and glints are not drawn, and the rest of it is as with them open",
    (_name, dx, dy) => {
      const shut = headAt(dx, dy, true);
      expect(shut.eyes, "no eyes").toEqual([]);
      expect(shut.glints, "no glints").toEqual([]);
      const { frame } = shut;
      expectSpriteBox(frame, shut.head, [0, 0, 100, 90], "head");
      expectSpriteBox(frame, shut.facet, [-0.5, 65.5, 100.5, 90], "facet");
      expectSpriteBox(frame, shut.mouth, [24, 58, 76, 74], "mouth");
      expectCorners(
        frame,
        shut.teeth,
        [...UPPER_TEETH, ...LOWER_TEETH],
        "teeth",
      );
    },
  );

  it.each(EIGHT)(
    "facing %s with its eyes open, given so, it is as made without a face",
    (_name, dx, dy) => {
      const open = headAt(dx, dy, false);
      expectCorners(open.frame, open.eyes, EYE_CORNERS, "eyes");
      expectCorners(open.frame, open.glints, GLINT_CORNERS, "glints");
    },
  );
}

describe("3D-6 Figures: the Mazerat model, its head of 3", () => {
  describeHead(
    (dx, dy, eyesShut) =>
      eyesShut === undefined
        ? models.mazeratModel(dx, dy)
        : models.mazeratModel(dx, dy, { eyesShut, mouthOpen: false }),
    faceX,
  );
});

describe("3D-6 Figures: Blinking and mouth, the Mazerat's open mouth", () => {
  it.each(EIGHT)(
    "facing %s with its mouth open, the mouth's bottom edge is 6 units lower: 52 x 22 at (24, 58)",
    (_name, dx, dy) => {
      const { frame, mouth } = headOf(
        models.mazeratModel(dx, dy, { eyesShut: false, mouthOpen: true }),
        faceX(dx),
        dx,
        dy,
      );
      expectSpriteBox(frame, mouth, [24, 58, 76, 74 + OPEN_DROP], "mouth");
      expectRounded(frame, mouth, [24, 58, 52, 22, 2], "mouth");
      expectDepth(frame, mouth, 1, 1.02, "mouth");
    },
  );

  it.each(EIGHT)(
    "facing %s with its mouth open, the lower teeth are 6 units lower and the upper teeth where they were",
    (_name, dx, dy) => {
      const { frame, teeth } = headOf(
        models.mazeratModel(dx, dy, { eyesShut: false, mouthOpen: true }),
        faceX(dx),
        dx,
        dy,
      );
      expectCorners(
        frame,
        teeth,
        [...UPPER_TEETH, ...LOWER_TEETH_OPEN],
        "teeth",
      );
      expectDepth(frame, teeth, 1, 1.04, "teeth");
    },
  );

  it.each(FACES)(
    "with %s, the eyes, glints, mouth and teeth are drawn so, and the head and facet as ever",
    (_name, face) => {
      for (const [direction, dx, dy] of EIGHT) {
        const what = `facing ${direction}`;
        const head = headOf(
          models.mazeratModel(dx, dy, face),
          faceX(dx),
          dx,
          dy,
        );
        const { frame } = head;
        if (face.eyesShut) {
          expect(head.eyes, `${what}: no eyes`).toEqual([]);
          expect(head.glints, `${what}: no glints`).toEqual([]);
        } else {
          expectCorners(frame, head.eyes, EYE_CORNERS, `${what}: eyes`);
          expectCorners(frame, head.glints, GLINT_CORNERS, `${what}: glints`);
        }
        const bottom = face.mouthOpen ? 74 + OPEN_DROP : 74;
        expectSpriteBox(
          frame,
          head.mouth,
          [24, 58, 76, bottom],
          `${what}: mouth`,
        );
        expectCorners(
          frame,
          head.teeth,
          [
            ...UPPER_TEETH,
            ...(face.mouthOpen ? LOWER_TEETH_OPEN : LOWER_TEETH),
          ],
          `${what}: teeth`,
        );
        expectSpriteBox(frame, head.head, [0, 0, 100, 90], `${what}: head`);
        expectSpriteBox(
          frame,
          head.facet,
          [-0.5, 65.5, 100.5, 90],
          `${what}: facet`,
        );
      }
    },
  );
});

describe("3D-6 Figures: the Mazerat model", () => {
  it.each(EIGHT)(
    "facing %s, stands on the floor, 1.8 cells tall",
    (_name, dx, dy) => {
      for (const [faceName, face] of FACES) {
        const box = boundsOf(partsOf(models.mazeratModel(dx, dy, face)));
        expectNear(box.min.y, 0, CLOSE, `${faceName}: its lowest point`);
        expectNear(box.max.y, HEAD_TALL, CLOSE, `${faceName}: its top`);
      }
    },
  );

  it.each(STRAIGHT)(
    "facing %s, its head fills its face half, 2 x 2 cells and 1.8 tall (2.4), and the whole Mazerat is within its 4 x 2 footprint",
    (_name, dx, dy) => {
      const parts = partsOf(models.mazeratModel(dx, dy));
      const x = faceX(dx);
      expectBox(
        boundsOf(coloured(parts, HEAD, FACET)),
        [x, 0, 0],
        [x + 2, HEAD_TALL, 2],
        "head",
      );
      expectWithin(boundsOf(parts), [0, 0, 0], [4, HEAD_TALL, 2], "Mazerat");
    },
  );

  it.each(DIAGONAL)(
    "facing %s, its head is turned about its centre to the diagonal, so it reaches beyond its face half",
    (_name, dx, dy) => {
      const head = boundsOf(
        coloured(partsOf(models.mazeratModel(dx, dy)), HEAD),
      );
      const x = faceX(dx);
      // A 2 x 2 square on the floor turned 45° about (x + 1, 1): half its diagonal, √2, each way.
      expectNear(head.min.x, x + 1 - Math.SQRT2, EXACT, "its west end");
      expectNear(head.max.x, x + 1 + Math.SQRT2, EXACT, "its east end");
      expectNear(head.min.z, 1 - Math.SQRT2, EXACT, "its north end");
      expectNear(head.max.z, 1 + Math.SQRT2, EXACT, "its south end");
    },
  );

  it.each(EIGHT)(
    "facing %s, has its #8dffa6 arrow from 0.1 to 0.5 cells above the floor, in its spear half",
    (_name, dx, dy) => {
      const arrow = coloured(partsOf(models.mazeratModel(dx, dy)), ARROW);
      expect(arrow.length, "has an arrow").toBeGreaterThan(0);
      const box = boundsOf(arrow);
      expectNear(box.min.y, 0.1, EXACT, "the arrow's bottom");
      expectNear(box.max.y, 0.5, EXACT, "the arrow's top");
      const spear = 2 - faceX(dx);
      expectWithin(box, [spear, 0, 0], [spear + 2, 2, 2], "arrow");
    },
  );

  it.each(EIGHT)(
    "facing %s, its arrow is centred on its spear half's centre, 1.6 cells long and 1.04 wide, turned to its direction and pointing in it",
    (_name, dx, dy) => {
      const arrow = coloured(partsOf(models.mazeratModel(dx, dy)), ARROW);
      const points = pointsOf(arrow);
      expect(points.length, "has an arrow").toBeGreaterThan(0);
      const spear = 2 - faceX(dx);
      const length = Math.hypot(dx, dy);
      const [ux, uz] = [dx / length, dy / length];
      const [cx, cz] = [spear + 1, 1];
      const along = points.map((p) => (p.x - cx) * ux + (p.z - cz) * uz);
      const across = points.map((p) => (p.x - cx) * uz - (p.z - cz) * ux);
      expectNear(Math.min(...along), -0.8, EXACT, "its tail, along");
      expectNear(Math.max(...along), 0.8, EXACT, "its point, along");
      expectNear(Math.min(...across), -0.52, EXACT, "one side, across");
      expectNear(Math.max(...across), 0.52, EXACT, "the other side, across");
      expectPointing(arrow, cx, cz, dx, dy, "arrow");
    },
  );

  it.each(EIGHT)(
    "facing %s, uses only the Mazerat's colours, with all of them while its eyes are open",
    (_name, dx, dy) => {
      expect(coloursOf(partsOf(models.mazeratModel(dx, dy))).map(hex)).toEqual(
        [FACET, DARK, HEAD, ARROW, GLINT, WHITE].sort((a, b) => a - b).map(hex),
      );
      expect(
        coloursOf(
          partsOf(
            models.mazeratModel(dx, dy, { eyesShut: true, mouthOpen: true }),
          ),
        ).map(hex),
      ).toEqual(
        [FACET, DARK, HEAD, ARROW, WHITE].sort((a, b) => a - b).map(hex),
      );
    },
  );

  it("is a different model for each direction, the face half on the right only for down-left, left and up-left", () => {
    for (const [name, dx, dy] of EIGHT) {
      const head = boundsOf(
        coloured(partsOf(models.mazeratModel(dx, dy)), HEAD),
      );
      const centre = head.getCenter(new THREE.Vector3());
      expect(centre.x < 2, `${name}: head on the left`).toBe(dx >= 0);
    }
  });
});

describe("3D-6 Figures: the ghost model", () => {
  const ghost = (dx: Axis, dy: Axis, eyesShut?: boolean): THREE.Object3D =>
    eyesShut === undefined
      ? models.ghostModel(dx, dy)
      : models.ghostModel(dx, dy, { eyesShut });

  describeHead(ghost, () => 0);

  it.each(EIGHT)(
    "facing %s, stands on the floor, 1.8 cells tall",
    (_name, dx, dy) => {
      for (const eyesShut of [false, true]) {
        const box = boundsOf(partsOf(ghost(dx, dy, eyesShut)));
        expectNear(box.min.y, 0, CLOSE, `eyes shut ${eyesShut}: lowest point`);
        expectNear(box.max.y, HEAD_TALL, CLOSE, `eyes shut ${eyesShut}: top`);
      }
    },
  );

  it.each(STRAIGHT)(
    "facing %s, its head fills its 2 x 2 cells, 1.8 tall",
    (_name, dx, dy) => {
      const parts = partsOf(models.ghostModel(dx, dy));
      expectBox(
        boundsOf(coloured(parts, HEAD, FACET)),
        [0, 0, 0],
        [2, HEAD_TALL, 2],
        "head",
      );
      expectWithin(boundsOf(parts), [0, 0, 0], [2, HEAD_TALL, 2], "ghost");
    },
  );

  it.each(DIAGONAL)(
    "facing %s, its head is turned about the centre of its 2 x 2 cells to the diagonal",
    (_name, dx, dy) => {
      const head = boundsOf(coloured(partsOf(models.ghostModel(dx, dy)), HEAD));
      expectNear(head.min.x, 1 - Math.SQRT2, EXACT, "its west end");
      expectNear(head.max.x, 1 + Math.SQRT2, EXACT, "its east end");
      expectNear(head.min.z, 1 - Math.SQRT2, EXACT, "its north end");
      expectNear(head.max.z, 1 + Math.SQRT2, EXACT, "its south end");
    },
  );

  it.each(EIGHT)(
    "facing %s, is the Mazerat's head alone, without the arrow",
    (_name, dx, dy) => {
      expect(coloursOf(partsOf(models.ghostModel(dx, dy))).map(hex)).toEqual(
        [FACET, DARK, HEAD, GLINT, WHITE].sort((a, b) => a - b).map(hex),
      );
    },
  );

  it.each(EIGHT)(
    "facing %s, its mouth is shut: the mouth 52 x 16 and the lower teeth where they are in 3",
    (_name, dx, dy) => {
      for (const eyesShut of [false, true]) {
        const { frame, mouth, teeth } = headOf(
          ghost(dx, dy, eyesShut),
          0,
          dx,
          dy,
        );
        expectSpriteBox(frame, mouth, [24, 58, 76, 74], "mouth");
        expectCorners(frame, teeth, [...UPPER_TEETH, ...LOWER_TEETH], "teeth");
      }
    },
  );

  it.each(EIGHT)("facing %s, is drawn at opacity 0.6", (_name, dx, dy) => {
    for (const eyesShut of [false, true]) {
      const parts = partsOf(ghost(dx, dy, eyesShut));
      expect(parts.length).toBeGreaterThan(0);
      for (const part of parts) {
        const what = `eyes shut ${eyesShut}: ${hex(part.colour ?? 0)}`;
        expect(part.transparent, `${what} transparent`).toBe(true);
        expect(part.opacity, `${what} opacity`).toBeCloseTo(0.6, 6);
      }
    }
  });
});

// Spec 3D-6 (Blinking and mouth: `?preview=models` shows them with their eyes open and mouths
// closed) and 3D-11 (Previews). The models are in their own coordinates, so heights are above the
// floor: the eyes are drawn from 0.8 to 1.24 cells up (sprite y 50 to 28), and a shut mouth's
// bottom edge is 0.32 cells up (y 74), an open one's 0.2 (y 80).
describe("3D-11 Previews: ?preview=models shows the Mazerats and the ghost with their eyes open and their mouths shut", () => {
  const MOUTH_SHUT_BOTTOM = HEAD_TALL - 74 * UNIT;

  function heads(): [string, THREE.Object3D][] {
    const shown = preview.previewModels();
    return shown
      .filter(([name]) => /\bghost/i.test(name) || /\bMazerat/i.test(name))
      .filter(([name]) => !/shot/i.test(name))
      .map(([name, model]) => [name, model]);
  }

  it("shows a Mazerat in each of its 8 directions and a ghost", () => {
    const names = heads().map(([name]) => name);
    expect(
      names.filter((n) => /\bMazerat/i.test(n)).length,
    ).toBeGreaterThanOrEqual(8);
    expect(
      names.filter((n) => /\bghost/i.test(n)).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("each of them has its eyes and glints drawn", () => {
    for (const [name, model] of heads()) {
      const parts = partsOf(model);
      expect(
        pointsOf(coloured(parts, GLINT)).length,
        `${name}: glints`,
      ).toBeGreaterThan(0);
      expect(
        pointsOf(coloured(parts, DARK)).filter((p) => p.y > 0.7).length,
        `${name}: eyes`,
      ).toBeGreaterThan(0);
    }
  });

  it("each of them has its mouth shut", () => {
    for (const [name, model] of heads()) {
      const dark = pointsOf(coloured(partsOf(model), DARK));
      expect(dark.length, `${name}: has a mouth`).toBeGreaterThan(0);
      expectNear(
        Math.min(...dark.map((p) => p.y)),
        MOUTH_SHUT_BOTTOM,
        EXACT,
        `${name}: its mouth's bottom edge, above the floor,`,
      );
    }
  });
});

describe("3D-6 Figures: the nest model", () => {
  const HITS = [0, 1, 4, 5, 7, 9, 10, 12, 14, 15, 18, 19];

  it.each(HITS)(
    "with %s hits taken, stands on the floor, 4 x 4 cells and 4 tall",
    (hits) => {
      const box = boundsOf(partsOf(models.nestModel(hits)));
      expectBox(box, [0, 0, 0], [4, 4, 4], "nest");
      expect(Math.abs(box.min.y), "stands on the floor").toBeLessThanOrEqual(
        CLOSE,
      );
    },
  );

  it.each(HITS)(
    "with %s hits taken, has a frame round the whole box in its stage's colour, and no other stage's",
    (hits) => {
      const stage = STAGES[Math.floor(hits / 5)];
      const parts = partsOf(models.nestModel(hits));
      expectBox(
        boundsOf(coloured(parts, stage)),
        [0, 0, 0],
        [4, 4, 4],
        "frame",
      );
      const others = STAGES.filter((c) => c !== stage);
      expect(coloursOf(coloured(parts, ...others)).map(hex)).toEqual([]);
    },
  );

  it.each([
    [0, 4, 0x30d0d0],
    [5, 9, 0x40c040],
    [10, 14, 0xf08c20],
    [15, 19, 0xf03c3c],
  ])(
    "is drawn in the same stage colour from %s to %s hits taken",
    (first, last, colour) => {
      for (let hits = first; hits <= last; hits++) {
        expect(
          coloursOf(coloured(partsOf(models.nestModel(hits)), colour)).map(hex),
          `${hits} hits`,
        ).toEqual([hex(colour)]);
      }
    },
  );

  it("has a core inside its frame, centred in it", () => {
    for (const hits of [0, 10]) {
      const parts = partsOf(models.nestModel(hits), true);
      const inside = parts.filter((p) => {
        const box = boundsOf([p]);
        return (
          box.min.x > TOL &&
          box.min.y > TOL &&
          box.min.z > TOL &&
          box.max.x < 4 - TOL &&
          box.max.y < 4 - TOL &&
          box.max.z < 4 - TOL
        );
      });
      expect(
        inside.length,
        `${hits} hits: a part inside the frame`,
      ).toBeGreaterThan(0);
      const centre = boundsOf(inside).getCenter(new THREE.Vector3());
      expect(centre.distanceTo(new THREE.Vector3(2, 2, 2))).toBeLessThanOrEqual(
        TOL,
      );
    }
  });
});

// Spec 3D-6, Figures (WP 15b): the Vermazer's shots are centred 1 cell above the floor on their
// 2 x 2 cells.
const SHOT_CENTRE = new THREE.Vector3(1, 1, 1);
const BODY = 0.25;
const REACH = 0.5;
const CONE_BASE = 0.08;
// The angle between neighbouring vertices of a regular icosahedron, seen from its centre.
const ICOSAHEDRON = (Math.acos(1 / Math.sqrt(5)) * 180) / Math.PI;

function angleBetween(a: THREE.Vector3, b: THREE.Vector3): number {
  return (a.angleTo(b) * 180) / Math.PI;
}

// The spikes' tips: the vertices 0.5 cells from the shot's centre, or farther, each once.
function tipsOf(points: readonly THREE.Vector3[]): THREE.Vector3[] {
  return distinct(
    points.filter((p) => p.distanceTo(SHOT_CENTRE) >= REACH - EXACT),
  );
}

// The directions from the shot's centre to the tips.
function spikesOf(points: readonly THREE.Vector3[]): THREE.Vector3[] {
  return tipsOf(points).map((p) => p.clone().sub(SHOT_CENTRE).normalize());
}

// Whether the point q, an offset from the shot's centre, lies on the cone along the direction `spike`: its
// base, of radius 0.08, centred on the body's surface, and its tip 0.5 cells out.
function onCone(q: THREE.Vector3, spike: THREE.Vector3): boolean {
  const height = q.dot(spike);
  const s = height - BODY;
  const r = q.clone().sub(spike.clone().multiplyScalar(height)).length();
  const onBase = Math.abs(s) <= EXACT && r <= CONE_BASE + EXACT;
  const onSide =
    s >= -EXACT &&
    s <= REACH - BODY + EXACT &&
    Math.abs(r - CONE_BASE * (1 - s / (REACH - BODY))) <= EXACT;
  return onBase || onSide;
}

const SPIKED = "a spiked sphere #9fdcff";
const BALL = "a sphere #ffd84a of radius 0.5";

// What the shot model is: SPIKED for a #9fdcff model with 12 tips 0.5 cells from its centre and
// nothing farther, BALL for a #ffd84a sphere of radius 0.5 at its centre, else a description.
function shapeOf(model: THREE.Object3D): string {
  const parts = partsOf(model);
  const colours = coloursOf(parts).map(hex).join();
  const points = pointsOf(parts);
  if (points.length === 0) return "nothing";
  const reach = Math.max(...points.map((p) => p.distanceTo(SHOT_CENTRE)));
  if (
    colours === hex(STAR) &&
    tipsOf(points).length === 12 &&
    Math.abs(reach - REACH) <= EXACT
  ) {
    return SPIKED;
  }
  if (colours === hex(SPHERE)) {
    const sphere = fitSphere(points);
    if (
      sphere.misfit <= EXACT &&
      Math.abs(sphere.radius - REACH) <= EXACT &&
      sphere.centre.distanceTo(SHOT_CENTRE) <= EXACT
    ) {
      return BALL;
    }
  }
  return `${colours}, reaching ${reach.toFixed(3)} from its centre`;
}

describe("3D-6 Figures: the Vermazer's shots", () => {
  const SPIKY = [1, 3, 5, 7, 99];

  it.each(SPIKY)(
    "its shot number %s is #9fdcff, within its 2 x 2 cells, reaching 0.5 cells from its centre 1 cell above the floor, and no farther",
    (number) => {
      const parts = partsOf(models.vermazerShotModel(number));
      expect(coloursOf(parts).map(hex)).toEqual([hex(STAR)]);
      expectWithin(boundsOf(parts), [0, 0, 0], [2, 2, 2], "spiked shot");
      const reach = Math.max(
        ...pointsOf(parts).map((p) => p.distanceTo(SHOT_CENTRE)),
      );
      expectNear(reach, REACH, EXACT, "its reach");
    },
  );

  it.each(SPIKY)(
    "its shot number %s has 12 spikes, pointing to the vertices of a regular icosahedron",
    (number) => {
      const points = pointsOf(partsOf(models.vermazerShotModel(number)));
      const tips = tipsOf(points);
      expect(tips.length, "12 tips").toBe(12);
      for (const tip of tips) {
        expectNear(tip.distanceTo(SHOT_CENTRE), REACH, EXACT, "a tip's reach");
      }
      const spikes = spikesOf(points);
      spikes.forEach((spike, i) => {
        const angles = spikes
          .filter((_, j) => j !== i)
          .map((other) => angleBetween(spike, other))
          .sort((a, b) => a - b);
        const want = [
          ...Array<number>(5).fill(ICOSAHEDRON),
          ...Array<number>(5).fill(180 - ICOSAHEDRON),
          180,
        ];
        angles.forEach((angle, k) => {
          expectNear(angle, want[k], 0.1, `spike ${i + 1}: angle ${k + 1}`);
        });
      });
    },
  );

  it.each(SPIKY)(
    "its shot number %s has a body, a sphere of radius 0.25 at its centre",
    (number) => {
      const points = pointsOf(partsOf(models.vermazerShotModel(number)));
      const spikes = spikesOf(points);
      expect(spikes.length, "guard: 12 spikes").toBe(12);
      // The body's vertices away from the spikes' bases (each of angular radius atan(0.08 /
      // 0.25), less than 18°).
      const body = points.filter((p) => {
        const q = p.clone().sub(SHOT_CENTRE);
        return (
          Math.abs(q.length() - BODY) <= EXACT &&
          spikes.every((spike) => angleBetween(q, spike) >= 18)
        );
      });
      expectSphere(body, SHOT_CENTRE, BODY, "body");
      // It is a whole sphere, reaching round the centre on every axis.
      for (const axis of ["x", "y", "z"] as const) {
        const offsets = body.map((p) => p[axis] - SHOT_CENTRE[axis]);
        expect(
          Math.min(...offsets),
          `the body reaches to -${axis}`,
        ).toBeLessThanOrEqual(-0.15);
        expect(
          Math.max(...offsets),
          `the body reaches to +${axis}`,
        ).toBeGreaterThanOrEqual(0.15);
      }
    },
  );

  it.each(SPIKY)(
    "its shot number %s has its spikes as cones of base radius 0.08, their bases' centres on the body's surface",
    (number) => {
      const points = pointsOf(partsOf(models.vermazerShotModel(number)));
      const spikes = spikesOf(points);
      expect(spikes.length, "guard: 12 spikes").toBe(12);
      const rims = spikes.map(() => 0);
      for (const p of points) {
        const q = p.clone().sub(SHOT_CENTRE);
        if (Math.abs(q.length() - BODY) <= EXACT) continue;
        const cone = spikes.findIndex((spike) => onCone(q, spike));
        expect(
          cone,
          `the vertex (${p.x}, ${p.y}, ${p.z}) is on the body or on a cone`,
        ).toBeGreaterThanOrEqual(0);
        const spike = spikes[cone];
        const height = q.dot(spike);
        if (Math.abs(height - BODY) <= EXACT) {
          const r = q
            .clone()
            .sub(spike.clone().multiplyScalar(height))
            .length();
          rims[cone] = Math.max(rims[cone], r);
        }
      }
      rims.forEach((rim, i) => {
        expectNear(rim, CONE_BASE, EXACT, `spike ${i + 1}: its base's radius`);
      });
    },
  );

  it.each([2, 4, 6, 8, 100])(
    "its shot number %s is a #ffd84a sphere of radius 0.5, centred 1 cell above the floor on its 2 x 2 cells",
    (number) => {
      const parts = partsOf(models.vermazerShotModel(number));
      expect(coloursOf(parts).map(hex)).toEqual([hex(SPHERE)]);
      expectWithin(boundsOf(parts), [0, 0, 0], [2, 2, 2], "sphere");
      expectSphere(pointsOf(parts), SHOT_CENTRE, REACH, "sphere");
    },
  );

  it("alternates the spiked sphere and the yellow sphere from the first shot on", () => {
    const shapes = [1, 2, 3, 4, 5, 6].map((n) =>
      shapeOf(models.vermazerShotModel(n)),
    );
    expect(shapes).toEqual([SPIKED, BALL, SPIKED, BALL, SPIKED, BALL]);
  });
});

// Spec 3 (Shots): the Vermazer's 1st, 3rd, 5th ... shot fired in a game is the snowflake and its
// 2nd, 4th ... the circle (in 3D, from WP 15b, the spiked sphere and the yellow sphere of 3D-6);
// the count starts again with every new game, and a shot keeps its shape for its whole flight,
// bounces included. The game state numbers each shot (`shot.number`, view-only data, 3) and the
// model follows the number.
describe("3D-6 Figures: the Vermazer's shot shape alternates per game (3, Shots)", () => {
  // A game without nests in an open field 64 x 48 whose only walls are column 0 and row 0, the
  // Vermazer facing east, at a skill level.
  function field(skill: string): GameState {
    const game = createGame(1, skill);
    return {
      ...game,
      maze: createGrid(64, 48, ({ x, y }) =>
        x === 0 || y === 0 ? "wall" : "open",
      ),
      nests: [],
      vermazer: { x: 20, y: 20, heading: 0 },
    };
  }

  function shotShape(number: number | undefined): string {
    expect(number, "the shot has a number").toBeDefined();
    return shapeOf(models.vermazerShotModel(number ?? 0));
  }

  // Fires `count` shots, one every 13 ticks (2.5), and returns the numbers of the new shots.
  function fireShots(start: GameState, count: number): number[] {
    let state = start;
    const numbers: number[] = [];
    while (numbers.length < count) {
      const before = new Set(state.shots.map((s) => s.number));
      state = step(state, { ...FIRE, turn: 23 });
      for (const shot of state.shots) {
        if (!before.has(shot.number)) numbers.push(shot.number ?? -1);
      }
    }
    return numbers;
  }

  it("the shots of a game are spiked, sphere, spiked, sphere ..., and a new game starts again with a spiked one", () => {
    const first = fireShots(field("A1"), 5);
    expect(first).toEqual([1, 2, 3, 4, 5]);
    expect(first.map(shotShape)).toEqual([SPIKED, BALL, SPIKED, BALL, SPIKED]);
    const again = fireShots(field("A1"), 2);
    expect(again.map(shotShape)).toEqual([SPIKED, BALL]);
  });

  it("a shot keeps its shape for its whole flight, bounces included", () => {
    // At G1 shots bounce (2.6). Two shots are fired toward the walls at an angle.
    let state = step(field("G1"), { ...FIRE, turn: 225 });
    for (let t = 0; t < 13; t++) state = step(state, NO_INPUT);
    state = step(state, { ...FIRE, turn: 10 });
    const seen = new Map<number, Set<string>>();
    let bounced = false;
    for (let t = 0; t < 400 && state.shots.length > 0; t++) {
      for (const shot of state.shots) {
        const number = shot.number ?? -1;
        const shapes = seen.get(number) ?? new Set<string>();
        shapes.add(shotShape(number));
        seen.set(number, shapes);
        bounced ||= shot.bounced === true;
      }
      state = step(state, NO_INPUT);
    }
    expect(bounced, "guard: a shot bounced").toBe(true);
    expect([...seen.keys()].sort()).toEqual([1, 2]);
    expect([...(seen.get(1) ?? [])]).toEqual([SPIKED]);
    expect([...(seen.get(2) ?? [])]).toEqual([BALL]);
  });
});

describe("3D-6 Figures: the Mazerat's shot model", () => {
  it.each(EIGHT)(
    "flying %s, is a #8dffa6 arrow 1 cell above the floor, within its 2 x 2 cells",
    (_name, dx, dy) => {
      const parts = partsOf(models.mazeratShotModel(dx, dy));
      expect(coloursOf(parts).map(hex)).toEqual([hex(ARROW)]);
      const box = boundsOf(parts);
      expectWithin(box, [0, 0, 0], [2, 2, 2], "Mazerat's shot");
      const centre = box.getCenter(new THREE.Vector3());
      expect(
        Math.abs(centre.y - 1),
        "1 cell above the floor",
      ).toBeLessThanOrEqual(TOL);
    },
  );

  it.each(EIGHT)("flying %s, points in its direction", (_name, dx, dy) => {
    expectPointing(
      partsOf(models.mazeratShotModel(dx, dy)),
      1,
      1,
      dx,
      dy,
      "Mazerat's shot",
    );
  });

  it.each(STRAIGHT)(
    "flying %s, is centred on its cells across its direction",
    (_name, dx, dy) => {
      const centre = boundsOf(
        partsOf(models.mazeratShotModel(dx, dy)),
      ).getCenter(new THREE.Vector3());
      const across = dx === 0 ? centre.x : centre.z;
      expect(Math.abs(across - 1)).toBeLessThanOrEqual(CLOSE + 0.01);
    },
  );
});

describe("3D-6 Figures: each call makes a model of its own", () => {
  it("two models of the same figure are different objects", () => {
    expect(models.mazeratModel(1, 0)).not.toBe(models.mazeratModel(1, 0));
    expect(models.nestModel(0)).not.toBe(models.nestModel(0));
  });
});
