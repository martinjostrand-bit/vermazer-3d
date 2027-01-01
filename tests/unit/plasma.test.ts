import * as THREE from "three";
import { describe, expect, it } from "vitest";
// Namespace import, so that a missing export fails these tests one by one.
import * as effects from "../../src/render/effects";

// Spec 3D-6 (Effects: Plasma, Wall blast, Mazerat explosion), 3D-11 (Tests), 3D-14 (Dec 23,
// 2026) and 3D-12.1 WP 15c: how the plasma effects look at a given time comes from pure
// functions in `src/render/effects.ts`, as the nest explosion and the ghost burst do (see
// tests/unit/effects.test.ts), which the page calls with each effect's time in milliseconds
// since it began (time 0 is the frame time of the first frame drawn after the tick it began on,
// 3). The drawing itself is checked in the play check (6.4), not here; so is the halo's turning
// to face the camera.
//
// Places are offsets in cells on the floor plane, in the core's axes (3D-3): x toward increasing
// columns (east), y toward increasing rows (south), so that angles increase clockwise when the
// map is seen from above. Heights are in cells above the floor, of a part's centre. Colours are
// sRGB hex numbers, as the palette gives them (3, design principle 3). A glowing sphere is
// `{ x, y, height, radius, colour, opacity }`, as the burst's drops are.
//
// - `wallBlastParts(ms, dx, dy)`: the wall blast of a wall contact whose face looks out along
//   (dx, dy) on the map (see tests/unit/plasma-state.test.ts: (±1, 0) or (0, ±1) for a face, and
//   (±1, ±1) for the corner of two faces), `ms` after it began, or undefined from 250 ms on.
//   Its places are offsets from the contact, the point on the face that the game state keeps.
//   With w = ms / 250, it returns `{ glow, sparks }`:
//   - `glow`, the glowing sphere #9fdcff at the blast's point, 0.05 cells out from the face on
//     each axis it faces ((0.05·dx, 0.05·dy) from the contact) and 1 cell above the floor, of
//     radius 0.15 + 0.45·(1 − (1 − w)²) and opacity 1 − w.
//   - `sparks`, 6 glowing spheres #e8eef5 of radius 0.06 and opacity 1 − w, flying out from the
//     face, each 30° from its normal (the unit vector of (dx, dy) on the floor plane), the first
//     tilted straight up from it and the others every 60° round it, 0.8·(1 − (1 − w)²) cells from
//     the blast's point.
// - `mazeratExplosionParts(ms)`: a Mazerat's explosion, centred on its face half's 2 x 2 cells,
//   `ms` after it began, or undefined from 400 ms on. With m = ms / 400, it returns
//   `{ glow, ring, spheres }`:
//   - `glow`, the glowing sphere #8dffa6 at its centre, 1 cell above the floor, of radius
//     0.6 + 1.4·(1 − (1 − m)²) and opacity 1 − m.
//   - `ring`, the ring on the floor, `{ radius, width, height, colour, opacity }` as the nest
//     explosion's: radius 1 + 2·(1 − (1 − m)²) (the middle of its stroke), stroked 0.2 cells wide,
//     height 0, #3ddc5a, opacity 1 − m.
//   - `spheres`, 12 glowing spheres #3ddc5a of radius 0.15, 1 cell above the floor, with opacity
//     1 − m, flying out level at 30°·k, k = 0 to 11, clockwise from east,
//     1 + 2.5·(1 − (1 − m)²) cells from the centre.
// - `plasmaMaterial(colour, opacity)`: the material of plasma's parts, its spheres and the
//   explosion's ring: in the colour at that opacity, unlit, drawn with additive blending,
//   depth-tested but not writing depth, so that it adds light to what is behind it.
// - `glowModel(radius, colour, opacity)`: a glowing sphere's Three.js model, about its own origin:
//   the sphere of that radius, colour and opacity, and its halo, the part named "halo": a disc in
//   the sphere's colour, of twice its radius, centred on it, with the sphere's opacity, drawn
//   without an image texture. Every material in it is plasma's: unlit, additive, depth-tested
//   and not writing depth.
// - `haloOpacity(radius, opacity, distance)`: the opacity of the halo of a glowing sphere of
//   radius `radius` and opacity `opacity`, `distance` cells from its centre: falling linearly from
//   `opacity` at the centre to 0 at its edge, 2·radius out, and 0 beyond.

