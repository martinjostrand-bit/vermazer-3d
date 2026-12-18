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
// 2.4 (the face and spear halves), 2.10 (footprints) and 3D-12.1 WP 12: the low-poly models of
// the figures, from functions in `src/render/models.ts`, each returning a new Three.js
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
// space, with their materials' colours and opacities:
// - Every figure stands on the floor and fills its footprint of 2.10: the Mazerat 4 x 2 cells and
//   2 tall, the ghost 2 x 2 x 2, the nest 4 x 4 and 4 tall. "Fills" is checked to a tenth of a cell
//   (TOL), so that eyes may stand out of a face a little.
// - The Mazerat: its face half (2.4: the right half when its direction is down-left, left or
//   up-left, else the left half) is a box head #3ddc5a, 2 x 2 x 2, with a #24a844 lower band and
//   #05070d eyes facing its direction; its spear half holds an arrow-shaped prism #8dffa6 pointing
//   in its direction: the arrow's point is on the line through the spear half's centre along the
//   direction, ahead of that centre. It uses only those four colours.
// - The ghost: the Mazerat's head alone, 2 x 2 x 2, all at opacity 0.6, eyes facing its direction.
// - The nest: a frame of the edges of a 4 x 4 x 4 box in its colour stage (3, Nest: #30d0d0 for
//   0-4 hits taken, #40c040 for 5-9, #f08c20 for 10-14, #f03c3c for 15-19) around a core cube.
// - Shots, 1 cell above the floor (their centre 1 cell up), within their 2 x 2 cells: the
//   Vermazer's 1st, 3rd, 5th ... shot a snowflake-shaped flat star #9fdcff, its 2nd, 4th ... a
//   sphere #ffd84a (3, Shots); a Mazerat's shot its arrow prism #8dffa6, pointing in its
//   direction, centred on its cells.
//
// Colours are read as sRGB hex numbers (`Color.getHex()`), as the palette gives them; a
// material with vertex colours counts each vertex's colour times the material's.

const TOL = 0.1;
const CLOSE = 1e-6;

const HEAD = 0x3ddc5a;
const BAND = 0x24a844;
const EYES = 0x05070d;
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

