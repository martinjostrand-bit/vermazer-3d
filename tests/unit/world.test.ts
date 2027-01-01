import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
// Namespace import, so that a missing export fails these tests one by one.
import * as world from "../../src/render/world";

// Spec 3D-6 (World: Floor grid and Sky; Wrap-around), 3D-11 (Tests), 3D-12 (M3b, Unit: the floor
// grid and the stars), 3D-14 (Dec 23, 2026) and 3D-12.1 WP 15e: the floor grid and the star field
// come from functions in `src/render/world.ts`, which the renderer (scene.ts) draws. The drawing
// itself is checked in the play check (6.4), not here; so is the renderer putting the sky at the
// camera's place in every frame, and drawing the grid before the rings and other marks on the
// floor.
//
// As in the renderer and the models, map cells (x, y) are world (x, z), world y is up, the floor
// is at y = 0, and one unit is one cell. Colours are sRGB hex numbers, as the palette gives them
// (3, design principle 3).
//
// - `floorGrid(at)`: the floor grid drawn for a camera at `at`, a place on the map in cells (the
//   camera's place, which during the death and respawn view may lie a few cells outside the
//   maze), as a new Three.js `Object3D` in world coordinates. Its lines are the segments of its
//   visible `THREE.LineSegments`, each with one material, which gives the line's colour and
//   opacity. It holds a line along every cell edge within 60 cells of the camera on both axes
//   (3D-6, Wrap-around: so across the maze's edges too): the line x = c for every whole c with
//   |c − at.x| <= 60, reaching at least from at.y − 60 to at.y + 60, and the line y = r likewise.
//   Each is #3a5bd9 at opacity 0.2, or 0.35 where c or r is a multiple of 4, drawn once (no two
//   of its segments overlap), lifted 0.01 cells above the floor. Its materials are transparent,
//   depth-tested and fogged like the walls, and write no depth, so that the rings and other marks
//   on the floor drawn after it show over it whatever their height. It may hold more lines,
//   farther out, by the same rule.
// - `stars()`: the 400 stars of the sky, from a fixed seed, the same for every call: each
//   `{ heading, elevation, size, colour, opacity }`, its direction in the world as `heading`
//   degrees on the map, as the Vermazer's (3D-3: 0 east, 90 south, clockwise seen from above,
//   0 <= heading < 360), and `elevation` degrees above the horizon, from 3 to 90; its `size` in
//   pixels across, from 1 to 2; its colour #aebdcc or #e8eef5; its opacity from 0.3 to 1.
// - `skyModel()`: the star field's Three.js model, a new `Object3D` about its own origin, where the
//   renderer puts the camera, so that the stars turn with the view but do not move as the
//   Vermazer walks: one point for each star of `stars()`, the vertices of its visible
//   `THREE.Points`, all at the same distance from the origin, each in its star's direction in the
//   world, (cos e · cos h, sin e, cos e · sin h) for heading h and elevation e. None of its
//   materials is fogged.

const GRID_COLOUR = "#3a5bd9";
const FAINT = 0.2;
const STRONG = 0.35;
const LIFT = 0.01;
const REACH = 60;

const SHADE = "#aebdcc";
const LIGHT = "#e8eef5";