const CLOSE = 9; // digits for toBeCloseTo

const BLUE = "#9fdcff";
const LIGHT = "#e8eef5";
const PALE = "#8dffa6";
const GREEN = "#3ddc5a";

function hex(n: number): string {
  return `#${n.toString(16).padStart(6, "0")}`;
}

// 1 − (1 − f)², the easing of the plasma's sizes and distances (3D-6).
function ease(f: number): number {
  return 1 - (1 - f) ** 2;
}

function blast(ms: number, dx: number, dy: number) {
  const parts = effects.wallBlastParts(ms, dx, dy);
  if (parts === undefined) throw new Error(`no wall blast at ${ms} ms`);
  return parts;
}

function explosion(ms: number) {
  const parts = effects.mazeratExplosionParts(ms);
  if (parts === undefined) throw new Error(`no Mazerat explosion at ${ms} ms`);
  return parts;
}

// The facings a wall contact can have: the 4 faces and the 4 corners (3D-6, Wall blast).
const FACES: readonly (readonly [string, number, number])[] = [
  ["east", 1, 0],
  ["south", 0, 1],
  ["west", -1, 0],
  ["north", 0, -1],
];
const CORNERS: readonly (readonly [string, number, number])[] = [
  ["south-east", 1, 1],
  ["south-west", -1, 1],
  ["north-west", -1, -1],
  ["north-east", 1, -1],
];
const FACINGS = [...FACES, ...CORNERS];

// The times to check: 0 ms, halfway, at the end (just before it is gone), and some between.
const BLAST_TIMES = [0, 50, 125, 200, 249.999];
const EXPLOSION_TIMES = [0, 80, 200, 300, 399.999];

describe("3D-6 Effects: Wall blast, it lasts 250 ms", () => {
  it.each([0, 1, 125, 249, 249.9])("is drawn at %s ms", (ms) => {
    for (const [, dx, dy] of FACINGS) {
      expect(effects.wallBlastParts(ms, dx, dy)).toBeDefined();
    }
  });

  it.each([250, 250.1, 400, 10_000])(
    "has ended at %s ms, with nothing drawn",
    (ms) => {
      for (const [, dx, dy] of FACINGS) {
        expect(effects.wallBlastParts(ms, dx, dy)).toBeUndefined();
      }
    },
  );
});

