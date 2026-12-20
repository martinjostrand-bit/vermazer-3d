import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGame, type GameState } from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as effects from "../../src/render/effects";
import { ghostModel } from "../../src/render/models";

// Spec 3D-6 (Effects: Nest explosion, Ghost burst, Death and respawn, Deadly walls), 3 (design
// principles 5 and 6, Nest explosion, A ghost's burst), 3D-11 (Tests), 3D-14 (Dec 20, 2026) and
// 3D-12.1 WP 13: how the effects look at a given time comes from pure functions in
// `src/render/effects.ts`, which the page calls with each effect's time in milliseconds since it
// began (time 0 is the frame time of the first frame drawn after the tick it began on, 3), so
// that pausing makes no difference to them. The drawing itself is checked in the play check
// (6.4), not here.
//
// Places are offsets in cells from the effect's centre on the floor plane, in the core's axes
// (3D-3): x toward increasing columns (east), y toward increasing rows (south), so that angles
// increase clockwise when the map is seen from above (3D-6: directions in 3 are on the map, right
// is east, clockwise as seen from above). Heights are in cells above the floor, of a part's
// centre. Colours are sRGB hex numbers, as the palette gives them (3, design principle 3).
//
// - `explosionParts(ms)`: a destroyed nest's explosion `ms` after it began, centred on the centre
//   of the nest's 4 x 4 cells (3, Nest explosion), or undefined from 600 ms on, when it has ended.
//   It returns `{ ring, cubes, flash }`, with u = ms / 600:
//   - `ring`, the flat ring on the floor: `{ radius, width, height, colour, opacity }`, its radius
//     that of the middle of its stroke: radius 1 + 3·(1 − (1 − u)²), width 0.25, height 0 (on the
//     floor), #f03c3c, opacity 1 − u.
//   - `cubes`, the 8 shards as cubes: each `{ x, y, height, size, angle, colour, opacity }`, one
//     heading out in each of the 8 directions (2.4), its centre 1 + 3.5·(1 − (1 − u)²) cells from
//     the explosion's centre and 1 cell above the floor, 0.5 cells on a side, turned about its
//     own vertical axis by `angle` degrees, clockwise seen from above as the heading of 3D-3:
//     360°·u clockwise for the straight directions and anticlockwise for the diagonals. All 8
//     take the nest colour stages backwards, changing every 100 ms (#f03c3c from 0 ms, #f08c20
//     from 100, #40c040 from 200, #30d0d0 from 300, #f03c3c from 400, #f08c20 from 500), with
//     opacity 1 until 400 ms, then falling linearly to 0 at 600 ms. Angles are compared modulo
//     360.
//   - `flash`, the sphere #e8eef5 at the nest's centre for the first 150 ms only:
//     `{ radius, height, colour }`, radius 1.5·(1 − ms / 150), its centre 2 cells above the
//     floor; undefined from 150 ms on.
// - `flashModel(radius)`: the flash's Three.js model, a sphere #e8eef5 of that radius centred on
//   its own origin, drawn from both sides (every material's `side` is `THREE.DoubleSide`), so that
//   standing inside it turns the view #e8eef5, and depth-tested as figures are.
// - `burstParts(ms)`: a ghost's burst `ms` after it began, centred on the centre of the ghost's
//   2 x 2 cells (3, A ghost's burst), or undefined from 450 ms on. It returns
//   `{ swell, ring, drops }`, with v = (ms − 120) / 330:
//   - `swell`, for 0 <= ms < 120: `{ scale }`, scale 1 + 0.4·(ms / 120); undefined from 120 ms on.
//   - `ring`, for 120 <= ms < 450, the ring on the floor: `{ radius, width, height, colour,
//     opacity }`, radius 0.6 + 1.6·(1 − (1 − v)²), width 0.15, height 0, #b8ffc8, opacity 1 − v;
//     undefined before.
//   - `drops`, for 120 <= ms < 450, the 10 spheres: each `{ x, y, height, radius, colour,
//     opacity }`, radius 0.18, centre 1 cell above the floor, #3ddc5a, opacity 1 − v, one at each
//     angle 36°·k, k = 0 to 9, clockwise from the right (east), at 0.6 + 1.8·(1 − (1 − v)²) from
//     the centre; none before 120 ms.
// - `burstSwellModel(dx, dy, scale)`: the swell, the ghost's model of 3D-6 (`ghostModel(dx, dy)`
//   in `src/render/models.ts`) scaled by `scale` about the centre of its base, so that it stays on
//   the floor and centred on its 2 x 2 cells. Like the models, it is in the ghost's own
//   coordinates, the top-left corner of its footprint at the origin, map cells (x, y) as world
//   (x, z), world y up, the floor at y = 0.
// - The death and respawn cover (3D-6, Death and respawn), a #05070d cover over the 3D scene:
//   - `nextCover(cover, before, after, time)` is the cover after a frame drawn at frame time
//     `time`, given the cover before it (`undefined` for none) and the game state before and after
//     the ticks run for that frame (the same state when no tick ran, as while paused), or
//     `undefined` for both while no game is shown (the splash). A death is a frame on which the
//     Vermazer goes out of play (`respawn` from 0 to above 0), a respawn one on which it comes
//     back (`respawn` from above 0 to 0). The cover rises linearly at 1 per 600 ms from a death,
//     and falls linearly at 1 per 400 ms from a respawn, both timed from that frame's time, and
//     always within 0 to 1; a death while it falls, or a respawn while it rises, turns it around
//     from its opacity at that moment, with no jump. A frame whose `before` is a new game's or
//     campaign level's state before its first tick (`ticks` 0, from `createGame`) drops any
//     cover the page had, and with no game there is no cover.
//   - `coverOpacity(cover, time)` is the cover's opacity at frame time `time`, 0 for `undefined`.
//   The tests only read covers through `coverOpacity`, so a cover may be any value.
// - `wallEdgeColour(skill?)`: the colour wall edges are drawn in for a game at `skill`, such as
//   "M5", or with no game (`undefined`, the splash's drift): #9fdcff while deadly walls are on
//   (2.6: letters M to Z), else #3a5bd9 (3D-6, World and Deadly walls).

