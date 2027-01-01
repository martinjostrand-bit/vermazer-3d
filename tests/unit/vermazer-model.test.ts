import * as THREE from "three";
import { describe, expect, it } from "vitest";
// Namespace import, so that a missing export fails these tests one by one.
import * as models from "../../src/render/models";

// Spec 3D-6 (Figures: Vermazer), 3 (Vermazer: the sprite, its shapes and drawing order) and
// 3D-12.1 WP 15d: the Vermazer's model, drawn only while the camera is out of first person (the
// death and respawn view, tested in tests/unit/death-view.test.ts), from
// `vermazerModel(heading)` in `src/render/models.ts`, a new Three.js `Object3D` for a Vermazer
// whose heading is `heading` degrees (3D-3: 0 east, 90 south, clockwise seen from above).
//
// Like the other models (tests/unit/models.test.ts), it is in its figure's own coordinates, with
// the top-left corner of its 4 x 4 footprint at the origin: map cells (x, y) are world (x, z),
// world y is up, the floor at y = 0, one unit one cell. Its centre is its footprint's centre,
// 1.5 cells above the floor, world (2, 1.5, 2), and it turns about that centre with the heading.
//
// The tests read it in its own frame, from its visible meshes' vertices in world space:
// - `along`, from its centre along its heading, (cos θ, sin θ) on the map;
// - `across`, from its centre across its heading, (cos(θ + 90°), sin(θ + 90°)) on the map, the
//   direction of its right (3D-3, strafe 1);
// - `height` above the floor.
//
// It is the sprite of 3 (Vermazer) without eyebrows, eyes open, pupils and glints as before the
// first shot, standing upright in the plane across its heading: the sprite's x 0-132 spans the
// 4 cells across, so 4/132 cells per unit, and its y 0-134 spans from 3 cells above the floor
// down to the floor, so a sprite point (x, y) is at height 3 − 3y/134. Which of its sides sprite
// x = 0 is on is left open here: the sprite is symmetric but for its glints, and the tests check
// the glints only for being on the same side in both eyes. Each shape, in its colour, is extruded
// along the heading, centred on the centre: the shapes under nothing 1 cell, and a shape later in
// the drawing order of 3 that lies on one before it 0.02 cells deeper on each side than the one
// under it. In the sprite, the eyes' shade strips lie on the eyes, the pupils' slits on the eyes
// and their strips, the glints on the slits, and the body's shade facets on its triangles; the
// core lies between the triangles, on nothing. So the depths along the heading are:
// - eyes and body triangles #e8eef5: 1 (from −0.5 to 0.5);
// - eye shade strips and body shade facets #aebdcc: 1.04;
// - pupil slits #05070d: 1.08;
// - glints #35e0ff: 1.12, the deepest, so the model is 1.12 cells deep;
// - the core #35e0ff: at least 1, centred.
//
// The shapes are told apart by colour and place: the eyes (with their strips, slits and glints)
// are above 1.75 cells, the body (triangles, facets and core) below it, and each eye or half of
// the body on its own side of the centre. Sizes are checked to EXACT, a thousandth of a cell.

const EXACT = 1e-3;

const WHITE = 0xe8eef5;
const SHADE = 0xaebdcc;
const DARK = 0x05070d;
const ACCENT = 0x35e0ff;

// Sprite units to cells: across (x) and up (y, downward from 3 cells above the floor).
const UNIT_ACROSS = 4 / 132;
const UNIT_UP = 3 / 134;

// The across range of a sprite x range, from the side x = 0 is on; the tests compare the ranges
// of both eyes or both halves as a pair, which is the same from either side.
function across(x0: number, x1: number): [number, number] {
  return [-2 + x0 * UNIT_ACROSS, -2 + x1 * UNIT_ACROSS];
}

// The height range of a sprite y range.
function heights(y0: number, y1: number): [number, number] {
  return [3 - y1 * UNIT_UP, 3 - y0 * UNIT_UP];
}

// The line between the eyes and the body: the eyes reach down to y 50, the body up to y 62.
const EYE_LINE = 1.75;

const HEADINGS = [0, 30, 45, 90, 135, 180, 200, 270, 315, 359.5];