describe("3D-6 Effects: Wall blast, its glowing sphere #9fdcff, 0.05 cells out from the face", () => {
  it.each(BLAST_TIMES)(
    "at %s ms has radius 0.15 + 0.45·(1 − (1 − w)²) and opacity 1 − w",
    (ms) => {
      const w = ms / 250;
      for (const [name, dx, dy] of FACINGS) {
        const { glow } = blast(ms, dx, dy);
        expect(glow.radius, name).toBeCloseTo(0.15 + 0.45 * ease(w), CLOSE);
        expect(glow.opacity, name).toBeCloseTo(1 - w, CLOSE);
        expect(hex(glow.colour), name).toBe(BLUE);
      }
    },
  );

  it("is 0.15 in radius and fully opaque at 0 ms, 0.4875 at half opacity halfway, and nearly 0.6 and gone at the end", () => {
    expect(blast(0, 1, 0).glow.radius).toBeCloseTo(0.15, CLOSE);
    expect(blast(0, 1, 0).glow.opacity).toBeCloseTo(1, CLOSE);
    expect(blast(125, 1, 0).glow.radius).toBeCloseTo(0.4875, CLOSE);
    expect(blast(125, 1, 0).glow.opacity).toBeCloseTo(0.5, CLOSE);
    expect(blast(249.999, 1, 0).glow.radius).toBeCloseTo(0.6, 5);
    expect(blast(249.999, 1, 0).glow.opacity).toBeCloseTo(0, 5);
  });

  it.each(FACES)(
    "facing %s, sits 0.05 cells out from the face and 1 cell above the floor",
    (_, dx, dy) => {
      for (const ms of BLAST_TIMES) {
        const { glow } = blast(ms, dx, dy);
        expect(glow.x).toBeCloseTo(0.05 * dx, CLOSE);
        expect(glow.y).toBeCloseTo(0.05 * dy, CLOSE);
        expect(glow.height).toBeCloseTo(1, CLOSE);
      }
    },
  );

  it.each(CORNERS)(
    "at a corner facing %s, sits 0.05 cells out of each of the two faces",
    (_, dx, dy) => {
      const { glow } = blast(100, dx, dy);
      expect(glow.x).toBeCloseTo(0.05 * dx, CLOSE);
      expect(glow.y).toBeCloseTo(0.05 * dy, CLOSE);
      expect(glow.height).toBeCloseTo(1, CLOSE);
    },
  );
});

// A spark's offset from the blast's point, in (x, y, up), cells.
function sparkOffset(
  spark: { x: number; y: number; height: number },
  dx: number,
  dy: number,
): [number, number, number] {
  return [spark.x - 0.05 * dx, spark.y - 0.05 * dy, spark.height - 1];
}

// The angle in degrees round the face's normal n of an offset o, measured from straight up, toward
// the side (−n.y, n.x) on the floor plane; and the angle between o and n.
function aroundNormal(
  o: readonly [number, number, number],
  dx: number,
  dy: number,
): { tilt: number; round: number } {
  const length = Math.hypot(dx, dy);
  const [nx, ny] = [dx / length, dy / length];
  const along = o[0] * nx + o[1] * ny;
  const side = -o[0] * ny + o[1] * nx;
  const up = o[2];
  const tilt = (Math.atan2(Math.hypot(side, up), along) * 180) / Math.PI;
  const round = (((Math.atan2(side, up) * 180) / Math.PI) % 360) + 360;
  return { tilt, round: round % 360 };
}