function centroid(parts: readonly Part[]): THREE.Vector3 {
  const points = parts.flatMap((p) => [...p.points]);
  const sum = new THREE.Vector3();
  for (const p of points) sum.add(p);
  return sum.divideScalar(points.length);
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

describe("3D-6 Figures: the Mazerat model", () => {
  it.each(EIGHT)(
    "facing %s, stands on the floor, 2 cells tall, within its 4 x 2 footprint",
    (_name, dx, dy) => {
      const box = boundsOf(partsOf(models.mazeratModel(dx, dy)));
      expectWithin(box, [0, 0, 0], [4, 2, 2], "Mazerat");
      expect(Math.abs(box.min.y), "stands on the floor").toBeLessThanOrEqual(
        CLOSE,
      );
      expect(Math.abs(box.max.y - 2), "2 cells tall").toBeLessThanOrEqual(
        CLOSE,
      );
    },
  );

  it.each(EIGHT)(
    "facing %s, has a 2 x 2 x 2 box head filling its face half (2.4)",
    (_name, dx, dy) => {
      const head = coloured(partsOf(models.mazeratModel(dx, dy)), HEAD, BAND);
      const x = faceX(dx);
      expectBox(boundsOf(head), [x, 0, 0], [x + 2, 2, 2], "head");
    },
  );

  it.each(EIGHT)(
    "facing %s, has a #24a844 band along the bottom of its head",
    (_name, dx, dy) => {
      const band = coloured(partsOf(models.mazeratModel(dx, dy)), BAND);
      const box = boundsOf(band);
      const x = faceX(dx);
      expectWithin(box, [x, 0, 0], [x + 2, 1, 2], "band");
      expect(box.min.y, "the band is at the bottom").toBeLessThanOrEqual(TOL);
      expect(box.max.y, "the band has a height").toBeGreaterThan(0);
    },
  );

  it.each(EIGHT)(
    "facing %s, has #05070d eyes on the side of its head facing its direction",
    (_name, dx, dy) => {
      const parts = partsOf(models.mazeratModel(dx, dy));
      const eyes = coloured(parts, EYES);
      expect(eyes.length, "has eyes").toBeGreaterThan(0);
      const x = faceX(dx);
      expectWithin(boundsOf(eyes), [x, 0, 0], [x + 2, 2, 2], "eyes");
      const c = centroid(eyes);
      const length = Math.hypot(dx, dy);
      const forward = ((c.x - (x + 1)) * dx + (c.z - 1) * dy) / length;
      // On the side toward the direction: a straight direction's face is 1 cell from the head's
      // centre, and the eyes are nearer it than the centre; a diagonal's eyes are on one of the
      // two faces toward it, or on the edge between, 1/sqrt(2) from the centre along it.
      expect(forward, "the eyes face the direction").toBeGreaterThan(
        dx === 0 || dy === 0 ? 0.5 : 0.35,
      );
    },
  );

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
        [BAND, EYES, HEAD, ARROW].sort((a, b) => a - b).map(hex),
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
    "facing %s, is a 2 x 2 x 2 head standing on the floor",
    (_name, dx, dy) => {
      const box = boundsOf(partsOf(models.ghostModel(dx, dy)));
      expectBox(box, [0, 0, 0], [2, 2, 2], "ghost");
      expect(Math.abs(box.min.y), "stands on the floor").toBeLessThanOrEqual(
        CLOSE,
      );
    },
  );

  it.each(EIGHT)(
    "facing %s, is the Mazerat's head alone: head, band and eyes, no arrow",
    (_name, dx, dy) => {
      expect(coloursOf(partsOf(models.ghostModel(dx, dy))).map(hex)).toEqual(
        [BAND, EYES, HEAD].sort((a, b) => a - b).map(hex),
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

  it.each(STRAIGHT)(
    "facing %s, has its eyes on the side facing its direction",
    (_name, dx, dy) => {
      const eyes = coloured(partsOf(models.ghostModel(dx, dy)), EYES);
      expect(eyes.length, "has eyes").toBeGreaterThan(0);
      const c = centroid(eyes);
      const forward = (c.x - 1) * dx + (c.z - 1) * dy;
      expect(forward, "the eyes face the direction").toBeGreaterThan(0.5);
    },
  );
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

describe("3D-6 Figures: the Vermazer's shots", () => {
  it.each([1, 3, 5, 7, 99])(
    "its shot number %s is a flat #9fdcff star, 1 cell above the floor, within its 2 x 2 cells",
    (number) => {
      const parts = partsOf(models.vermazerShotModel(number));
      expect(coloursOf(parts).map(hex)).toEqual([hex(STAR)]);
      const box = boundsOf(parts);
      expectWithin(box, [0, 0, 0], [2, 2, 2], "star");
      const centre = box.getCenter(new THREE.Vector3());
      expect(
        Math.abs(centre.y - 1),
        "1 cell above the floor",
      ).toBeLessThanOrEqual(TOL);
      expect(
        Math.abs(centre.x - 1),
        "centred on its cells",
      ).toBeLessThanOrEqual(TOL);
      expect(
        Math.abs(centre.z - 1),
        "centred on its cells",
      ).toBeLessThanOrEqual(TOL);
      const size = box.getSize(new THREE.Vector3());
      const sides = [size.x, size.y, size.z].sort((a, b) => a - b);
      expect(sides[2], "has a size").toBeGreaterThan(0.5);
      expect(sides[0], "flat").toBeLessThanOrEqual(0.2 * sides[2]);
      expect(sides[1], "a star, not a stick").toBeGreaterThanOrEqual(
        0.8 * sides[2],
      );
    },
  );

  it.each([2, 4, 6, 8, 100])(
    "its shot number %s is a #ffd84a sphere, 1 cell above the floor, within its 2 x 2 cells",
    (number) => {
      const parts = partsOf(models.vermazerShotModel(number));
      expect(coloursOf(parts).map(hex)).toEqual([hex(SPHERE)]);
      const box = boundsOf(parts);
      expectWithin(box, [0, 0, 0], [2, 2, 2], "sphere");
      const centre = box.getCenter(new THREE.Vector3());
      expect(
        Math.abs(centre.x - 1),
        "centred on its cells",
      ).toBeLessThanOrEqual(TOL);
      expect(
        Math.abs(centre.y - 1),
        "1 cell above the floor",
      ).toBeLessThanOrEqual(TOL);
      expect(
        Math.abs(centre.z - 1),
        "centred on its cells",
      ).toBeLessThanOrEqual(TOL);
      const size = box.getSize(new THREE.Vector3());
      const sides = [size.x, size.y, size.z].sort((a, b) => a - b);
      expect(sides[0], "has a size").toBeGreaterThan(0.2);
      expect(sides[0], "round").toBeGreaterThanOrEqual(0.85 * sides[2]);
    },
  );

  it("alternates star and sphere from the first shot on", () => {
    const shapes = [1, 2, 3, 4, 5, 6].map((n) =>
      coloursOf(partsOf(models.vermazerShotModel(n))).map(hex),
    );
    expect(shapes).toEqual([
      [hex(STAR)],
      [hex(SPHERE)],
      [hex(STAR)],
      [hex(SPHERE)],
      [hex(STAR)],
      [hex(SPHERE)],
    ]);
  });
});

// Spec 3 (Shots): the Vermazer's 1st, 3rd, 5th ... shot fired in a game is the snowflake and its
// 2nd, 4th ... the circle (in 3D the star and the sphere); the count starts again with every new
// game, and a shot keeps its shape for its whole flight, bounces included. The game state numbers
// each shot (`shot.number`, view-only data, 3) and the model follows the number.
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

  function shapeOf(number: number | undefined): string[] {
    expect(number, "the shot has a number").toBeDefined();
    return coloursOf(partsOf(models.vermazerShotModel(number ?? 0))).map(hex);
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

  it("the shots of a game are star, sphere, star, sphere ..., and a new game starts again with a star", () => {
    const first = fireShots(field("A1"), 5);
    expect(first).toEqual([1, 2, 3, 4, 5]);
    expect(first.map(shapeOf)).toEqual([
      [hex(STAR)],
      [hex(SPHERE)],
      [hex(STAR)],
      [hex(SPHERE)],
      [hex(STAR)],
    ]);
    const again = fireShots(field("A1"), 2);
    expect(again.map(shapeOf)).toEqual([[hex(STAR)], [hex(SPHERE)]]);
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
        shapes.add(shapeOf(number).join());
        seen.set(number, shapes);
        bounced ||= shot.bounced === true;
      }
      state = step(state, NO_INPUT);
    }
    expect(bounced, "guard: a shot bounced").toBe(true);
    expect([...seen.keys()].sort()).toEqual([1, 2]);
    expect([...(seen.get(1) ?? [])]).toEqual([hex(STAR)]);
    expect([...(seen.get(2) ?? [])]).toEqual([hex(SPHERE)]);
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