interface Part {
  readonly colour: number | undefined;
  /** Its vertices in world space. */
  readonly points: readonly THREE.Vector3[];
  /** Its triangles in world space, for sampling its surface. */
  readonly triangles: readonly (readonly [
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
  ])[];
}

interface Drawn {
  readonly geometry?: THREE.BufferGeometry;
  readonly material?: THREE.Material | THREE.Material[];
}

// The visible meshes of `model`, split by material, with their vertices and triangles in world
// space and their materials' sRGB colours.
function partsOf(model: THREE.Object3D): Part[] {
  model.updateMatrixWorld(true);
  const parts: Part[] = [];
  model.traverseVisible((object) => {
    const { geometry, material } = object as THREE.Object3D & Drawn;
    if (geometry?.isBufferGeometry !== true || material === undefined) return;
    const position = geometry.getAttribute("position") as
      THREE.BufferAttribute | undefined;
    if (position === undefined) return;
    const materials = Array.isArray(material) ? material : [material];
    const index = geometry.getIndex();
    const total = index ? index.count : position.count;
    const groups =
      Array.isArray(material) && geometry.groups.length > 0
        ? geometry.groups
        : [{ start: 0, count: total, materialIndex: 0 }];
    const world = (i: number): THREE.Vector3 =>
      new THREE.Vector3()
        .fromBufferAttribute(position, index ? index.getX(i) : i)
        .applyMatrix4(object.matrixWorld);
    for (const group of groups) {
      const used = materials[group.materialIndex ?? 0];
      if (used === undefined || !used.visible) continue;
      const own = (used as THREE.Material & { color?: THREE.Color }).color;
      const end = Math.min(total, group.start + group.count);
      const points: THREE.Vector3[] = [];
      const triangles: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];
      for (let i = group.start; i < end; i++) points.push(world(i));
      if (object instanceof THREE.Mesh) {
        for (let i = group.start; i + 2 < end; i += 3) {
          triangles.push([world(i), world(i + 1), world(i + 2)]);
        }
      }
      if (points.length > 0) {
        parts.push({ colour: own?.getHex(), points, triangles });
      }
    }
  });
  return parts;
}

interface Local {
  readonly across: number;
  readonly along: number;
  readonly height: number;
}

// A world point in the frame of a Vermazer model at `heading`, from its centre (2, 1.5, 2).
function local(p: THREE.Vector3, heading: number): Local {
  const r = (heading * Math.PI) / 180;
  const [dx, dz] = [p.x - 2, p.z - 2];
  return {
    along: dx * Math.cos(r) + dz * Math.sin(r),
    across: -dx * Math.sin(r) + dz * Math.cos(r),
    height: p.y,
  };
}

interface Extent {
  readonly across: [number, number];
  readonly along: [number, number];
  readonly height: [number, number];
}

function extentOf(points: readonly Local[]): Extent {
  const range = (values: number[]): [number, number] => [
    Math.min(...values),
    Math.max(...values),
  ];
  return {
    across: range(points.map((p) => p.across)),
    along: range(points.map((p) => p.along)),
    height: range(points.map((p) => p.height)),
  };
}

// The points of `colour` in the model at `heading`, in its frame.
function pointsOf(heading: number, colour: number): Local[] {
  return partsOf(models.vermazerModel(heading))
    .filter((p) => p.colour === colour)
    .flatMap((p) => p.points.map((q) => local(q, heading)));
}

// The shapes of `colour` above (eyes) or below (body) the eye line, split into the one on the
// negative side of the centre and the one on the positive side, by their points' mean.
function pairOf(
  heading: number,
  colour: number,
  where: "eyes" | "body",
): [Extent, Extent] {
  const points = pointsOf(heading, colour).filter((p) =>
    where === "eyes" ? p.height > EYE_LINE : p.height < EYE_LINE,
  );
  const negative = points.filter((p) => p.across < 0);
  const positive = points.filter((p) => p.across > 0);
  expect(negative.length, `a ${where} shape on each side`).toBeGreaterThan(0);
  expect(positive.length, `a ${where} shape on each side`).toBeGreaterThan(0);
  return [extentOf(negative), extentOf(positive)];
}