describe("3D-6 Effects: Wall blast, its 6 glowing sparks", () => {
  it.each(BLAST_TIMES)(
    "at %s ms are 6 spheres #e8eef5 of radius 0.06 with opacity 1 − w",
    (ms) => {
      const w = ms / 250;
      for (const [name, dx, dy] of FACINGS) {
        const { sparks } = blast(ms, dx, dy);
        expect(sparks, name).toHaveLength(6);
        for (const spark of sparks) {
          expect(spark.radius, name).toBeCloseTo(0.06, CLOSE);
          expect(hex(spark.colour), name).toBe(LIGHT);
          expect(spark.opacity, name).toBeCloseTo(1 - w, CLOSE);
        }
      }
    },
  );

  it.each(BLAST_TIMES)(
    "at %s ms are 0.8·(1 − (1 − w)²) cells from the blast's point",
    (ms) => {
      const distance = 0.8 * ease(ms / 250);
      for (const [name, dx, dy] of FACINGS) {
        for (const spark of blast(ms, dx, dy).sparks) {
          expect(Math.hypot(...sparkOffset(spark, dx, dy)), name).toBeCloseTo(
            distance,
            CLOSE,
          );
        }
      }
    },
  );

  it("start at the blast's point and end nearly 0.8 cells from it", () => {
    for (const [name, dx, dy] of FACINGS) {
      for (const spark of blast(0, dx, dy).sparks) {
        expect(Math.hypot(...sparkOffset(spark, dx, dy)), name).toBeCloseTo(
          0,
          CLOSE,
        );
      }
      for (const spark of blast(249.999, dx, dy).sparks) {
        expect(Math.hypot(...sparkOffset(spark, dx, dy)), name).toBeCloseTo(
          0.8,
          5,
        );
      }
    }
  });

  it.each([50, 125, 200])(
    "at %s ms each flies out from the face, 30° from its normal",
    (ms) => {
      for (const [name, dx, dy] of FACINGS) {
        for (const spark of blast(ms, dx, dy).sparks) {
          const { tilt } = aroundNormal(sparkOffset(spark, dx, dy), dx, dy);
          expect(tilt, `facing ${name}`).toBeCloseTo(30, 6);
        }
      }
    },
  );

  it.each([50, 125, 200])(
    "at %s ms the first is tilted straight up from the normal and the others are every 60° round it",
    (ms) => {
      for (const [name, dx, dy] of FACINGS) {
        const rounds = blast(ms, dx, dy).sparks.map(
          (spark) => aroundNormal(sparkOffset(spark, dx, dy), dx, dy).round,
        );
        // The first straight up: no part to the side, and above the point.
        expect(
          Math.min(rounds[0], 360 - rounds[0]),
          `facing ${name}: the first spark is ${rounds[0]}° round from straight up`,
        ).toBeLessThan(1e-6);
        const steps = rounds.map((r) => Math.round(r / 60) % 6);
        for (const [i, r] of rounds.entries()) {
          const off = Math.abs(r - 60 * Math.round(r / 60));
          expect(
            off,
            `facing ${name}: spark ${i} is ${r}° round, not a multiple of 60°`,
          ).toBeLessThan(1e-6);
        }
        expect(new Set(steps), `facing ${name}`).toEqual(
          new Set([0, 1, 2, 3, 4, 5]),
        );
      }
    },
  );

  it("facing east halfway: one at (cos 30°, 0, sin 30°)·0.6 from the point, one below it, and the rest to either side", () => {
    const d = 0.8 * ease(0.5); // 0.6
    const offsets = blast(125, 1, 0).sparks.map((s) => sparkOffset(s, 1, 0));
    const c = Math.cos(Math.PI / 6);
    const expected: [number, number, number][] = [
      [d * c, 0, d / 2],
      [d * c, d * 0.5 * Math.sin(Math.PI / 3), d * 0.25],
      [d * c, d * 0.5 * Math.sin(Math.PI / 3), -d * 0.25],
      [d * c, 0, -d / 2],
      [d * c, -d * 0.5 * Math.sin(Math.PI / 3), -d * 0.25],
      [d * c, -d * 0.5 * Math.sin(Math.PI / 3), d * 0.25],
    ];
    // The first is the one tilted up.
    expect(offsets[0][0]).toBeCloseTo(d * c, CLOSE);
    expect(offsets[0][1]).toBeCloseTo(0, CLOSE);
    expect(offsets[0][2]).toBeCloseTo(d / 2, CLOSE);
    for (const want of expected) {
      const found = offsets.filter((o) =>
        o.every((v, i) => Math.abs(v - want[i]) < 1e-9),
      );
      expect(found, `a spark at ${want.join(", ")}`).toHaveLength(1);
    }
  });

  it("facing north, all fly north of the face, none behind it", () => {
    for (const spark of blast(125, 0, -1).sparks) {
      expect(spark.y).toBeLessThan(-0.05);
    }
  });

  it("at a corner facing south-west, fly out along the diagonal between the two faces", () => {
    const d = 0.8 * ease(0.5);
    const { sparks } = blast(125, -1, 1);
    // Each is d·cos 30° along the diagonal (−1, 1)/√2.
    for (const spark of sparks) {
      const [ox, oy] = sparkOffset(spark, -1, 1);
      expect((-ox + oy) / Math.SQRT2).toBeCloseTo(d * Math.cos(Math.PI / 6), 9);
    }
    // The first straight up from the diagonal.
    const [ox, oy, up] = sparkOffset(sparks[0], -1, 1);
    expect(ox + oy).toBeCloseTo(0, CLOSE);
    expect(up).toBeCloseTo(d / 2, CLOSE);
  });
});

