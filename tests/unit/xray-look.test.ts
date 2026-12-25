import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ghostModel, mazeratModel, nestModel } from "../../src/render/models";
import { radarSize } from "../../src/render/radar";
// Namespace import, so that a missing export fails these tests one by one.
import * as xray from "../../src/render/xray";

// Spec 3D-10 (X-ray walls: Look, Through walls, Meter), 3D-11 (Tests) and 3D-12.1 WP 15 and
// WP 15f: how
// X-ray looks, from functions in `src/render/xray.ts`. The drawing itself (the walls' fade on
// screen, their solid edges, shots not drawn through walls) is checked in the play check (6.4),
// not here.
//
// - `fadeWalls(opacity, on, elapsedMs)` is the wall surfaces' opacity after `elapsedMs` of frame
//   time from `opacity`, with X-ray on or off: it changes linearly toward 0.25 while X-ray is on
//   and toward 1 while it is off, a whole fade taking 200 ms, and stays at 0.25 or 1 once there.
//   The page calls it once per frame with that frame's elapsed time, from 1 at the page's start.
// - `xrayMeter(energy, width)` is the meter under the radar for energy `energy` (0 to 1), on a
//   radar `width` pixels across: `{ width, height, filled, fill, background, border }`, its size
//   in pixels (as wide as the radar and 8 px tall), the width of its filled part (in proportion
//   to energy), the colour of the filled part (#35e0ff, or #6b7a8f while energy is below 0.1),
//   the colour of the rest (the floor colour #0b0e17) and of its border (#3a5bd9). Colours are
//   lower-case "#rrggbb" strings.
// - `throughWalls(model)` is a new model for drawing a Mazerat, ghost or nest model of
//   `src/render/models.ts` through the walls while X-ray is on: the same shapes in the same
//   places, each in its own palette colour, unlit (`MeshBasicMaterial` or `LineBasicMaterial`),
//   at opacity 0.6 (transparent), and on top of the walls (not depth-tested). It leaves the model
//   it is given as it was. A Mazerat's or ghost's copy has its eyes and mouth as its model has them
//   on that tick (3D-10, from WP 15f): the copy of `mazeratModel(dx, dy, { eyesShut, mouthOpen })`
//   or `ghostModel(dx, dy, { eyesShut })` (tests/unit/models.test.ts) draws them so. On the head of
//   3, 1.8 cells tall, the eyes (#05070d) reach from 0.8 to 1.24 cells above the floor, the glints
//   (#b8ffc8) from 0.88 to 1, and the mouth (#05070d) from 0.64 down to 0.32 shut or 0.2 open, with
//   the lower teeth (#e8eef5) down to 0.32 or 0.2.

const DIGITS = 9; // digits for toBeCloseTo

describe("3D-10 Look: wall surfaces fade linearly to opacity 0.25 over 200 ms while X-ray is on", () => {
  it.each([
    [0, 1],
    [50, 0.8125],
    [100, 0.625],
    [150, 0.4375],
    [200, 0.25],
  ])("is at %s ms of a fade from opaque %s", (ms, opacity) => {
    expect(xray.fadeWalls(1, true, ms)).toBeCloseTo(opacity, DIGITS);
  });

  it("stays at 0.25 after 200 ms", () => {
    expect(xray.fadeWalls(1, true, 250)).toBeCloseTo(0.25, DIGITS);
    expect(xray.fadeWalls(1, true, 10_000)).toBeCloseTo(0.25, DIGITS);
    expect(xray.fadeWalls(0.25, true, 16)).toBeCloseTo(0.25, DIGITS);
  });

  it("gives the same opacity frame by frame as in one step", () => {
    let opacity = 1;
    for (let frame = 0; frame < 12; frame++) {
      opacity = xray.fadeWalls(opacity, true, 16);
    }
    expect(opacity).toBeCloseTo(1 - (0.75 * 192) / 200, DIGITS);
    for (let frame = 0; frame < 10; frame++) {
      opacity = xray.fadeWalls(opacity, true, 16);
    }
    expect(opacity).toBeCloseTo(0.25, DIGITS);
  });

  it("goes on from where it is when X-ray turns on mid-way back", () => {
    expect(xray.fadeWalls(0.625, true, 100)).toBeCloseTo(0.25, DIGITS);
    expect(xray.fadeWalls(0.625, true, 0)).toBeCloseTo(0.625, DIGITS);
  });
});