function expectRange(
  got: readonly [number, number],
  want: readonly [number, number],
  label: string,
): void {
  expect(
    Math.abs(got[0] - want[0]),
    `${label}: from ${got[0]}, expected ${want[0]}`,
  ).toBeLessThan(EXACT);
  expect(
    Math.abs(got[1] - want[1]),
    `${label}: to ${got[1]}, expected ${want[1]}`,
  ).toBeLessThan(EXACT);
}

// The across ranges of a pair, as [negative side, positive side], for sprite x ranges a and b,
// one each side of the middle (66).
function expectPairAcross(
  pair: readonly [Extent, Extent],
  a: readonly [number, number],
  b: readonly [number, number],
  label: string,
): void {
  expectRange(pair[0].across, across(a[0], a[1]), `${label}, one side`);
  expectRange(pair[1].across, across(b[0], b[1]), `${label}, other side`);
}

describe("3D-6 Figures: the Vermazer model, its size and heading", () => {
  it.each(HEADINGS)(
    "at heading %s spans 4 cells across its heading and 3 cells up from the floor, 1.12 cells deep, centred on its centre",
    (heading) => {
      const parts = partsOf(models.vermazerModel(heading));
      expect(parts.length, "has something drawn").toBeGreaterThan(0);
      const extent = extentOf(
        parts.flatMap((p) => p.points.map((q) => local(q, heading))),
      );
      expectRange(extent.across, [-2, 2], "across");
      expectRange(extent.height, [0, 3], "height");
      expectRange(extent.along, [-0.56, 0.56], "along");
    },
  );

  it.each([0, 90, 180, 270])(
    "at heading %s fits its 4 x 4 cells, centred on them, standing on the floor",
    (heading) => {
      const box = new THREE.Box3().setFromPoints(
        partsOf(models.vermazerModel(heading)).flatMap((p) => [...p.points]),
      );
      const across = heading % 180 === 0 ? "z" : "x";
      const along = heading % 180 === 0 ? "x" : "z";
      expectRange([box.min[across], box.max[across]], [0, 4], "across");
      expectRange([box.min[along], box.max[along]], [1.44, 2.56], "along");
      expectRange([box.min.y, box.max.y], [0, 3], "height");
    },
  );

  it("turns about its centre: at every heading its centre is world (2, 1.5, 2)", () => {
    for (const heading of HEADINGS) {
      // The model is symmetric across its heading but for its glints, which lie inside the
      // eyes, and along it, so its box in its own frame is centred on its centre.
      const extent = extentOf(
        partsOf(models.vermazerModel(heading)).flatMap((p) =>
          p.points.map((q) => local(q, heading)),
        ),
      );
      expect(
        Math.abs(extent.across[0] + extent.across[1]),
        `at ${heading}`,
      ).toBeLessThan(EXACT);
      expect(
        Math.abs(extent.along[0] + extent.along[1]),
        `at ${heading}`,
      ).toBeLessThan(EXACT);
      expect(
        Math.abs(extent.height[0] + extent.height[1] - 3),
        `at ${heading}`,
      ).toBeLessThan(EXACT);
    }
  });

  it("each call makes a model of its own", () => {
    expect(models.vermazerModel(0)).not.toBe(models.vermazerModel(0));
  });
});