describe("3D-6 Effects: Wall blast, a pure function of its time and facing (3, design principle 5)", () => {
  it("gives the same parts for the same time and facing, whatever was asked before", () => {
    const first = effects.wallBlastParts(130, 0, 1);
    effects.wallBlastParts(10, 1, 1);
    effects.wallBlastParts(240, -1, 0);
    effects.wallBlastParts(900, 0, -1);
    expect(effects.wallBlastParts(130, 0, 1)).toEqual(first);
  });
});

describe("3D-6 Effects: Mazerat explosion, it lasts 400 ms", () => {
  it.each([0, 1, 200, 399, 399.9])("is drawn at %s ms", (ms) => {
    expect(effects.mazeratExplosionParts(ms)).toBeDefined();
  });

  it.each([400, 400.1, 600, 60_000])(
    "has ended at %s ms, with nothing drawn",
    (ms) => {
      expect(effects.mazeratExplosionParts(ms)).toBeUndefined();
    },
  );
});

describe("3D-6 Effects: Mazerat explosion, its glowing sphere #8dffa6", () => {
  it.each(EXPLOSION_TIMES)(
    "at %s ms has radius 0.6 + 1.4·(1 − (1 − m)²) and opacity 1 − m, centred 1 cell above the floor",
    (ms) => {
      const m = ms / 400;
      const { glow } = explosion(ms);
      expect(glow.radius).toBeCloseTo(0.6 + 1.4 * ease(m), CLOSE);
      expect(glow.opacity).toBeCloseTo(1 - m, CLOSE);
      expect(hex(glow.colour)).toBe(PALE);
      expect(glow.x).toBeCloseTo(0, CLOSE);
      expect(glow.y).toBeCloseTo(0, CLOSE);
      expect(glow.height).toBeCloseTo(1, CLOSE);
    },
  );

  it("is 0.6 in radius and fully opaque at 0 ms, 1.65 at half opacity halfway, and nearly 2 and gone at the end", () => {
    expect(explosion(0).glow.radius).toBeCloseTo(0.6, CLOSE);
    expect(explosion(0).glow.opacity).toBeCloseTo(1, CLOSE);
    expect(explosion(200).glow.radius).toBeCloseTo(1.65, CLOSE);
    expect(explosion(200).glow.opacity).toBeCloseTo(0.5, CLOSE);
    expect(explosion(399.999).glow.radius).toBeCloseTo(2, 5);
    expect(explosion(399.999).glow.opacity).toBeCloseTo(0, 5);
  });
});

describe("3D-6 Effects: Mazerat explosion, its ring on the floor", () => {
  it.each(EXPLOSION_TIMES)(
    "at %s ms has radius 1 + 2·(1 − (1 − m)²), is stroked 0.2 cells wide, #3ddc5a, with opacity 1 − m",
    (ms) => {
      const m = ms / 400;
      const { ring } = explosion(ms);
      expect(ring.radius).toBeCloseTo(1 + 2 * ease(m), CLOSE);
      expect(ring.width).toBeCloseTo(0.2, CLOSE);
      expect(ring.height).toBeCloseTo(0, CLOSE);
      expect(hex(ring.colour)).toBe(GREEN);
      expect(ring.opacity).toBeCloseTo(1 - m, CLOSE);
    },
  );

  it("is 1 in radius at 0 ms, 2.5 halfway, and nearly 3 at the end", () => {
    expect(explosion(0).ring.radius).toBeCloseTo(1, CLOSE);
    expect(explosion(200).ring.radius).toBeCloseTo(2.5, CLOSE);
    expect(explosion(399.999).ring.radius).toBeCloseTo(3, 5);
  });
});