describe("3D-10 Look: wall surfaces fade back to opaque over 200 ms when X-ray ends", () => {
  it.each([
    [0, 0.25],
    [50, 0.4375],
    [100, 0.625],
    [150, 0.8125],
    [200, 1],
  ])("is at %s ms of a fade back from 0.25 %s", (ms, opacity) => {
    expect(xray.fadeWalls(0.25, false, ms)).toBeCloseTo(opacity, DIGITS);
  });

  it("stays opaque after 200 ms, and with X-ray off from the start", () => {
    expect(xray.fadeWalls(0.25, false, 1000)).toBeCloseTo(1, DIGITS);
    expect(xray.fadeWalls(1, false, 16)).toBeCloseTo(1, DIGITS);
    expect(xray.fadeWalls(1, false, 10_000)).toBeCloseTo(1, DIGITS);
  });

  it("turns around mid-fade with no jump, and is opaque again within 200 ms", () => {
    const half = xray.fadeWalls(1, true, 100);
    expect(xray.fadeWalls(half, false, 0)).toBeCloseTo(half, DIGITS);
    const next = xray.fadeWalls(half, false, 16);
    expect(next).toBeGreaterThan(half);
    expect(next - half).toBeLessThanOrEqual((0.75 * 16) / 200 + 1e-9);
    expect(xray.fadeWalls(half, false, 200)).toBeCloseTo(1, DIGITS);
  });

  it("never leaves 0.25 to 1", () => {
    let opacity = 1;
    for (let frame = 0; frame < 500; frame++) {
      opacity = xray.fadeWalls(opacity, frame % 37 < 20, (frame % 7) * 9);
      expect(opacity).toBeGreaterThanOrEqual(0.25 - 1e-9);
      expect(opacity).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});

describe("3D-10 Meter: a bar under the radar, as wide as the radar and 8 px tall", () => {
  it("is as wide as the radar and 8 px tall, with a #3a5bd9 border over the floor colour", () => {
    const meter = xray.xrayMeter(1, 160);
    expect(meter.width).toBe(160);
    expect(meter.height).toBe(8);
    expect(meter.border).toBe("#3a5bd9");
    expect(meter.background).toBe("#0b0e17");
  });

  it("is as wide as the radar of the viewport's height (3D-9: 20% of it, rounded down)", () => {
    for (const viewport of [600, 720, 901, 1080]) {
      const { diameter } = radarSize(viewport);
      expect(xray.xrayMeter(0.5, diameter).width).toBe(diameter);
    }
  });

  it.each([
    [1, 160],
    [0.75, 120],
    [0.5, 80],
    [0.25, 40],
    [0.1, 16],
    [0.05, 8],
    [0, 0],
  ])("at energy %s is filled %s px of 160", (energy, filled) => {
    expect(xray.xrayMeter(energy, 160).filled).toBeCloseTo(filled, DIGITS);
  });

  it.each([1, 0.5, 0.1001, 0.1])("is filled #35e0ff at energy %s", (energy) => {
    expect(xray.xrayMeter(energy, 160).fill).toBe("#35e0ff");
  });

  it.each([0.0999, 0.05, 0.001, 0])(
    "is filled #6b7a8f while energy is below 0.1: %s",
    (energy) => {
      expect(xray.xrayMeter(energy, 160).fill).toBe("#6b7a8f");
    },
  );

  it("keeps its border and background colours at every energy", () => {
    for (const energy of [0, 0.05, 0.1, 0.5, 1]) {
      const meter = xray.xrayMeter(energy, 144);
      expect(meter.border).toBe("#3a5bd9");
      expect(meter.background).toBe("#0b0e17");
      expect(meter.width).toBe(144);
      expect(meter.height).toBe(8);
    }
  });
});

// The visible meshes and lines of `model` with their materials, one entry per material used.
interface Drawn {
  readonly material: THREE.Material;
  readonly colour: number | undefined;
}

function drawnOf(model: THREE.Object3D): Drawn[] {
  const drawn: Drawn[] = [];
  model.traverseVisible((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) {
      return;
    }
    const materials = (
      Array.isArray(object.material) ? object.material : [object.material]
    ) as THREE.Material[];
    for (const material of materials) {
      const colour = (material as THREE.Material & { color?: THREE.Color })
        .color;
      drawn.push({ material, colour: colour?.getHex() });
    }
  });
  return drawn;
}

// The colours of `model`'s visible parts, each once.
function coloursOf(model: THREE.Object3D): number[] {
  const colours = drawnOf(model).flatMap((d) =>
    d.colour === undefined ? [] : [d.colour],
  );
  return [...new Set(colours)].sort((a, b) => a - b);
}

function boundsOf(model: THREE.Object3D): THREE.Box3 {
  model.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(model, true);
}

const FIGURES: readonly [string, () => THREE.Object3D][] = [
  ["a Mazerat going right", () => mazeratModel(1, 0)],
  ["a Mazerat going down-left", () => mazeratModel(-1, 1)],
  ["a ghost going up", () => ghostModel(0, -1)],
  ["a nest with no hits", () => nestModel(0)],
  ["a nest with 17 hits", () => nestModel(17)],
];

describe("3D-10 Through walls: Mazerats, ghosts and nests drawn unlit at opacity 0.6 on top of the walls", () => {
  it.each(FIGURES)("draws %s unlit, at opacity 0.6", (_name, make) => {
    const drawn = drawnOf(xray.throughWalls(make()));
    expect(drawn.length).toBeGreaterThan(0);
    for (const { material } of drawn) {
      expect(
        material instanceof THREE.MeshBasicMaterial ||
          material instanceof THREE.LineBasicMaterial,
      ).toBe(true);
      expect(material.transparent).toBe(true);
      expect(material.opacity).toBeCloseTo(0.6, DIGITS);
    }
  });

  it.each(FIGURES)(
    "draws %s on top of the walls, not depth-tested",
    (_name, make) => {
      for (const { material } of drawnOf(xray.throughWalls(make()))) {
        expect(material.depthTest).toBe(false);
      }
    },
  );

  it.each(FIGURES)("draws %s in its own palette colours", (_name, make) => {
    expect(coloursOf(xray.throughWalls(make()))).toEqual(coloursOf(make()));
  });

  it.each(FIGURES)(
    "draws %s in the same place and size as its model",
    (_name, make) => {
      const through = boundsOf(xray.throughWalls(make()));
      const model = boundsOf(make());
      expect(through.min.distanceTo(model.min)).toBeCloseTo(0, 6);
      expect(through.max.distanceTo(model.max)).toBeCloseTo(0, 6);
    },
  );

  it("draws a ghost at opacity 0.6 too, not at 0.6 of its own 0.6", () => {
    for (const { material } of drawnOf(xray.throughWalls(ghostModel(1, 1)))) {
      expect(material.opacity).toBeCloseTo(0.6, DIGITS);
    }
  });

  it.each(FIGURES)(
    "leaves %s's own model lit and depth-tested as it was",
    (_name, make) => {
      const model = make();
      const looks = () =>
        drawnOf(model).map(({ material, colour }) => ({
          type: material.type,
          opacity: material.opacity,
          transparent: material.transparent,
          depthTest: material.depthTest,
          colour,
        }));
      const before = looks();
      xray.throughWalls(model);
      expect(looks()).toEqual(before);
      expect(before.some((b) => b.type === "MeshLambertMaterial")).toBe(true);
    },
  );
});

// The vertices in world space of the visible meshes of `model` drawn in `colour`.
function pointsIn(model: THREE.Object3D, colour: number): THREE.Vector3[] {
  model.updateMatrixWorld(true);
  const points: THREE.Vector3[] = [];
  model.traverseVisible((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const material = object.material as THREE.Material & {
      color?: THREE.Color;
    };
    if (!material.visible || material.color?.getHex() !== colour) return;
    const position = (object.geometry as THREE.BufferGeometry).getAttribute(
      "position",
    );
    for (let i = 0; i < position.count; i++) {
      points.push(
        new THREE.Vector3()
          .fromBufferAttribute(position, i)
          .applyMatrix4(object.matrixWorld),
      );
    }
  });
  return points;
}

const DARK = 0x05070d;
const GLINT = 0xb8ffc8;
const TEETH = 0xe8eef5;

// How the face of `model` is drawn, from the heights of its parts.
function faceOf(model: THREE.Object3D): {
  eyes: boolean;
  glints: boolean;
  mouthBottom: number;
  teethBottom: number;
} {
  const dark = pointsIn(model, DARK).map((p) => p.y);
  return {
    eyes: dark.some((y) => y > 0.7),
    glints: pointsIn(model, GLINT).length > 0,
    mouthBottom: Math.min(...dark),
    teethBottom: Math.min(...pointsIn(model, TEETH).map((p) => p.y)),
  };
}

const SHUT_BOTTOM = 0.32;
const OPEN_BOTTOM = 0.2;

describe("3D-10 Through walls: each copy with its figure's eyes and mouth as they are drawn on that tick", () => {
  const MAZERATS: readonly [string, number, number][] = [
    ["right", 1, 0],
    ["down-left", -1, 1],
    ["up", 0, -1],
  ];

  it.each(MAZERATS)(
    "a Mazerat going %s with its eyes shut and its mouth open is drawn so through the walls",
    (_name, dx, dy) => {
      const face = faceOf(
        xray.throughWalls(
          mazeratModel(dx, dy, { eyesShut: true, mouthOpen: true }),
        ),
      );
      expect(face.eyes, "eyes").toBe(false);
      expect(face.glints, "glints").toBe(false);
      expect(face.mouthBottom, "the mouth's bottom edge").toBeCloseTo(
        OPEN_BOTTOM,
        6,
      );
      expect(face.teethBottom, "the lower teeth").toBeCloseTo(OPEN_BOTTOM, 6);
    },
  );

  it.each(MAZERATS)(
    "a Mazerat going %s with its eyes open and its mouth shut is drawn so through the walls",
    (_name, dx, dy) => {
      const face = faceOf(
        xray.throughWalls(
          mazeratModel(dx, dy, { eyesShut: false, mouthOpen: false }),
        ),
      );
      expect(face.eyes, "eyes").toBe(true);
      expect(face.glints, "glints").toBe(true);
      expect(face.mouthBottom, "the mouth's bottom edge").toBeCloseTo(
        SHUT_BOTTOM,
        6,
      );
      expect(face.teethBottom, "the lower teeth").toBeCloseTo(SHUT_BOTTOM, 6);
    },
  );

  it.each(MAZERATS)(
    "a Mazerat going %s with its eyes shut and its mouth shut, or open eyes and an open mouth, is drawn so",
    (_name, dx, dy) => {
      const shut = faceOf(
        xray.throughWalls(
          mazeratModel(dx, dy, { eyesShut: true, mouthOpen: false }),
        ),
      );
      expect(shut.eyes).toBe(false);
      expect(shut.glints).toBe(false);
      expect(shut.mouthBottom).toBeCloseTo(SHUT_BOTTOM, 6);
      const open = faceOf(
        xray.throughWalls(
          mazeratModel(dx, dy, { eyesShut: false, mouthOpen: true }),
        ),
      );
      expect(open.eyes).toBe(true);
      expect(open.glints).toBe(true);
      expect(open.mouthBottom).toBeCloseTo(OPEN_BOTTOM, 6);
    },
  );

  it("a ghost with its eyes shut is drawn so through the walls, and with them open too", () => {
    const shut = faceOf(
      xray.throughWalls(ghostModel(0, -1, { eyesShut: true })),
    );
    expect(shut.eyes).toBe(false);
    expect(shut.glints).toBe(false);
    expect(shut.mouthBottom).toBeCloseTo(SHUT_BOTTOM, 6);
    const open = faceOf(
      xray.throughWalls(ghostModel(0, -1, { eyesShut: false })),
    );
    expect(open.eyes).toBe(true);
    expect(open.glints).toBe(true);
  });

  it("the copy's face is the model's, and the model's own face is left as it was", () => {
    const model = mazeratModel(1, 0, { eyesShut: true, mouthOpen: true });
    const before = faceOf(model);
    expect(before.eyes, "guard: the model's eyes are shut").toBe(false);
    expect(before.mouthBottom, "guard: its mouth is open").toBeCloseTo(
      OPEN_BOTTOM,
      6,
    );
    const copy = faceOf(xray.throughWalls(model));
    expect(copy).toEqual(before);
    expect(faceOf(model)).toEqual(before);
  });
});