const CLOSE = 9; // digits for toBeCloseTo

const NEST_STAGES_BACKWARDS = [
  0xf03c3c, 0xf08c20, 0x40c040, 0x30d0d0, 0xf03c3c, 0xf08c20,
] as const;

// Spec 2.4: the 8 directions, x toward increasing columns, y toward increasing rows.
const STRAIGHT: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const DIAGONAL: readonly (readonly [number, number])[] = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];

function mod360(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

// The difference between two angles in degrees, the short way round, from 0 to 180.
function angleApart(a: number, b: number): number {
  const d = mod360(a - b);
  return Math.min(d, 360 - d);
}

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, "0")}`;
}

// 1 − (1 − f)², the easing of the explosion's and the burst's distances (3).
function ease(f: number): number {
  return 1 - (1 - f) ** 2;
}

function explosion(ms: number) {
  const parts = effects.explosionParts(ms);
  if (parts === undefined) throw new Error(`no explosion at ${ms} ms`);
  return parts;
}

function burst(ms: number) {
  const parts = effects.burstParts(ms);
  if (parts === undefined) throw new Error(`no burst at ${ms} ms`);
  return parts;
}

// The direction of an offset, as one of the 8 directions (each of dx and dy -1, 0 or 1), or
// undefined when it is not along one of them.
function directionOf(x: number, y: number): [number, number] | undefined {
  const length = Math.hypot(x, y);
  if (length < 1e-9) return undefined;
  for (const [dx, dy] of [...STRAIGHT, ...DIAGONAL]) {
    const l = Math.hypot(dx, dy);
    if (
      Math.abs(x / length - dx / l) < 1e-9 &&
      Math.abs(y / length - dy / l) < 1e-9
    ) {
      return [dx, dy];
    }
  }
  return undefined;
}

describe("3D-6 Effects: the nest explosion lasts 600 ms (3, Nest explosion)", () => {
  it.each([0, 1, 150, 300, 450, 599, 599.9])("is drawn at %s ms", (ms) => {
    expect(effects.explosionParts(ms)).toBeDefined();
  });

  it.each([600, 600.1, 750, 1000, 60_000])(
    "has ended at %s ms, with nothing drawn",
    (ms) => {
      expect(effects.explosionParts(ms)).toBeUndefined();
    },
  );
});

describe("3D-6 Effects: the nest explosion's ring on the floor (3, Nest explosion)", () => {
  it.each([0, 60, 150, 300, 450, 540, 599])(
    "at %s ms has radius 1 + 3·(1 − (1 − u)²), width 0.25, #f03c3c and opacity 1 − u",
    (ms) => {
      const u = ms / 600;
      const { ring } = explosion(ms);
      expect(ring.radius).toBeCloseTo(1 + 3 * ease(u), CLOSE);
      expect(ring.width).toBeCloseTo(0.25, CLOSE);
      expect(ring.height).toBeCloseTo(0, CLOSE);
      expect(hex(ring.colour)).toBe("#f03c3c");
      expect(ring.opacity).toBeCloseTo(1 - u, CLOSE);
    },
  );

  it("starts at radius 1, fully opaque, and grows to nearly 4 as it fades out", () => {
    expect(explosion(0).ring.radius).toBeCloseTo(1, CLOSE);
    expect(explosion(0).ring.opacity).toBeCloseTo(1, CLOSE);
    expect(explosion(599.9).ring.radius).toBeGreaterThan(3.99);
    expect(explosion(599.9).ring.opacity).toBeLessThan(0.001);
  });
});

describe("3D-6 Effects: the nest explosion's 8 cubes (3, Nest explosion: the shards)", () => {
  it.each([0, 50, 100, 250, 300, 420, 599])(
    "at %s ms are 8 cubes 0.5 cells on a side, their centres 1 cell above the floor",
    (ms) => {
      const { cubes } = explosion(ms);
      expect(cubes).toHaveLength(8);
      for (const cube of cubes) {
        expect(cube.size).toBeCloseTo(0.5, CLOSE);
        expect(cube.height).toBeCloseTo(1, CLOSE);
      }
    },
  );

  it.each([0, 50, 150, 300, 450, 599])(
    "at %s ms head out one in each of the 8 directions, 1 + 3.5·(1 − (1 − u)²) cells from the centre",
    (ms) => {
      const distance = 1 + 3.5 * ease(ms / 600);
      const { cubes } = explosion(ms);
      const directions = cubes.map((c) => {
        expect(Math.hypot(c.x, c.y)).toBeCloseTo(distance, CLOSE);
        const direction = directionOf(c.x, c.y);
        expect(
          direction,
          `cube at (${c.x}, ${c.y}) is along one of the 8 directions`,
        ).toBeDefined();
        return String(direction);
      });
      expect(new Set(directions)).toEqual(
        new Set([...STRAIGHT, ...DIAGONAL].map(String)),
      );
    },
  );

  it("start 1 cell out and end 4.5 cells out", () => {
    for (const cube of explosion(0).cubes) {
      expect(Math.hypot(cube.x, cube.y)).toBeCloseTo(1, CLOSE);
    }
    for (const cube of explosion(599.999).cubes) {
      expect(Math.hypot(cube.x, cube.y)).toBeCloseTo(4.5, 4);
    }
  });

  it.each([0, 30, 100, 150, 200, 300, 450, 599])(
    "at %s ms are turned by 360°·u, clockwise for the straight directions, anticlockwise for the diagonals",
    (ms) => {
      const turn = (360 * ms) / 600;
      for (const cube of explosion(ms).cubes) {
        const [dx, dy] = directionOf(cube.x, cube.y) ?? [0, 0];
        const straight = dx === 0 || dy === 0;
        const want = straight ? turn : -turn;
        expect(
          angleApart(cube.angle, want),
          `cube heading (${dx}, ${dy}) is turned ${cube.angle}, expected ${mod360(want)}`,
        ).toBeLessThan(1e-6);
      }
    },
  );

  it("are turned the two ways: a quarter of the way through, straight ones by 90° and diagonal ones by 270° clockwise", () => {
    for (const cube of explosion(150).cubes) {
      const [dx, dy] = directionOf(cube.x, cube.y) ?? [0, 0];
      const straight = dx === 0 || dy === 0;
      expect(angleApart(cube.angle, straight ? 90 : 270)).toBeLessThan(1e-6);
    }
  });

  it.each([
    [0, 1],
    [50, 1],
    [99.9, 1],
    [100, 2],
    [199, 2],
    [200, 3],
    [250, 3],
    [300, 4],
    [399.9, 4],
    [400, 5],
    [499, 5],
    [500, 6],
    [599.9, 6],
  ])(
    "at %s ms all take the nest colour stages backwards, changing every 100 ms (colour %s of 6)",
    (ms, stage) => {
      const want = hex(NEST_STAGES_BACKWARDS[stage - 1]);
      for (const cube of explosion(ms).cubes) {
        expect(hex(cube.colour)).toBe(want);
      }
    },
  );

  it.each([
    [0, 1],
    [100, 1],
    [250, 1],
    [399, 1],
    [400, 1],
    [450, 0.75],
    [500, 0.5],
    [550, 0.25],
    [590, 0.05],
  ])(
    "at %s ms have opacity %s: 1 until 400 ms, then falling linearly to 0 at 600 ms",
    (ms, opacity) => {
      for (const cube of explosion(ms).cubes) {
        expect(cube.opacity).toBeCloseTo(opacity, CLOSE);
      }
    },
  );
});

describe("3D-6 Effects: the nest explosion's flash, a sphere at the nest's centre (3, Nest explosion)", () => {
  it.each([0, 30, 75, 120, 149])(
    "at %s ms is a sphere #e8eef5 of radius 1.5·(1 − time / 150), centred 2 cells above the floor at the nest's centre",
    (ms) => {
      const { flash } = explosion(ms);
      expect(flash).toBeDefined();
      expect(flash?.radius).toBeCloseTo(1.5 * (1 - ms / 150), CLOSE);
      expect(flash?.height).toBeCloseTo(2, CLOSE);
      expect(hex(flash?.colour ?? -1)).toBe("#e8eef5");
    },
  );

  it("is 1.5 cells in radius at 0 ms and shrinks to nearly nothing by 150 ms", () => {
    expect(explosion(0).flash?.radius).toBeCloseTo(1.5, CLOSE);
    expect(explosion(149.9).flash?.radius).toBeLessThan(0.002);
  });

  it.each([150, 151, 300, 599])("is gone at %s ms", (ms) => {
    expect(explosion(ms).flash).toBeUndefined();
  });
});

describe("3D-6 Effects: the nest explosion is a pure function of its time (3, design principle 5)", () => {
  it("gives the same parts for the same time, whatever was asked before (pausing makes no difference)", () => {
    const first = effects.explosionParts(320);
    effects.explosionParts(10);
    effects.explosionParts(590);
    effects.explosionParts(700);
    expect(effects.explosionParts(320)).toEqual(first);
  });
});

describe("3D-6 Effects: the ghost burst lasts 450 ms (3, A ghost's burst)", () => {
  it.each([0, 60, 119.9, 120, 300, 449, 449.9])("is drawn at %s ms", (ms) => {
    expect(effects.burstParts(ms)).toBeDefined();
  });

  it.each([450, 450.1, 600, 10_000])(
    "has ended at %s ms, with nothing drawn",
    (ms) => {
      expect(effects.burstParts(ms)).toBeUndefined();
    },
  );
});

describe("3D-6 Effects: the ghost burst's swell (3, A ghost's burst)", () => {
  it.each([0, 30, 60, 90, 119, 119.9])(
    "at %s ms swells the ghost's model by 1 + 0.4·(time / 120)",
    (ms) => {
      const { swell } = burst(ms);
      expect(swell).toBeDefined();
      expect(swell?.scale).toBeCloseTo(1 + 0.4 * (ms / 120), CLOSE);
    },
  );

  it("starts at the ghost's own size", () => {
    expect(burst(0).swell?.scale).toBeCloseTo(1, CLOSE);
  });

  it.each([120, 121, 200, 449])(
    "is over at %s ms, when the ring and drops take its place",
    (ms) => {
      expect(burst(ms).swell).toBeUndefined();
    },
  );

  it.each([0, 60, 119.9])("at %s ms has no ring and no drops yet", (ms) => {
    const { ring, drops } = burst(ms);
    expect(ring).toBeUndefined();
    expect(drops).toHaveLength(0);
  });
});

describe("3D-6 Effects: the ghost burst's ring on the floor (3, A ghost's burst)", () => {
  it.each([120, 150, 200, 285, 350, 400, 449])(
    "at %s ms has radius 0.6 + 1.6·(1 − (1 − v)²), width 0.15, #b8ffc8 and opacity 1 − v",
    (ms) => {
      const v = (ms - 120) / 330;
      const { ring } = burst(ms);
      expect(ring).toBeDefined();
      expect(ring?.radius).toBeCloseTo(0.6 + 1.6 * ease(v), CLOSE);
      expect(ring?.width).toBeCloseTo(0.15, CLOSE);
      expect(ring?.height).toBeCloseTo(0, CLOSE);
      expect(hex(ring?.colour ?? -1)).toBe("#b8ffc8");
      expect(ring?.opacity).toBeCloseTo(1 - v, CLOSE);
    },
  );

  it("starts at radius 0.6, fully opaque, at 120 ms, and is 1.8 at half opacity at 285 ms", () => {
    expect(burst(120).ring?.radius).toBeCloseTo(0.6, CLOSE);
    expect(burst(120).ring?.opacity).toBeCloseTo(1, CLOSE);
    expect(burst(285).ring?.radius).toBeCloseTo(1.8, CLOSE);
    expect(burst(285).ring?.opacity).toBeCloseTo(0.5, CLOSE);
  });
});

describe("3D-6 Effects: the ghost burst's 10 spheres (3, A ghost's burst: the drops)", () => {
  it.each([120, 150, 285, 400, 449])(
    "at %s ms are 10 spheres #3ddc5a of radius 0.18, centred 1 cell above the floor, with opacity 1 − v",
    (ms) => {
      const v = (ms - 120) / 330;
      const { drops } = burst(ms);
      expect(drops).toHaveLength(10);
      for (const drop of drops) {
        expect(drop.radius).toBeCloseTo(0.18, CLOSE);
        expect(drop.height).toBeCloseTo(1, CLOSE);
        expect(hex(drop.colour)).toBe("#3ddc5a");
        expect(drop.opacity).toBeCloseTo(1 - v, CLOSE);
      }
    },
  );

  it.each([120, 150, 285, 400, 449])(
    "at %s ms are one at each angle 36°·k clockwise from the right, 0.6 + 1.8·(1 − (1 − v)²) from the centre",
    (ms) => {
      const v = (ms - 120) / 330;
      const distance = 0.6 + 1.8 * ease(v);
      const { drops } = burst(ms);
      for (let k = 0; k < 10; k++) {
        const a = (36 * k * Math.PI) / 180;
        const x = distance * Math.cos(a);
        const y = distance * Math.sin(a);
        const at = drops.filter(
          (d) => Math.abs(d.x - x) < 1e-6 && Math.abs(d.y - y) < 1e-6,
        );
        expect(at, `one drop at ${36 * k}°, (${x}, ${y})`).toHaveLength(1);
      }
    },
  );

  it("has one straight to the right (east) of the centre, and none straight up or down", () => {
    const { drops } = burst(285);
    const distance = 0.6 + 1.8 * ease(0.5);
    expect(
      drops.some(
        (d) => Math.abs(d.x - distance) < 1e-6 && Math.abs(d.y) < 1e-6,
      ),
    ).toBe(true);
    expect(drops.some((d) => Math.abs(d.x) < 1e-6)).toBe(false);
  });
});

describe("3D-6 Effects: the ghost burst is a pure function of its time (3, design principle 5)", () => {
  it("gives the same parts for the same time, whatever was asked before (pausing makes no difference)", () => {
    const swelling = effects.burstParts(80);
    const ringing = effects.burstParts(333);
    effects.burstParts(5);
    effects.burstParts(449);
    effects.burstParts(900);
    expect(effects.burstParts(80)).toEqual(swelling);
    expect(effects.burstParts(333)).toEqual(ringing);
  });
});

// The meshes of `model`, with their materials.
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

function boundsOf(model: THREE.Object3D): THREE.Box3 {
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model, true);
}

describe("3D-6 Effects: the nest explosion's flash is drawn from both sides", () => {
  it.each([1.5, 0.75, 0.2])(
    "a flash of radius %s is a sphere of that radius about its origin",
    (radius) => {
      const box = boundsOf(effects.flashModel(radius));
      expect(box.isEmpty(), "has something drawn").toBe(false);
      for (const [low, high] of [
        [box.min.x, box.max.x],
        [box.min.y, box.max.y],
        [box.min.z, box.max.z],
      ]) {
        expect(high).toBeLessThanOrEqual(radius + 1e-6);
        expect(high).toBeGreaterThanOrEqual(0.9 * radius);
        expect(low).toBeGreaterThanOrEqual(-radius - 1e-6);
        expect(low).toBeLessThanOrEqual(-0.9 * radius);
      }
    },
  );

  it("is #e8eef5, drawn from both sides, so standing inside it turns the view #e8eef5", () => {
    const materials = materialsOf(effects.flashModel(1.5));
    expect(materials.length).toBeGreaterThan(0);
    for (const material of materials) {
      const { color } = material as THREE.Material & { color?: THREE.Color };
      expect(hex(color?.getHex() ?? -1)).toBe("#e8eef5");
      expect(material.side, "drawn from both sides").toBe(THREE.DoubleSide);
    }
  });

  it("is depth-tested, as figures are", () => {
    for (const material of materialsOf(effects.flashModel(1))) {
      expect(material.depthTest).toBe(true);
    }
  });
});

describe("3D-6 Effects: the ghost burst's swell is scaled about the centre of its base", () => {
  const DIRECTIONS: readonly [number, number][] = [
    [1, 0],
    [0, 1],
    [-1, -1],
    [1, -1],
  ];
  // Every scale the swell takes: from 1 at 0 ms to nearly 1.4 just before 120 ms.
  const SCALES = [0, 1, 30, 60, 90, 119, 119.99].map(
    (ms) => burst(ms).swell?.scale ?? Number.NaN,
  );

  it.each(SCALES)("at scale %s its lowest point is on the floor", (scale) => {
    for (const [dx, dy] of DIRECTIONS) {
      const box = boundsOf(effects.burstSwellModel(dx, dy, scale));
      expect(box.isEmpty(), "has something drawn").toBe(false);
      expect(
        Math.abs(box.min.y),
        `facing (${dx}, ${dy}), its lowest point is at ${box.min.y}`,
      ).toBeLessThan(1e-6);
    }
  });

  it.each(SCALES)(
    "at scale %s is the ghost's model scaled about the centre of its base, centred on its 2 x 2 cells",
    (scale) => {
      for (const [dx, dy] of DIRECTIONS) {
        const ghost = boundsOf(ghostModel(dx, dy));
        const box = boundsOf(effects.burstSwellModel(dx, dy, scale));
        // Scaling by s about (1, 0, 1), the centre of the base of its 2 x 2 x 2 cells.
        const want = {
          min: [
            1 + scale * (ghost.min.x - 1),
            scale * ghost.min.y,
            1 + scale * (ghost.min.z - 1),
          ],
          max: [
            1 + scale * (ghost.max.x - 1),
            scale * ghost.max.y,
            1 + scale * (ghost.max.z - 1),
          ],
        };
        const got = {
          min: [box.min.x, box.min.y, box.min.z],
          max: [box.max.x, box.max.y, box.max.z],
        };
        for (const end of ["min", "max"] as const) {
          for (let i = 0; i < 3; i++) {
            expect(
              Math.abs(got[end][i] - want[end][i]),
              `facing (${dx}, ${dy}), ${end} ${"xyz"[i]} is ${got[end][i]}, expected ${want[end][i]}`,
            ).toBeLessThan(1e-6);
          }
        }
      }
    },
  );

  it("is 2 cells tall at scale 1 and 2.8 tall at scale 1.4", () => {
    expect(boundsOf(effects.burstSwellModel(1, 0, 1)).max.y).toBeCloseTo(2, 6);
    expect(boundsOf(effects.burstSwellModel(1, 0, 1.4)).max.y).toBeCloseTo(
      2.8,
      6,
    );
  });

  it("keeps the ghost's look: #3ddc5a among its colours, at opacity 0.6", () => {
    const materials = materialsOf(effects.burstSwellModel(0, 1, 1.2));
    const colours = materials.map((m) =>
      hex(
        (m as THREE.Material & { color?: THREE.Color }).color?.getHex() ?? -1,
      ),
    );
    expect(colours).toContain("#3ddc5a");
    for (const material of materials) {
      expect(material.opacity).toBeCloseTo(0.6, CLOSE);
    }
  });
});

// Game states for the cover: a game in play `ticks` ticks after it started, and the same game with
// the Vermazer out of play, `respawn` ticks before it comes back.
const GAME = createGame(1, "A1");

function playing(ticks: number): GameState {
  return { ...GAME, ticks, respawn: 0 };
}

function outOfPlay(ticks: number, respawn: number): GameState {
  return { ...GAME, ticks, respawn, lives: GAME.lives - 1 };
}

type Cover = ReturnType<typeof effects.nextCover>;

// The cover after a death on the frame at frame time `time`, from no cover.
function diedAt(time: number, cover: Cover = undefined): Cover {
  return effects.nextCover(cover, playing(100), outOfPlay(102, 119), time);
}

// The cover after a respawn on the frame at frame time `time`.
function respawnedAt(time: number, cover: Cover): Cover {
  return effects.nextCover(cover, outOfPlay(300, 1), playing(301), time);
}

describe("3D-6 Effects: Death and respawn, the cover rises linearly at 1 per 600 ms when the Vermazer dies", () => {
  const T = 10_000;

  it.each([
    [0, 0],
    [60, 0.1],
    [150, 0.25],
    [300, 0.5],
    [450, 0.75],
    [599, 599 / 600],
    [600, 1],
  ])("%s ms after the death it is %s", (ms, opacity) => {
    expect(effects.coverOpacity(diedAt(T), T + ms)).toBeCloseTo(opacity, CLOSE);
  });

  it.each([601, 1000, 2000, 60_000])(
    "%s ms after the death it is still 1: the cover lasts beyond 600 ms",
    (ms) => {
      expect(effects.coverOpacity(diedAt(T), T + ms)).toBeCloseTo(1, CLOSE);
    },
  );

  it("is 0 while the Vermazer plays and has never died", () => {
    let cover: Cover = undefined;
    cover = effects.nextCover(cover, playing(10), playing(12), T);
    cover = effects.nextCover(cover, playing(12), playing(13), T + 17);
    for (const ms of [0, 17, 100, 1000]) {
      expect(effects.coverOpacity(cover, T + ms)).toBeCloseTo(0, CLOSE);
    }
  });

  it("goes on rising over frames with no event, and while paused (no tick run)", () => {
    let cover = diedAt(T);
    const out = outOfPlay(105, 116);
    cover = effects.nextCover(cover, outOfPlay(102, 119), out, T + 50);
    cover = effects.nextCover(cover, out, out, T + 200); // paused
    cover = effects.nextCover(cover, out, out, T + 300); // paused
    expect(effects.coverOpacity(cover, T + 300)).toBeCloseTo(0.5, CLOSE);
    expect(effects.coverOpacity(cover, T + 450)).toBeCloseTo(0.75, CLOSE);
  });

  it("is 0 for undefined (no cover)", () => {
    expect(effects.coverOpacity(undefined, 0)).toBe(0);
    expect(effects.coverOpacity(undefined, 12_345)).toBe(0);
  });
});

describe("3D-6 Effects: Death and respawn, the cover falls linearly at 1 per 400 ms when the Vermazer respawns", () => {
  const DIED = 5_000;
  const BACK = DIED + 2_000; // 120 ticks after the death (2.2)

  it.each([
    [0, 1],
    [40, 0.9],
    [100, 0.75],
    [200, 0.5],
    [300, 0.25],
    [399, 1 / 400],
    [400, 0],
    [401, 0],
    [5_000, 0],
  ])("%s ms after the respawn it is %s", (ms, opacity) => {
    const cover = respawnedAt(BACK, diedAt(DIED));
    expect(effects.coverOpacity(cover, BACK + ms)).toBeCloseTo(opacity, CLOSE);
  });

  it("stays within 0 to 1 at every time from the frame of the death or respawn on", () => {
    const died = diedAt(DIED);
    const back = respawnedAt(BACK, died);
    for (const [cover, from] of [
      [died, DIED],
      [back, BACK],
    ] as const) {
      for (let ms = 0; ms <= 3_000; ms += 7) {
        const opacity = effects.coverOpacity(cover, from + ms);
        expect(opacity).toBeGreaterThanOrEqual(0);
        expect(opacity).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("3D-6 Effects: Death and respawn, a death or respawn mid-fade turns the cover around with no jump", () => {
  const T = 20_000;

  it("a respawn while it rises falls from its opacity at that moment, at 1 per 400 ms", () => {
    // Risen to 0.5 by 300 ms after the death.
    const cover = respawnedAt(T + 300, diedAt(T));
    expect(effects.coverOpacity(cover, T + 300)).toBeCloseTo(0.5, CLOSE);
    expect(effects.coverOpacity(cover, T + 340)).toBeCloseTo(0.4, CLOSE);
    expect(effects.coverOpacity(cover, T + 400)).toBeCloseTo(0.25, CLOSE);
    expect(effects.coverOpacity(cover, T + 500)).toBeCloseTo(0, CLOSE);
    expect(effects.coverOpacity(cover, T + 900)).toBeCloseTo(0, CLOSE);
  });

  it("a death while it falls rises from its opacity at that moment, at 1 per 600 ms", () => {
    // Fallen to 0.75 by 100 ms after the respawn.
    const back = respawnedAt(T, diedAt(T - 3_000));
    const cover = diedAt(T + 100, back);
    expect(effects.coverOpacity(cover, T + 100)).toBeCloseTo(0.75, CLOSE);
    expect(effects.coverOpacity(cover, T + 160)).toBeCloseTo(0.85, CLOSE);
    expect(effects.coverOpacity(cover, T + 250)).toBeCloseTo(1, CLOSE);
    expect(effects.coverOpacity(cover, T + 1_000)).toBeCloseTo(1, CLOSE);
  });

  it("a death once it has fallen to 0 rises from 0", () => {
    const back = respawnedAt(T, diedAt(T - 3_000));
    const cover = diedAt(T + 1_000, back);
    expect(effects.coverOpacity(cover, T + 1_000)).toBeCloseTo(0, CLOSE);
    expect(effects.coverOpacity(cover, T + 1_300)).toBeCloseTo(0.5, CLOSE);
  });

  it("does not jump on the frame of the turn: the opacity just before and at it are the same", () => {
    const rising = diedAt(T);
    const turned = respawnedAt(T + 450, rising);
    expect(effects.coverOpacity(turned, T + 450)).toBeCloseTo(
      effects.coverOpacity(rising, T + 450),
      CLOSE,
    );
  });
});

describe("3D-6 Effects: Death and respawn, the cover is dropped when a game is left or a new one starts", () => {
  const T = 30_000;

  it("there is none at a new game's start, after a death in the game before", () => {
    const old = diedAt(T);
    const fresh = createGame(2, "C3");
    const cover = effects.nextCover(old, fresh, fresh, T + 3_000);
    for (const ms of [3_000, 3_100, 5_000]) {
      expect(effects.coverOpacity(cover, T + ms)).toBeCloseTo(0, CLOSE);
    }
  });

  it("there is none on a new game's first frame that runs ticks", () => {
    const fresh = createGame(2, "C3");
    const cover = effects.nextCover(
      diedAt(T),
      fresh,
      { ...fresh, ticks: 2 },
      T + 3_000,
    );
    expect(effects.coverOpacity(cover, T + 3_000)).toBeCloseTo(0, CLOSE);
    expect(effects.coverOpacity(cover, T + 4_000)).toBeCloseTo(0, CLOSE);
  });

  it("there is none at a campaign level's start (2.11), after a death in the level before", () => {
    const old = diedAt(T);
    const level = createGame(3, "B1", 12_345);
    const cover = effects.nextCover(old, level, level, T + 2_500);
    expect(effects.coverOpacity(cover, T + 2_500)).toBeCloseTo(0, CLOSE);
    expect(effects.coverOpacity(cover, T + 2_900)).toBeCloseTo(0, CLOSE);
  });

  it("a death on a new game's first frame rises from 0, not from the old game's cover", () => {
    const fresh = createGame(2, "C3");
    const died = { ...fresh, ticks: 1, respawn: 120, lives: fresh.lives - 1 };
    const cover = effects.nextCover(diedAt(T), fresh, died, T + 3_000);
    expect(effects.coverOpacity(cover, T + 3_000)).toBeCloseTo(0, CLOSE);
    expect(effects.coverOpacity(cover, T + 3_300)).toBeCloseTo(0.5, CLOSE);
  });

  it("stays at 1 through the game over, and there is none on the splash after it", () => {
    // The last life is lost (2.2): the cover rises and stays.
    const last = { ...GAME, lives: 1, ticks: 500, respawn: 0 };
    const dying = { ...last, lives: 0, respawn: 120, ticks: 501 };
    let cover = effects.nextCover(undefined, last, dying, T);
    const over = { ...dying, respawn: 1, ticks: 620, gameOver: true };
    cover = effects.nextCover(
      cover,
      { ...dying, respawn: 2, ticks: 619 },
      over,
      T + 2_000,
    );
    expect(effects.coverOpacity(cover, T + 2_000)).toBeCloseTo(1, CLOSE);
    // The page shows the splash (3D-12, until WP 17): no game, so no cover.
    cover = effects.nextCover(cover, undefined, undefined, T + 2_020);
    for (const ms of [2_020, 2_100, 10_000]) {
      expect(effects.coverOpacity(cover, T + ms)).toBeCloseTo(0, CLOSE);
    }
  });

  it("the splash's drift is never covered", () => {
    let cover: Cover = undefined;
    for (let frame = 0; frame < 10; frame++) {
      cover = effects.nextCover(cover, undefined, undefined, frame * 16);
      expect(effects.coverOpacity(cover, frame * 16)).toBe(0);
    }
  });
});

describe("3D-6 Effects: Deadly walls, wall edges are #9fdcff while they are on", () => {
  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  // Spec 2.6: deadly walls are on for the letters M to Z.
  const DEADLY = new Set("MNOPQRSTUVWXYZ".split(""));

  it.each(
    LETTERS.flatMap((letter) => [`${letter}1`, `${letter}5`, `${letter}9`]),
  )("at %s", (skill) => {
    const want = DEADLY.has(skill[0]) ? "#9fdcff" : "#3a5bd9";
    expect(hex(effects.wallEdgeColour(skill))).toBe(want);
  });

  it("are #3a5bd9 with no game, as on the splash's drift", () => {
    expect(hex(effects.wallEdgeColour(undefined))).toBe("#3a5bd9");
    expect(hex(effects.wallEdgeColour())).toBe("#3a5bd9");
  });

  it("are #3a5bd9 from A to L and #9fdcff from M to Z, by the letter alone", () => {
    expect(hex(effects.wallEdgeColour("L9"))).toBe("#3a5bd9");
    expect(hex(effects.wallEdgeColour("M1"))).toBe("#9fdcff");
    expect(hex(effects.wallEdgeColour("A1"))).toBe("#3a5bd9");
    expect(hex(effects.wallEdgeColour("Z9"))).toBe("#9fdcff");
  });
});