// Positions come from 32-bit float attributes, good to about 3e-5 at 300 cells.
const EPSILON = 1e-4;

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, "0")}`;
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

// Whether `object` and all its parents are visible.
function shown(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o !== null; o = o.parent) {
    if (!o.visible) return false;
  }
  return true;
}

interface Segment {
  readonly a: THREE.Vector3;
  readonly b: THREE.Vector3;
  readonly material: THREE.Material;
}

// The segments of the visible line segments of `model`, in world space.
function segmentsOf(model: THREE.Object3D): Segment[] {
  model.updateMatrixWorld(true);
  const segments: Segment[] = [];
  model.traverse((object) => {
    if (!(object instanceof THREE.LineSegments) || !shown(object)) return;
    const material = object.material as THREE.Material | THREE.Material[];
    if (Array.isArray(material)) {
      throw new Error("a grid line has more than one material");
    }
    const position = (object.geometry as THREE.BufferGeometry).getAttribute(
      "position",
    );
    const index = (object.geometry as THREE.BufferGeometry).getIndex();
    const count = index === null ? position.count : index.count;
    const vertex = (i: number): THREE.Vector3 => {
      const j = index === null ? i : index.getX(i);
      return new THREE.Vector3(
        position.getX(j),
        position.getY(j),
        position.getZ(j),
      ).applyMatrix4(object.matrixWorld);
    };
    for (let i = 0; i + 1 < count; i += 2) {
      segments.push({ a: vertex(i), b: vertex(i + 1), material });
    }
  });
  return segments;
}

// A grid line: x = c ("x", along the map's y, world z) or y = r ("y", along the map's x, world x).
interface Line {
  readonly axis: "x" | "y";
  readonly at: number;
  // The stretches it covers along its length, in map cells.
  readonly spans: [number, number][];
  readonly materials: THREE.Material[];
}

interface Grid {
  readonly segments: Segment[];
  readonly lines: Map<string, Line>;
  // Segments that are not along a cell edge, described.
  readonly stray: string[];
}

function key(axis: "x" | "y", at: number): string {
  return `${axis} ${at}`;
}

function gridOf(model: THREE.Object3D): Grid {
  const segments = segmentsOf(model);
  const lines = new Map<string, Line>();
  const stray: string[] = [];
  for (const { a, b, material } of segments) {
    const along = (axis: "x" | "y", at: number, from: number, to: number) => {
      const whole = Math.round(at);
      if (Math.abs(at - whole) > EPSILON) {
        stray.push(`a line at ${axis} = ${at}, not on a cell edge`);
        return;
      }
      const line = lines.get(key(axis, whole)) ?? {
        axis,
        at: whole,
        spans: [],
        materials: [],
      };
      lines.set(key(axis, whole), line);
      line.spans.push([Math.min(from, to), Math.max(from, to)]);
      line.materials.push(material);
    };
    const dx = Math.abs(a.x - b.x);
    const dz = Math.abs(a.z - b.z);
    if (dx < EPSILON && dz < EPSILON) continue;
    if (dx < EPSILON) along("x", (a.x + b.x) / 2, a.z, b.z);
    else if (dz < EPSILON) along("y", (a.z + b.z) / 2, a.x, b.x);
    else {
      stray.push(
        `a segment from (${a.x}, ${a.z}) to (${b.x}, ${b.z}), not along a cell edge`,
      );
    }
  }
  return { segments, lines, stray };
}

// The spans merged where they meet or overlap, in order.
function merged(spans: readonly [number, number][]): [number, number][] {
  const sorted = [...spans].sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [from, to] of sorted) {
    const last = out.at(-1);
    if (last !== undefined && from <= last[1] + EPSILON) {
      last[1] = Math.max(last[1], to);
    } else {
      out.push([from, to]);
    }
  }
  return out;
}

function covers(line: Line, from: number, to: number): boolean {
  return merged(line.spans).some(
    ([a, b]) => a <= from + EPSILON && b >= to - EPSILON,
  );
}

function opacityOf(material: THREE.Material): number {
  return material.opacity;
}

function colourOf(material: THREE.Material): string | undefined {
  const { color } = material as THREE.Material & { color?: THREE.Color };
  return color === undefined ? undefined : hex(color.getHex());
}

// The whole numbers within 60 of `v`.
function within(v: number): number[] {
  const out: number[] = [];
  for (let c = Math.ceil(v - REACH); c <= Math.floor(v + REACH); c++) {
    out.push(c);
  }
  return out;
}

// Camera places: inside the maze, at and near each of its edges and corners, and a few cells
// outside it, where the death and respawn view's camera can be, 6 cells behind the Vermazer's
// centre (3D-6).
const CAMERAS: readonly (readonly [number, number])[] = [
  [128, 120],
  [60.25, 180.75],
  [0.5, 0.5],
  [2, 2],
  [131.5, 3.3],
  [3.3, 117.5],
  [255.9, 239.9],
  [257.9, 241.9],
  [-4, -4],
  [263.9, 247.9],
  [250.5, 6.5],
];

// The maze is 256 x 240 cells (2.1).
const WIDTH = 256;
const HEIGHT = 240;

describe("3D-6 World: Floor grid, a line along every cell edge within 60 cells of the camera", () => {
  it.each(CAMERAS)(
    "for a camera at (%s, %s), every line x = c and y = r within 60 cells, each reaching 60 cells either side",
    (x, y) => {
      const { lines } = gridOf(world.floorGrid({ x, y }));
      const missing: string[] = [];
      for (const c of within(x)) {
        const line = lines.get(key("x", c));
        if (line === undefined || !covers(line, y - REACH, y + REACH)) {
          missing.push(`x = ${c}`);
        }
      }
      for (const r of within(y)) {
        const line = lines.get(key("y", r));
        if (line === undefined || !covers(line, x - REACH, x + REACH)) {
          missing.push(`y = ${r}`);
        }
      }
      expect(missing, "lines missing or too short").toEqual([]);
    },
  );

  it.each(CAMERAS)(
    "for a camera at (%s, %s), every segment lies along a cell edge",
    (x, y) => {
      const { segments, stray } = gridOf(world.floorGrid({ x, y }));
      expect(segments.length, "has lines").toBeGreaterThan(0);
      expect(stray).toEqual([]);
    },
  );

  it.each(CAMERAS)(
    "for a camera at (%s, %s), the lines are lifted 0.01 cells above the floor",
    (x, y) => {
      const { segments } = gridOf(world.floorGrid({ x, y }));
      expect(segments.length).toBeGreaterThan(0);
      const heights = new Set<number>();
      for (const { a, b } of segments) {
        for (const p of [a, b]) {
          if (Math.abs(p.y - LIFT) > 1e-6) heights.add(p.y);
        }
      }
      expect([...heights], "heights other than 0.01").toEqual([]);
    },
  );

  it.each(CAMERAS)(
    "for a camera at (%s, %s), each line is drawn once, with no two of its segments overlapping",
    (x, y) => {
      const { lines } = gridOf(world.floorGrid({ x, y }));
      const twice: string[] = [];
      for (const line of lines.values()) {
        const total = line.spans.reduce((sum, [a, b]) => sum + (b - a), 0);
        const union = merged(line.spans).reduce(
          (sum, [a, b]) => sum + (b - a),
          0,
        );
        if (total > union + 1e-3) twice.push(`${line.axis} = ${line.at}`);
      }
      expect(twice, "lines drawn over themselves").toEqual([]);
    },
  );
});

describe("3D-6 World: Floor grid, #3a5bd9 at opacity 0.2, and 0.35 on the lines at multiples of 4", () => {
  it.each(CAMERAS)(
    "for a camera at (%s, %s), every line is #3a5bd9",
    (x, y) => {
      const { segments } = gridOf(world.floorGrid({ x, y }));
      expect(segments.length).toBeGreaterThan(0);
      const colours = new Set(segments.map((s) => colourOf(s.material)));
      expect([...colours]).toEqual([GRID_COLOUR]);
    },
  );

  it.each(CAMERAS)(
    "for a camera at (%s, %s), x = c and y = r are at opacity 0.35 where c or r is a multiple of 4, else 0.2",
    (x, y) => {
      const { lines } = gridOf(world.floorGrid({ x, y }));
      const wrong: string[] = [];
      for (const line of lines.values()) {
        const want = mod(line.at, 4) === 0 ? STRONG : FAINT;
        for (const material of line.materials) {
          if (Math.abs(opacityOf(material) - want) > 1e-9) {
            wrong.push(
              `${line.axis} = ${line.at} at ${opacityOf(material)}, not ${want}`,
            );
          }
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it("has lines at both opacities on both axes, three faint between two strong", () => {
    const { lines } = gridOf(world.floorGrid({ x: 128, y: 120 }));
    const opacity = (axis: "x" | "y", at: number): number | undefined => {
      const line = lines.get(key(axis, at));
      return line === undefined ? undefined : opacityOf(line.materials[0]);
    };
    for (const axis of ["x", "y"] as const) {
      expect(opacity(axis, 120)).toBeCloseTo(STRONG, 9);
      expect(opacity(axis, 121)).toBeCloseTo(FAINT, 9);
      expect(opacity(axis, 122)).toBeCloseTo(FAINT, 9);
      expect(opacity(axis, 123)).toBeCloseTo(FAINT, 9);
      expect(opacity(axis, 124)).toBeCloseTo(STRONG, 9);
    }
  });

  it("is transparent, so its opacity shows", () => {
    const { segments } = gridOf(world.floorGrid({ x: 40, y: 200 }));
    expect(segments.length).toBeGreaterThan(0);
    for (const { material } of segments) {
      expect(material.transparent).toBe(true);
    }
  });
});

describe("3D-6 World: Floor grid, depth-tested and fogged like the walls, and under the marks on the floor", () => {
  it.each(CAMERAS)(
    "for a camera at (%s, %s), every line's material is depth-tested and fogged",
    (x, y) => {
      const { segments } = gridOf(world.floorGrid({ x, y }));
      expect(segments.length).toBeGreaterThan(0);
      for (const { material } of segments) {
        expect(material.depthTest, "depth-tested").toBe(true);
        expect(
          (material as THREE.Material & { fog?: boolean }).fog,
          "fogged",
        ).toBe(true);
      }
    },
  );

  it("writes no depth, so that the rings and marks on the floor show over it whatever their height", () => {
    const { segments } = gridOf(world.floorGrid({ x: 128, y: 120 }));
    expect(segments.length).toBeGreaterThan(0);
    for (const { material } of segments) {
      expect(material.depthWrite).toBe(false);
    }
  });
});

describe("3D-6 Wrap-around: the floor grid continues across the maze's edges", () => {
  // Spec 2.1: the maze wraps after 256 columns and 240 rows, so the line x = c across an edge is
  // the cell edge of column c mod 256, and y = r that of row r mod 240; both are multiples of 4,
  // so the strong lines keep their places across the edges.
  function opacityAt(
    camera: { x: number; y: number },
    axis: "x" | "y",
    at: number,
  ): number | undefined {
    const line = gridOf(world.floorGrid(camera)).lines.get(key(axis, at));
    return line === undefined ? undefined : opacityOf(line.materials[0]);
  }

  it("west of the maze's west edge, x = −4 is the strong line of column 252, and x = −1, −2 and −3 are faint", () => {
    const camera = { x: 1, y: 120 };
    expect(opacityAt(camera, "x", -4)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "x", -8)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "x", -1)).toBeCloseTo(FAINT, 9);
    expect(opacityAt(camera, "x", -2)).toBeCloseTo(FAINT, 9);
    expect(opacityAt(camera, "x", -3)).toBeCloseTo(FAINT, 9);
    expect(opacityAt(camera, "x", 0)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "x", -59)).toBeCloseTo(FAINT, 9);
  });

  it("east of the maze's east edge, x = 256 and 260 are strong, as columns 0 and 4, and x = 257 faint", () => {
    const camera = { x: 255, y: 120 };
    expect(opacityAt(camera, "x", 256)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "x", 260)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "x", 257)).toBeCloseTo(FAINT, 9);
    expect(opacityAt(camera, "x", 314)).toBeCloseTo(FAINT, 9);
  });

  it("north of the maze's north edge, y = −4 is the strong line of row 236, and y = −1 faint", () => {
    const camera = { x: 128, y: 0.5 };
    expect(opacityAt(camera, "y", -4)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "y", -1)).toBeCloseTo(FAINT, 9);
    expect(opacityAt(camera, "y", -59)).toBeCloseTo(FAINT, 9);
  });

  it("south of the maze's south edge, y = 240 and 244 are strong, as rows 0 and 4, and y = 241 faint", () => {
    const camera = { x: 128, y: 239.5 };
    expect(opacityAt(camera, "y", 240)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "y", 244)).toBeCloseTo(STRONG, 9);
    expect(opacityAt(camera, "y", 241)).toBeCloseTo(FAINT, 9);
  });

  it.each([
    [0.5, 0.5],
    [255.5, 0.5],
    [0.5, 239.5],
    [255.5, 239.5],
  ])(
    "at the corner (%s, %s), the lines across both edges are those of the cells they wrap onto",
    (x, y) => {
      const { lines } = gridOf(world.floorGrid({ x, y }));
      const wrong: string[] = [];
      for (const c of within(x)) {
        const line = lines.get(key("x", c));
        const want = mod(mod(c, WIDTH), 4) === 0 ? STRONG : FAINT;
        if (
          line === undefined ||
          Math.abs(opacityOf(line.materials[0]) - want) > 1e-9
        ) {
          wrong.push(`x = ${c} (column ${mod(c, WIDTH)})`);
        }
      }
      for (const r of within(y)) {
        const line = lines.get(key("y", r));
        const want = mod(mod(r, HEIGHT), 4) === 0 ? STRONG : FAINT;
        if (
          line === undefined ||
          Math.abs(opacityOf(line.materials[0]) - want) > 1e-9
        ) {
          wrong.push(`y = ${r} (row ${mod(r, HEIGHT)})`);
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it("a camera at a place and at the same place one maze width or height on sees the same grid around it", () => {
    const pairs: [{ x: number; y: number }, { x: number; y: number }][] = [
      [
        { x: 2.5, y: 100.25 },
        { x: 2.5 + WIDTH, y: 100.25 },
      ],
      [
        { x: 80.75, y: 1.5 },
        { x: 80.75, y: 1.5 + HEIGHT },
      ],
    ];
    for (const [here, there] of pairs) {
      const a = gridOf(world.floorGrid(here)).lines;
      const b = gridOf(world.floorGrid(there)).lines;
      const shift = { x: there.x - here.x, y: there.y - here.y };
      for (const c of within(here.x)) {
        const la = a.get(key("x", c));
        const lb = b.get(key("x", c + shift.x));
        expect(la, `x = ${c}`).toBeDefined();
        expect(lb, `x = ${c + shift.x}`).toBeDefined();
        if (la === undefined || lb === undefined) continue;
        expect(opacityOf(lb.materials[0])).toBeCloseTo(
          opacityOf(la.materials[0]),
          9,
        );
      }
      for (const r of within(here.y)) {
        const la = a.get(key("y", r));
        const lb = b.get(key("y", r + shift.y));
        expect(la, `y = ${r}`).toBeDefined();
        expect(lb, `y = ${r + shift.y}`).toBeDefined();
        if (la === undefined || lb === undefined) continue;
        expect(opacityOf(lb.materials[0])).toBeCloseTo(
          opacityOf(la.materials[0]),
          9,
        );
      }
    }
  });
});

// ---- Sky ----

const STAR_COUNT = 400;

// A star, as `stars()` gives it.
type Star = ReturnType<typeof world.stars>[number];

function directionOf(star: Star): THREE.Vector3 {
  const h = (star.heading * Math.PI) / 180;
  const e = (star.elevation * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(e) * Math.cos(h),
    Math.sin(e),
    Math.cos(e) * Math.sin(h),
  );
}

// The vertices of the visible points of `model`, in world space.
function pointsOf(model: THREE.Object3D): THREE.Vector3[] {
  model.updateMatrixWorld(true);
  const points: THREE.Vector3[] = [];
  model.traverse((object) => {
    if (!(object instanceof THREE.Points) || !shown(object)) return;
    const position = (object.geometry as THREE.BufferGeometry).getAttribute(
      "position",
    );
    for (let i = 0; i < position.count; i++) {
      points.push(
        new THREE.Vector3(
          position.getX(i),
          position.getY(i),
          position.getZ(i),
        ).applyMatrix4(object.matrixWorld),
      );
    }
  });
  return points;
}

function materialsOf(model: THREE.Object3D): THREE.Material[] {
  const materials: THREE.Material[] = [];
  model.traverse((object) => {
    const { material } = object as THREE.Object3D & {
      material?: THREE.Material | THREE.Material[];
    };
    if (material === undefined) return;
    materials.push(...(Array.isArray(material) ? material : [material]));
  });
  return materials;
}

describe("3D-6 World: Sky, 400 stars from a pure function of a fixed seed", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("has 400 stars", () => {
    expect(world.stars()).toHaveLength(STAR_COUNT);
  });

  it("gives the same stars for every call, so the sky is the same in every game and on the splash", () => {
    const first = world.stars();
    world.stars();
    expect(world.stars()).toEqual(first);
  });

  it("does not draw from Math.random or read the clock", () => {
    const first = world.stars();
    vi.spyOn(Math, "random").mockReturnValue(0.123);
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    vi.spyOn(performance, "now").mockReturnValue(5_000);
    const low = world.stars();
    vi.spyOn(Math, "random").mockReturnValue(0.987);
    vi.spyOn(Date, "now").mockReturnValue(9_999_999_999);
    vi.spyOn(performance, "now").mockReturnValue(77_777);
    const high = world.stars();
    expect(low).toEqual(first);
    expect(high).toEqual(first);
  });

  it("puts no two stars in the same direction", () => {
    const seen = new Set(
      world.stars().map((star) => {
        const d = directionOf(star);
        return `${d.x.toFixed(6)} ${d.y.toFixed(6)} ${d.z.toFixed(6)}`;
      }),
    );
    expect(seen.size).toBe(STAR_COUNT);
  });
});

describe("3D-6 World: Sky, each star's direction, size, colour and opacity", () => {
  const all = world.stars();

  it("gives every star finite numbers", () => {
    for (const star of all) {
      for (const value of [
        star.heading,
        star.elevation,
        star.size,
        star.colour,
        star.opacity,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it("puts every star from 3° to 90° above the horizon", () => {
    for (const star of all) {
      expect(star.elevation).toBeGreaterThanOrEqual(3);
      expect(star.elevation).toBeLessThanOrEqual(90);
    }
  });

  it("gives every star a heading on the map from 0 up to 360", () => {
    for (const star of all) {
      expect(star.heading).toBeGreaterThanOrEqual(0);
      expect(star.heading).toBeLessThan(360);
    }
  });

  it("spreads the stars all round the sky, some in every quarter of the headings", () => {
    for (let q = 0; q < 4; q++) {
      const inQuarter = all.filter(
        (s) => s.heading >= 90 * q && s.heading < 90 * (q + 1),
      );
      expect(
        inQuarter.length,
        `headings ${90 * q}–${90 * (q + 1)}`,
      ).toBeGreaterThan(0);
    }
  });

  it("makes every star a point 1 to 2 px across", () => {
    for (const star of all) {
      expect(star.size).toBeGreaterThanOrEqual(1);
      expect(star.size).toBeLessThanOrEqual(2);
    }
  });

  it("makes every star #aebdcc or #e8eef5, and uses both", () => {
    const colours = new Set(all.map((s) => hex(s.colour)));
    expect([...colours].sort()).toEqual([SHADE, LIGHT].sort());
  });

  it("gives every star an opacity from 0.3 to 1", () => {
    for (const star of all) {
      expect(star.opacity).toBeGreaterThanOrEqual(0.3);
      expect(star.opacity).toBeLessThanOrEqual(1);
    }
  });
});

describe("3D-6 World: Sky, the stars centred on the camera and not fogged", () => {
  it("has one point for each star", () => {
    expect(pointsOf(world.skyModel())).toHaveLength(STAR_COUNT);
  });

  it("puts every point at the same distance from its origin, where the camera is", () => {
    const points = pointsOf(world.skyModel());
    expect(points.length).toBeGreaterThan(0);
    const distance = points[0].length();
    expect(distance).toBeGreaterThan(0);
    for (const p of points) {
      expect(Math.abs(p.length() - distance) / distance).toBeLessThan(1e-4);
    }
  });

  it("puts each point in its star's direction in the world, (cos e · cos h, sin e, cos e · sin h)", () => {
    const points = pointsOf(world.skyModel()).map((p) => p.clone().normalize());
    const used = new Array<boolean>(points.length).fill(false);
    const unmatched: string[] = [];
    for (const star of world.stars()) {
      const want = directionOf(star);
      const i = points.findIndex(
        (p, j) => !used[j] && p.distanceTo(want) < EPSILON,
      );
      if (i < 0) {
        unmatched.push(`heading ${star.heading}, elevation ${star.elevation}`);
      } else {
        used[i] = true;
      }
    }
    expect(unmatched, "stars with no point in their direction").toEqual([]);
  });

  it("puts every point at least 3° above the horizon", () => {
    const points = pointsOf(world.skyModel());
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) {
      const elevation = (Math.asin(p.y / p.length()) * 180) / Math.PI;
      expect(elevation).toBeGreaterThanOrEqual(3 - 1e-3);
    }
  });

  it("gives the same points in every model, fixed in the world", () => {
    const a = pointsOf(world.skyModel());
    const b = pointsOf(world.skyModel());
    expect(b).toHaveLength(a.length);
    for (let i = 0; i < a.length; i++) {
      expect(b[i].distanceTo(a[i])).toBeLessThan(1e-9);
    }
  });

  it("is not fogged: none of its materials takes the fog", () => {
    const materials = materialsOf(world.skyModel());
    expect(materials.length).toBeGreaterThan(0);
    for (const material of materials) {
      expect((material as THREE.Material & { fog?: boolean }).fog).toBe(false);
    }
  });
});