describe("3D-6 Figures: the Vermazer model is the sprite of 3, without eyebrows", () => {
  it("uses the Vermazer's colours only, #e8eef5, #aebdcc, #05070d and #35e0ff, each of them", () => {
    const colours = new Set(
      partsOf(models.vermazerModel(30)).map((p) => p.colour),
    );
    expect([...colours].sort()).toEqual([WHITE, SHADE, DARK, ACCENT].sort());
  });

  it("has no eyebrows: nothing above 3 cells over the floor (the sprite's y 0)", () => {
    for (const heading of [0, 30, 225]) {
      for (const part of partsOf(models.vermazerModel(heading))) {
        for (const p of part.points) {
          expect(p.y).toBeLessThanOrEqual(3 + EXACT);
        }
      }
    }
  });

  it("its eyes are open and do not blink: two whites, 60 x 50 at (0, 0) and (72, 0)", () => {
    for (const heading of [0, 30, 225]) {
      const eyes = pairOf(heading, WHITE, "eyes");
      expectPairAcross(eyes, [0, 60], [72, 132], `eyes at ${heading}`);
      for (const eye of eyes) {
        expectRange(eye.height, heights(0, 50), `eye height at ${heading}`);
      }
    }
  });

  it("each eye has its lower shade strip #aebdcc, y 36 and 14 tall", () => {
    for (const heading of [0, 30, 225]) {
      const strips = pairOf(heading, SHADE, "eyes");
      expectPairAcross(strips, [0, 60], [72, 132], `strips at ${heading}`);
      for (const strip of strips) {
        expectRange(strip.height, heights(36, 50), `strip at ${heading}`);
      }
    }
  });

  it("its pupils look straight ahead, as before the first shot: slits #05070d, x 24 and 96, y 8, 12 x 34", () => {
    for (const heading of [0, 30, 225]) {
      const slits = pairOf(heading, DARK, "eyes");
      expectPairAcross(slits, [24, 36], [96, 108], `slits at ${heading}`);
      for (const slit of slits) {
        expectRange(slit.height, heights(8, 42), `slit at ${heading}`);
      }
      // Nothing dark in the body.
      expect(
        pointsOf(heading, DARK).filter((p) => p.height < EYE_LINE),
      ).toEqual([]);
    }
  });

  it("each slit has its glint #35e0ff, 4 x 8, 3 down from the slit's top and 2 in from the same side in both eyes", () => {
    for (const heading of [0, 30, 225]) {
      const slits = pairOf(heading, DARK, "eyes");
      const glints = pairOf(heading, ACCENT, "eyes");
      const offsets = [0, 1].map((side) => {
        const [slit, glint] = [slits[side], glints[side]];
        expect(
          glint.across[1] - glint.across[0],
          `glint width at ${heading}`,
        ).toBeCloseTo(4 * UNIT_ACROSS, 3);
        expectRange(
          glint.height,
          [slit.height[1] - 11 * UNIT_UP, slit.height[1] - 3 * UNIT_UP],
          `glint height at ${heading}`,
        );
        expect(glint.across[0]).toBeGreaterThan(slit.across[0] - EXACT);
        expect(glint.across[1]).toBeLessThan(slit.across[1] + EXACT);
        return glint.across[0] - slit.across[0];
      });
      // 2 in from the slit's left edge in the sprite: 2 units from one edge and 6 from the other,
      // the same way round in both eyes.
      expect(Math.abs(offsets[0] - offsets[1]), `at ${heading}`).toBeLessThan(
        EXACT,
      );
      expect(
        Math.min(
          Math.abs(offsets[0] - 2 * UNIT_ACROSS),
          Math.abs(offsets[0] - 6 * UNIT_ACROSS),
        ),
        `glint offset ${offsets[0]} at ${heading}`,
      ).toBeLessThan(EXACT);
    }
  });

  it("its body is two triangles #e8eef5 pointing outward, (0, 98) (62, 62) (62, 134) and (132, 98) (70, 62) (70, 134)", () => {
    for (const heading of [0, 30, 225]) {
      const halves = pairOf(heading, WHITE, "body");
      expectPairAcross(halves, [0, 62], [70, 132], `triangles at ${heading}`);
      for (const half of halves) {
        expectRange(half.height, heights(62, 134), `triangle at ${heading}`);
      }
      // Each points outward: its outermost points are its tip, at the sprite's y 98.
      const body = pointsOf(heading, WHITE).filter((p) => p.height < EYE_LINE);
      const tips = body.filter((p) => Math.abs(p.across) > 2 - EXACT);
      expect(tips.length, `tips at ${heading}`).toBeGreaterThan(0);
      for (const tip of tips) {
        expect(tip.height, `a tip at ${heading}`).toBeCloseTo(
          heights(98, 98)[0],
          3,
        );
      }
    }
  });

  it("each triangle's lower half is a shade facet #aebdcc, from the sprite's y 98 down", () => {
    for (const heading of [0, 30, 225]) {
      const facets = pairOf(heading, SHADE, "body");
      expectPairAcross(facets, [0, 62], [70, 132], `facets at ${heading}`);
      for (const facet of facets) {
        expectRange(facet.height, heights(98, 134), `facet at ${heading}`);
      }
    }
  });

  it("its core #35e0ff lies between the triangles, 6 x 48 at (63, 74)", () => {
    for (const heading of [0, 30, 225]) {
      const core = extentOf(
        pointsOf(heading, ACCENT).filter((p) => p.height < EYE_LINE),
      );
      expectRange(core.across, across(63, 69), `core at ${heading}`);
      expectRange(core.height, heights(74, 122), `core at ${heading}`);
    }
  });
});