describe("3D-6 Effects: Mazerat explosion, its 12 glowing spheres", () => {
  it.each(EXPLOSION_TIMES)(
    "at %s ms are 12 spheres #3ddc5a of radius 0.15, 1 cell above the floor, with opacity 1 − m",
    (ms) => {
      const m = ms / 400;
      const { spheres } = explosion(ms);
      expect(spheres).toHaveLength(12);
      for (const sphere of spheres) {
        expect(sphere.radius).toBeCloseTo(0.15, CLOSE);
        expect(hex(sphere.colour)).toBe(GREEN);
        expect(sphere.height).toBeCloseTo(1, CLOSE);
        expect(sphere.opacity).toBeCloseTo(1 - m, CLOSE);
      }
    },
  );

  it.each(EXPLOSION_TIMES)(
    "at %s ms fly out level, one at each 30°·k clockwise from east, 1 + 2.5·(1 − (1 − m)²) from the centre",
    (ms) => {
      const distance = 1 + 2.5 * ease(ms / 400);
      const { spheres } = explosion(ms);
      for (let k = 0; k < 12; k++) {
        const a = (30 * k * Math.PI) / 180;
        const x = distance * Math.cos(a);
        const y = distance * Math.sin(a);
        const at = spheres.filter(
          (s) => Math.abs(s.x - x) < 1e-6 && Math.abs(s.y - y) < 1e-6,
        );
        expect(at, `one sphere at ${30 * k}°, (${x}, ${y})`).toHaveLength(1);
      }
    },
  );

  it("are 1 cell out at 0 ms, 2.875 halfway and nearly 3.5 at the end; one due east and one due south (clockwise from east)", () => {
    for (const s of explosion(0).spheres) {
      expect(Math.hypot(s.x, s.y)).toBeCloseTo(1, CLOSE);
    }
    for (const s of explosion(200).spheres) {
      expect(Math.hypot(s.x, s.y)).toBeCloseTo(2.875, CLOSE);
    }
    for (const s of explosion(399.999).spheres) {
      expect(Math.hypot(s.x, s.y)).toBeCloseTo(3.5, 5);
    }
    const { spheres } = explosion(200);
    expect(
      spheres.some((s) => Math.abs(s.x - 2.875) < 1e-6 && Math.abs(s.y) < 1e-6),
    ).toBe(true);
    expect(
      spheres.some((s) => Math.abs(s.x) < 1e-6 && Math.abs(s.y - 2.875) < 1e-6),
    ).toBe(true);
  });
});

describe("3D-6 Effects: Mazerat explosion, a pure function of its time (3, design principle 5)", () => {
  it("gives the same parts for the same time, whatever was asked before", () => {
    const first = effects.mazeratExplosionParts(222);
    effects.mazeratExplosionParts(3);
    effects.mazeratExplosionParts(398);
    effects.mazeratExplosionParts(1_000);
    expect(effects.mazeratExplosionParts(222)).toEqual(first);
  });
});

// --- Plasma's materials and halos ---------------------------------------------------------

// The materials of `model` and its parts.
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

// Spec 3D-6, Plasma: unlit, so no light changes its colour: not one of Three.js's lit materials,
// nor a shader material that takes the lights.
function isUnlit(material: THREE.Material): boolean {
  if (
    material instanceof THREE.MeshLambertMaterial ||
    material instanceof THREE.MeshPhongMaterial ||
    material instanceof THREE.MeshStandardMaterial ||
    material instanceof THREE.MeshToonMaterial
  ) {
    return false;
  }
  return !(material instanceof THREE.ShaderMaterial && material.lights);
}

// Spec 3D-6, Plasma: a halo is drawn without an image texture: no texture anywhere in its
// material, its maps or its uniforms.
function texturesOf(material: THREE.Material): unknown[] {
  const found: unknown[] = [];
  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture) found.push(value);
  }
  if (material instanceof THREE.ShaderMaterial) {
    for (const uniform of Object.values(material.uniforms)) {
      if (uniform.value instanceof THREE.Texture) found.push(uniform.value);
    }
  }
  return found;
}

