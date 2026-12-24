import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGrid } from "../../src/core/grid";
import { createGame, NO_INPUT, type GameState } from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as models from "../../src/render/models";
import { FIRE } from "../aim";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-6 (Figures), 3 (Nest: the stage colours; Shots: the Vermazer's shots alternate),
// 2.4 (the face and spear halves), 2.10 (footprints) and 3D-12.1 WP 12 and WP 15b: the low-poly
// models of the figures, from functions in `src/render/models.ts`, each returning a new Three.js
// `Object3D`:
//
// - `mazeratModel(dx, dy)`: a Mazerat whose direction is (dx, dy), each -1, 0 or 1 and not both 0
//   (2.4: x toward increasing columns, y toward increasing rows).
// - `ghostModel(dx, dy)`: a ghost whose direction is (dx, dy).
// - `nestModel(hits)`: a nest that has taken `hits` hits, 0 to 19 (2.3).
// - `vermazerShotModel(number)`: the Vermazer's shot with that number among its shots fired in
//   the game, from 1 (3: `shot.number` in the game state).
// - `mazeratShotModel(dx, dy)`: a Mazerat's shot flying in direction (dx, dy).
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
// space (their vertices), with their materials' colours and opacities:
// - Every figure stands on the floor and fills its footprint of 2.10: the Mazerat 4 x 2 cells and
//   2 tall, the ghost 2 x 2 x 2, the nest 4 x 4 and 4 tall. "Fills" is checked to a tenth of a cell
//   (TOL). The eyes, pupils and mouth sit on the head's surface (below), so they stand out of the
//   head's 2 x 2 cells toward the direction: a pupil's far side is √0.75 + 0.25 + 0.12 ≈ 1.24
//   cells from the head's centre along it. So the footprint is checked for everything but those.
// - The head (WP 15b), of the Mazerat's face half (2.4: the right half when its direction is
//   down-left, left or up-left, else the left half) and of the ghost: a sphere of radius 1 resting
//   on the floor, centred on its 2 x 2 cells 1 cell up, #3ddc5a above 0.5 cells over the floor and
//   #24a844 below (the band), at least 24 segments around (24 different angles about its vertical
//   axis among its #3ddc5a vertices); two eyes, spheres #e8eef5 of radius 0.25, centred on the
//   head's surface 1.3 cells above the floor and 0.4 cells either side of the line through its
//   centre in its direction, so √(1 − 0.3² − 0.4²) = √0.75 cells ahead of its centre along the
//   direction; on each, a #05070d pupil, a sphere of radius 0.12 centred on the eye's surface at
//   its point farthest along the direction, so 0.25 cells ahead of the eye's centre; a #05070d
//   mouth, a bar 0.6 cells wide and 0.1 tall, 0.8 cells above the floor, on the head's surface
//   facing the direction. The direction is the unit vector of (dx, dy) on the floor plane.
// - The Mazerat's spear half holds an arrow-shaped prism #8dffa6 pointing in its direction: the
//   arrow's point is on the line through the spear half's centre along the direction, ahead of
//   that centre. The Mazerat uses only those five colours.
// - The ghost: the Mazerat's head alone, all at opacity 0.6.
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
// The sizes WP 15b gives are checked to EXACT, a thousandth of a cell, on the vertices: a sphere's
// vertices lie on it (its centre and radius are fitted to them), and a cone's on its surface.
//
// Colours are read as sRGB hex numbers (`Color.getHex()`), as the palette gives them; a
// material with vertex colours counts each vertex's colour times the material's.

const TOL = 0.1;
const CLOSE = 1e-6;
const EXACT = 1e-3;

const HEAD = 0x3ddc5a;
const BAND = 0x24a844;
const EYES = 0x05070d;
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

// Spec 3D-6: the head of a figure whose face half's top-left corner is at x = `x`, going
// (dx, dy): its centre, 1 cell up in the middle of its 2 x 2 cells, and for a point, how far it is
// ahead of that centre along the direction and to one side of it across the direction, on the
// floor plane.
interface Head {
  readonly centre: THREE.Vector3;
  readonly along: (p: THREE.Vector3) => number;
  readonly across: (p: THREE.Vector3) => number;
}

function headAt(x: number, dx: number, dy: number): Head {
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uz = dy / length;
  const centre = new THREE.Vector3(x + 1, 1, 1);
  return {
    centre,
    along: (p) => (p.x - centre.x) * ux + (p.z - centre.z) * uz,
    across: (p) => (p.x - centre.x) * uz - (p.z - centre.z) * ux,
  };
}

// The points on each side of the line through the head's centre along its direction.
function bySide(
  head: Head,
  points: readonly THREE.Vector3[],
): [THREE.Vector3[], THREE.Vector3[]] {
  return [
    points.filter((p) => head.across(p) > 0),
    points.filter((p) => head.across(p) < 0),
  ];
}

// The pupils are 1.3 cells up and reach down to 1.18; the mouth is about 0.8 cells up.
const PUPILS_ABOVE = 1;

// Spec 3D-6: the eyes' place ahead of the head's centre, on its surface 0.3 cells above its
// centre and 0.4 cells to the side: √(1 − 0.3² − 0.4²).
const EYE_AHEAD = Math.sqrt(1 - 0.3 ** 2 - 0.4 ** 2);
// The mouth's height above the head's centre is −0.2, so the surface there is √(1 − 0.2²) ahead.
const MOUTH_AHEAD = Math.sqrt(1 - 0.2 ** 2);
// The radius of the head's horizontal circle at 0.5 cells above the floor, where the band ends.
const BAND_RADIUS = Math.sqrt(1 - 0.5 ** 2);
// The mouth's sizes are checked to this; a flat bar tilted to follow the surface is a little
// taller than 0.1 along the vertical.
const MOUTH_TOL = 0.025;

// Spec 3D-6, Figures (WP 15b): the checks of the sphere head, shared by the Mazerat, on its face
// half, and the ghost.
function describeHead(
  make: (dx: Axis, dy: Axis) => THREE.Object3D,
  face: (dx: number) => number,
): void {
  it.each(EIGHT)(
    "facing %s, its head is a sphere of radius 1 resting on the floor, centred on its 2 x 2 cells",
    (_name, dx, dy) => {
      const parts = partsOf(make(dx, dy));
      const head = headAt(face(dx), dx, dy);
      const points = pointsOf(coloured(parts, HEAD, BAND));
      expectSphere(points, head.centre, 1, "head");
      expect(
        Math.min(...points.map((p) => p.y)),
        "rests on the floor",
      ).toBeCloseTo(0, 6);
    },
  );

  it.each(EIGHT)(
    "facing %s, its head is #3ddc5a above 0.5 cells over the floor and #24a844 below",
    (_name, dx, dy) => {
      const parts = partsOf(make(dx, dy));
      const x = face(dx);
      expectBox(
        boundsOf(coloured(parts, HEAD)),
        [x, 0.5, 0],
        [x + 2, 2, 2],
        "#3ddc5a part",
      );
      expectBox(
        boundsOf(coloured(parts, BAND)),
        [x + 1 - BAND_RADIUS, 0, 1 - BAND_RADIUS],
        [x + 1 + BAND_RADIUS, 0.5, 1 + BAND_RADIUS],
        "#24a844 band",
      );
    },
  );

  it.each(EIGHT)(
    "facing %s, its head has at least 24 segments around",
    (_name, dx, dy) => {
      const head = headAt(face(dx), dx, dy);
      const angles = new Set(
        pointsOf(coloured(partsOf(make(dx, dy)), HEAD))
          .filter(
            (p) => Math.hypot(p.x - head.centre.x, p.z - head.centre.z) > 0.3,
          )
          .map((p) => {
            const degrees =
              (Math.atan2(p.z - head.centre.z, p.x - head.centre.x) * 180) /
              Math.PI;
            const rounded = Math.round((((degrees % 360) + 360) % 360) * 100);
            return rounded === 36000 ? 0 : rounded;
          }),
      );
      expect(angles.size).toBeGreaterThanOrEqual(24);
    },
  );

  it.each(EIGHT)(
    "facing %s, has two #e8eef5 eyes of radius 0.25, centred on the head's surface 1.3 cells up and 0.4 cells either side of its centre line, facing its direction",
    (_name, dx, dy) => {
      const head = headAt(face(dx), dx, dy);
      const white = pointsOf(coloured(partsOf(make(dx, dy)), WHITE));
      expect(white.length, "has #e8eef5 eyes").toBeGreaterThan(0);
      bySide(head, white).forEach((points, side) => {
        const what = `eye ${side + 1}`;
        expect(points.length, `${what}: one on each side`).toBeGreaterThan(0);
        const eye = fitSphere(points);
        expect(eye.misfit, `${what}: a sphere`).toBeLessThanOrEqual(EXACT);
        expectNear(eye.radius, 0.25, EXACT, `${what}: its radius`);
        expectNear(eye.centre.y, 1.3, EXACT, `${what}: its height`);
        expectNear(
          Math.abs(head.across(eye.centre)),
          0.4,
          EXACT,
          `${what}: its distance from the centre line`,
        );
        expectNear(
          head.along(eye.centre),
          EYE_AHEAD,
          EXACT,
          `${what}: how far ahead of the head's centre it is`,
        );
        expectNear(
          eye.centre.distanceTo(head.centre),
          1,
          EXACT,
          `${what}: on the head's surface`,
        );
      });
    },
  );

  it.each(EIGHT)(
    "facing %s, has a #05070d pupil of radius 0.12 on each eye, centred on its surface at its point farthest along its direction",
    (_name, dx, dy) => {
      const head = headAt(face(dx), dx, dy);
      const dark = pointsOf(coloured(partsOf(make(dx, dy)), EYES)).filter(
        (p) => p.y > PUPILS_ABOVE,
      );
      expect(dark.length, "has #05070d pupils").toBeGreaterThan(0);
      bySide(head, dark).forEach((points, side) => {
        const what = `pupil ${side + 1}`;
        expect(points.length, `${what}: one on each eye`).toBeGreaterThan(0);
        const pupil = fitSphere(points);
        expect(pupil.misfit, `${what}: a sphere`).toBeLessThanOrEqual(EXACT);
        expectNear(pupil.radius, 0.12, EXACT, `${what}: its radius`);
        // The eye's centre, and 0.25 cells from it along the direction, level with it.
        expectNear(pupil.centre.y, 1.3, EXACT, `${what}: its height`);
        expectNear(
          Math.abs(head.across(pupil.centre)),
          0.4,
          EXACT,
          `${what}: its distance from the centre line`,
        );
        expectNear(
          head.along(pupil.centre),
          EYE_AHEAD + 0.25,
          EXACT,
          `${what}: how far ahead of the head's centre it is`,
        );
      });
    },
  );

  it.each(EIGHT)(
    "facing %s, has a #05070d mouth, a bar 0.6 cells wide and 0.1 tall, 0.8 cells up on the head's surface facing its direction",
    (_name, dx, dy) => {
      const head = headAt(face(dx), dx, dy);
      const mouth = pointsOf(coloured(partsOf(make(dx, dy)), EYES)).filter(
        (p) => p.y <= PUPILS_ABOVE,
      );
      expect(mouth.length, "has a #05070d mouth").toBeGreaterThan(0);
      const heights = mouth.map((p) => p.y);
      const sides = mouth.map((p) => head.across(p));
      const ahead = mouth.map((p) => head.along(p));
      const [low, high] = [Math.min(...heights), Math.max(...heights)];
      const [left, right] = [Math.min(...sides), Math.max(...sides)];
      expectNear((low + high) / 2, 0.8, MOUTH_TOL, "its height");
      expectNear(high - low, 0.1, MOUTH_TOL, "how tall it is");
      expectNear(right - left, 0.6, MOUTH_TOL, "how wide it is");
      expectNear((left + right) / 2, 0, MOUTH_TOL, "centred on the line");
      expect(
        Math.max(...ahead),
        "it shows on the head's surface toward the direction",
      ).toBeGreaterThanOrEqual(MOUTH_AHEAD - 0.02);
      expect(
        Math.min(...ahead),
        "it lies on the head's surface",
      ).toBeGreaterThanOrEqual(MOUTH_AHEAD - TOL);
    },
  );
}

describe("3D-6 Figures: the Mazerat model", () => {
  it.each(EIGHT)(
    "facing %s, stands on the floor, 2 cells tall, its head and arrow within its 4 x 2 footprint",
    (_name, dx, dy) => {
      const parts = partsOf(models.mazeratModel(dx, dy));
      const box = boundsOf(parts);
      expect(Math.abs(box.min.y), "stands on the floor").toBeLessThanOrEqual(
        CLOSE,
      );
      expect(Math.abs(box.max.y - 2), "2 cells tall").toBeLessThanOrEqual(
        CLOSE,
      );
      expectWithin(
        boundsOf(coloured(parts, HEAD, BAND, ARROW)),
        [0, 0, 0],
        [4, 2, 2],
        "Mazerat",
      );
    },
  );

  it.each(EIGHT)(
    "facing %s, its head fills its face half, 2 x 2 x 2 (2.4)",
    (_name, dx, dy) => {
      const head = coloured(partsOf(models.mazeratModel(dx, dy)), HEAD, BAND);
      const x = faceX(dx);
      expectBox(boundsOf(head), [x, 0, 0], [x + 2, 2, 2], "head");
    },
  );

  describeHead(models.mazeratModel, faceX);

  it.each(EIGHT)(
    "facing %s, has a #8dffa6 arrow in its spear half pointing in its direction",
    (_name, dx, dy) => {
      const arrow = coloured(partsOf(models.mazeratModel(dx, dy)), ARROW);
      expect(arrow.length, "has an arrow").toBeGreaterThan(0);
      const spear = 2 - faceX(dx);
      expectWithin(boundsOf(arrow), [spear, 0, 0], [spear + 2, 2, 2], "arrow");
      expectPointing(arrow, spear + 1, 1, dx, dy, "arrow");
    },
  );

  it.each(EIGHT)(
    "facing %s, uses only the Mazerat's colours",
    (_name, dx, dy) => {
      expect(coloursOf(partsOf(models.mazeratModel(dx, dy))).map(hex)).toEqual(
        [BAND, EYES, HEAD, ARROW, WHITE].sort((a, b) => a - b).map(hex),
      );
    },
  );

  it("is a different model for each direction, the face half on the right only for down-left, left and up-left", () => {
    for (const [name, dx, dy] of EIGHT) {
      const head = boundsOf(
        coloured(partsOf(models.mazeratModel(dx, dy)), HEAD, BAND),
      );
      expect(head.min.x < 1, `${name}: head on the left`).toBe(dx >= 0);
    }
  });
});

describe("3D-6 Figures: the ghost model", () => {
  it.each(EIGHT)(
    "facing %s, is a head filling 2 x 2 x 2 cells, standing on the floor, 2 cells tall",
    (_name, dx, dy) => {
      const parts = partsOf(models.ghostModel(dx, dy));
      const box = boundsOf(parts);
      expect(Math.abs(box.min.y), "stands on the floor").toBeLessThanOrEqual(
        CLOSE,
      );
      expect(Math.abs(box.max.y - 2), "2 cells tall").toBeLessThanOrEqual(
        CLOSE,
      );
      expectBox(
        boundsOf(coloured(parts, HEAD, BAND)),
        [0, 0, 0],
        [2, 2, 2],
        "head",
      );
    },
  );

  describeHead(models.ghostModel, () => 0);

  it.each(EIGHT)(
    "facing %s, is the Mazerat's head alone: head, band, eyes, pupils and mouth, no arrow",
    (_name, dx, dy) => {
      expect(coloursOf(partsOf(models.ghostModel(dx, dy))).map(hex)).toEqual(
        [BAND, EYES, HEAD, WHITE].sort((a, b) => a - b).map(hex),
      );
    },
  );

  it.each(EIGHT)("facing %s, is drawn at opacity 0.6", (_name, dx, dy) => {
    const parts = partsOf(models.ghostModel(dx, dy));
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(part.transparent, `${hex(part.colour ?? 0)} transparent`).toBe(
        true,
      );
      expect(part.opacity, `${hex(part.colour ?? 0)} opacity`).toBeCloseTo(
        0.6,
        6,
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