describe("3D-6 Figures: the Vermazer model, each shape extruded along its heading, the layers 0.02 cells deeper", () => {
  const LAYERS: readonly [
    name: string,
    colour: number,
    where: "eyes" | "body",
    depth: number,
  ][] = [
    ["eyes", WHITE, "eyes", 1],
    ["body triangles", WHITE, "body", 1],
    ["eye shade strips, on the eyes", SHADE, "eyes", 1.04],
    ["body shade facets, on the triangles", SHADE, "body", 1.04],
    ["pupil slits, on the strips", DARK, "eyes", 1.08],
    ["glints, on the slits", ACCENT, "eyes", 1.12],
  ];

  it.each(LAYERS)(
    "the %s are %s deep, centred on its centre",
    (name, colour, where, depth) => {
      for (const heading of [0, 30, 225]) {
        for (const shape of pairOf(heading, colour, where)) {
          expectRange(
            shape.along,
            [-depth / 2, depth / 2],
            `${name} at ${heading}`,
          );
        }
      }
    },
  );

  it("the core, under nothing and on nothing, is extruded at least 1 cell, centred on its centre", () => {
    for (const heading of [0, 30, 225]) {
      const core = extentOf(
        pointsOf(heading, ACCENT).filter((p) => p.height < EYE_LINE),
      );
      expect(core.along[0]).toBeLessThan(-0.5 + EXACT);
      expect(core.along[1]).toBeGreaterThan(0.5 - EXACT);
      expect(Math.abs(core.along[0] + core.along[1])).toBeLessThan(EXACT);
    }
  });
});

// Points on the surface of every triangle of the model at `heading`, in its frame: the corners,
// and points spread over each face.
function surfaceOf(heading: number): Local[] {
  const points: Local[] = [];
  const steps = 8;
  for (const part of partsOf(models.vermazerModel(heading))) {
    for (const [a, b, c] of part.triangles) {
      for (let i = 0; i <= steps; i++) {
        for (let j = 0; i + j <= steps; j++) {
          const p = new THREE.Vector3()
            .addScaledVector(a, (steps - i - j) / steps)
            .addScaledVector(b, i / steps)
            .addScaledVector(c, j / steps);
          points.push(local(p, heading));
        }
      }
    }
  }
  return points;
}

describe("3D-6 Effects: Death and respawn view, the model is empty in the cubes its dissolve leaves out", () => {
  // The dissolve and build-up split the model's box, 4 across, 1 deep along its heading and 3
  // tall, into 8 x 2 x 6 cubes of 0.5 cells, and draw no cube that holds no part of the model
  // (tests/unit/death-view.test.ts). The sprite's triangles leave its bottom corners empty: below
  // 0.5 cells over the floor, nothing is farther than 1.5 cells across from its centre.
  it.each([0, 30, 90, 225])(
    "at heading %s no part of the model inside its box is in a bottom outer cube",
    (heading) => {
      const inside = surfaceOf(heading).filter(
        (p) =>
          Math.abs(p.across) < 2 &&
          Math.abs(p.along) <= 0.5 + 1e-9 &&
          p.height >= 0 &&
          p.height < 3,
      );
      expect(inside.length).toBeGreaterThan(0);
      const cornered = inside.filter(
        (p) => p.height < 0.5 - 1e-6 && Math.abs(p.across) > 1.5 + 1e-6,
      );
      expect(cornered).toEqual([]);
      // The bottom row next to them holds part of the triangles.
      expect(
        inside.some(
          (p) =>
            p.height < 0.5 - 1e-6 &&
            Math.abs(p.across) > 1 &&
            Math.abs(p.across) < 1.5,
        ),
      ).toBe(true);
    },
  );
});