function colourOf(material: THREE.Material): string | undefined {
  const { color } = material as THREE.Material & { color?: THREE.Color };
  return color === undefined ? undefined : hex(color.getHex());
}

function expectPlasma(material: THREE.Material, what: string): void {
  expect(isUnlit(material), `${what}: unlit`).toBe(true);
  expect(material.blending, `${what}: additive`).toBe(THREE.AdditiveBlending);
  expect(material.depthTest, `${what}: depth-tested`).toBe(true);
  expect(material.depthWrite, `${what}: writes no depth`).toBe(false);
  expect(material.transparent, `${what}: transparent`).toBe(true);
}

function halo(model: THREE.Object3D): THREE.Object3D {
  const found = model.getObjectByName("halo");
  if (found === undefined) throw new Error("the glow has no part named halo");
  return found;
}

// The model with its halo hidden, for measuring the sphere.
function withoutHalo(model: THREE.Object3D): THREE.Object3D {
  const copy = model.clone();
  const part = copy.getObjectByName("halo");
  part?.removeFromParent();
  return copy;
}

describe("3D-6 Effects: Plasma, its materials are unlit, additive, depth-tested and write no depth", () => {
  it.each([
    [0x9fdcff, 1],
    [0xe8eef5, 0.5],
    [0x8dffa6, 0.25],
    [0x3ddc5a, 0.01],
  ])("the plasma material in %s at opacity %s", (colour, opacity) => {
    const material = effects.plasmaMaterial(colour, opacity);
    expectPlasma(material, hex(colour));
    expect(colourOf(material)).toBe(hex(colour));
    expect(material.opacity).toBeCloseTo(opacity, CLOSE);
  });

  it.each([
    ["a wall blast's sphere", 0.15, 0x9fdcff, 1],
    ["a wall blast's spark", 0.06, 0xe8eef5, 0.4],
    ["a Mazerat explosion's sphere", 1.65, 0x8dffa6, 0.5],
    ["a Mazerat explosion's small sphere", 0.15, 0x3ddc5a, 0.8],
  ])("every material of %s's glow", (what, radius, colour, opacity) => {
    const materials = materialsOf(effects.glowModel(radius, colour, opacity));
    expect(materials.length, what).toBeGreaterThanOrEqual(2);
    for (const material of materials) expectPlasma(material, what);
  });
});

describe("3D-6 Effects: Plasma, each glowing sphere has a halo", () => {
  it.each([0.06, 0.15, 0.4875, 0.6, 1.65, 2])(
    "a sphere of radius %s is that size about its origin, and its halo a disc of twice its radius centred on it",
    (radius) => {
      const model = effects.glowModel(radius, 0x9fdcff, 0.7);
      const sphere = boundsOf(withoutHalo(model));
      expect(sphere.isEmpty(), "the sphere has something drawn").toBe(false);
      for (const [low, high] of [
        [sphere.min.x, sphere.max.x],
        [sphere.min.y, sphere.max.y],
        [sphere.min.z, sphere.max.z],
      ]) {
        expect(high).toBeLessThanOrEqual(radius * (1 + 1e-6));
        expect(high).toBeGreaterThanOrEqual(0.95 * radius);
        expect(low).toBeGreaterThanOrEqual(-radius * (1 + 1e-6));
        expect(low).toBeLessThanOrEqual(-0.95 * radius);
      }
      const disc = boundsOf(halo(model));
      expect(disc.isEmpty(), "the halo has something drawn").toBe(false);
      const size = disc.getSize(new THREE.Vector3());
      const centre = disc.getCenter(new THREE.Vector3());
      // A disc: as wide as its diameter, 4·radius, across its plane, and flat.
      const sides = [size.x, size.y, size.z].sort((a, b) => a - b);
      expect(sides[0], "the halo is flat").toBeLessThan(1e-6);
      expect(sides[1]).toBeGreaterThanOrEqual(0.98 * 4 * radius);
      expect(sides[2]).toBeLessThanOrEqual(4 * radius * (1 + 1e-6));
      expect(centre.length(), "the halo is centred on the sphere").toBeLessThan(
        1e-6,
      );
    },
  );

  it.each([
    [0x9fdcff, 1],
    [0xe8eef5, 0.6],
    [0x8dffa6, 0.3],
    [0x3ddc5a, 0.05],
  ])(
    "the sphere and its halo are in the sphere's colour %s, the halo with the sphere's opacity %s, and no image texture",
    (colour, opacity) => {
      const model = effects.glowModel(0.5, colour, opacity);
      const sphere = materialsOf(withoutHalo(model));
      const disc = materialsOf(halo(model));
      expect(sphere.length).toBeGreaterThan(0);
      expect(disc.length).toBeGreaterThan(0);
      for (const material of [...sphere, ...disc]) {
        expect(colourOf(material)).toBe(hex(colour));
        expect(material.opacity).toBeCloseTo(opacity, CLOSE);
      }
      for (const material of disc) {
        expect(texturesOf(material), "no image texture").toEqual([]);
      }
    },
  );

  it("every sphere of a wall blast and a Mazerat explosion, sparks included, has one of twice its radius", () => {
    const spheres = [
      blast(100, 1, 0).glow,
      ...blast(100, 1, 0).sparks,
      explosion(150).glow,
      ...explosion(150).spheres,
    ];
    expect(spheres).toHaveLength(1 + 6 + 1 + 12);
    for (const s of spheres) {
      const disc = boundsOf(
        halo(effects.glowModel(s.radius, s.colour, s.opacity)),
      ).getSize(new THREE.Vector3());
      expect(Math.max(disc.x, disc.y, disc.z)).toBeGreaterThanOrEqual(
        0.98 * 4 * s.radius,
      );
      expect(Math.max(disc.x, disc.y, disc.z)).toBeLessThanOrEqual(
        4 * s.radius * (1 + 1e-6),
      );
    }
  });
});

describe("3D-6 Effects: Plasma, a halo's opacity falls linearly from the sphere's at its centre to 0 at its edge", () => {
  it.each([
    [1, 1, 0, 1],
    [1, 1, 0.5, 0.75],
    [1, 1, 1, 0.5],
    [1, 1, 1.5, 0.25],
    [1, 1, 2, 0],
    [0.15, 0.8, 0, 0.8],
    [0.15, 0.8, 0.15, 0.4],
    [0.15, 0.8, 0.3, 0],
    [0.6, 0.5, 0.3, 0.375],
    [2, 0.2, 1, 0.15],
  ])(
    "a sphere of radius %s and opacity %s: %s cells from the centre it is %s",
    (radius, opacity, distance, want) => {
      expect(effects.haloOpacity(radius, opacity, distance)).toBeCloseTo(
        want,
        CLOSE,
      );
    },
  );

  it.each([2.0001, 2.5, 4, 100])(
    "it is 0 beyond its edge, %s cells from the centre of a sphere of radius 1",
    (distance) => {
      expect(effects.haloOpacity(1, 1, distance)).toBe(0);
    },
  );

  it("falls by the same amount over each equal step out, from the centre to the edge", () => {
    const radius = 0.4;
    const opacity = 0.9;
    const steps = 20;
    const values = Array.from({ length: steps + 1 }, (_, i) =>
      effects.haloOpacity(radius, opacity, (2 * radius * i) / steps),
    );
    expect(values[0]).toBeCloseTo(opacity, CLOSE);
    expect(values[steps]).toBeCloseTo(0, CLOSE);
    for (let i = 1; i <= steps; i++) {
      expect(values[i - 1] - values[i]).toBeCloseTo(opacity / steps, CLOSE);
    }
  });
});
