import { describe, expect, it } from "vitest";
import { createGrid, type Grid, type Point } from "../../src/core/grid";
import { createGame, type GameState } from "../../src/core/state";
import type { Vermazer } from "../../src/core/vermazer";
// Namespace import, so that a missing export fails these tests one by one.
import * as effects from "../../src/render/effects";
import { cameraView, type CameraView } from "../../src/render/view";

// Spec 3D-6 (Camera; Figures: Vermazer; Effects: Death and respawn view), 3 (design principles 5
// and 6), 3D-10 (Look), 3D-12 (Interim behaviour: until WP 15d and until WP 15f), 3D-14 (Dec 23
// and Dec 25, 2026) and 3D-12.1 WP 15d and WP 15f: the death and respawn view, which replaces
// WP 13's cover, from pure functions
// in `src/render/effects.ts`. The drawing itself (the model cut into its cubes, the field of view,
// the walls' solid edges) is checked in the play check (6.4), not here; the model is tested in
// tests/unit/vermazer-model.test.ts.
//
// Places are on the map in cells, x toward increasing columns, y toward increasing rows (the
// core's axes), with heights in cells above the floor. Places may be given in any copy of the
// maze (wrap-around, 2.1), so they are compared modulo its size. Headings are in degrees as the
// core's (3D-3).
//
// - `nextDeathView(view, before, after, time, random)` is the page's death and respawn view after
//   a frame drawn at frame time `time`, given the view before it (`undefined` for none), the game
//   states before and after the ticks run for that frame (the same state when no tick ran, as
//   while paused), or `undefined` for both while no game is shown (the splash), and a source of
//   random numbers from 0 (included) to 1 (excluded) for the cubes' start times, never the game's
//   PRNG (3, design principle 5): a dissolve's start s is 800·random() ms and a build-up's
//   500·random() ms. The tests give it constant sources, so that every cube gets the same start,
//   or a varying one where only that the starts differ matters.
//   - A death is a frame whose ticks hold one: the Vermazer loses a life (2.2: every death costs
//     one, `lives` going down; it goes out of play, `respawn` 120). A respawn is a frame on which
//     it comes back (`respawn` from above 0 to 0). If a frame's ticks hold a respawn and then a
//     death (`respawn` above 0 before and after, a life lost), the view treats only the death.
//   - Time 0 of a death or respawn is that frame's time. Out of play, the core keeps the Vermazer
//     where it died, at its heading after that tick's turn (3D-3), so `after.vermazer` is its
//     place and heading after the tick it died on.
//   - A frame whose `before` is a new game's or campaign level's state before its first tick
//     (`ticks` 0, from `createGame`) drops the view the page had, and with no game there is none:
//     a game starts in first person.
// - `deathFrame(view, firstPerson, time)` is what that view draws on a frame at frame time `time`,
//   `firstPerson` being the first-person camera of 3D-6 for that frame, the Vermazer's drawn
//   centre and heading: `cameraView(previous, current, alpha, pendingTurn)` in
//   `src/render/view.ts`. It returns
//   `{ camera, target, firstPerson, model, cubes }`:
//   - `camera`, `{ x, y, height }`, where the camera is, and `target`, `{ x, y, height }`, the
//     point it looks at: in first person at the Vermazer's drawn centre 2 cells high, looking at
//     the point 12 cells ahead along the heading, 2 cells above the floor.
//   - `firstPerson`, whether the camera is in first person: false from a death's frame until the
//     glide back has ended.
//   - `model`, `{ x, y, heading }`, the centre on the map and the heading of the Vermazer's model
//     (3D-6, Figures: drawn at its position and heading interpolated as the camera's are). The
//     segment from the camera to it, projected on the floor, is the line walls turn see-through
//     along.
//   - `cubes`, the model's cubes drawn on this frame, each `{ across, along, height, scale,
//     opacity }`: its centre in the model's frame, `across` from the model's centre to its right
//     (the heading plus 90°), `along` from its centre along the heading, and `height` above the
//     floor, and its scale (about its own centre) and opacity. The model is 4 cells across, 1
//     deep and 3 tall, so its 8 x 2 x 6 cubes of 0.5 cells are centred at across ±0.25, ±0.75,
//     ±1.25, ±1.75, along ±0.25 and height 0.25, 0.75 ... 2.75. A cube that holds no part of the
//     model is never drawn: the sprite's triangles leave its two bottom outer corners empty (below
//     0.5 cells over the floor nothing is farther than 1.5 cells across from its centre), so 92
//     cubes hold part of it. The whole model is all 92 at scale 1 and opacity 1. None is drawn in
//     first person, and none while the camera is inside the model's box (4 x 1 x 3 cells, turned
//     with it).
// - `dissolveCube(ms, start)` and `buildUpCube(ms, start)`: a cube's `{ scale, opacity }` `ms`
//   after the dissolve or build-up began, for a cube whose start is `start`, or undefined when it
//   is not drawn.
// - `wallsBetween(maze, from, to)`: the wall cells whose nearest point on the map is within 3
//   cells of the segment from `from` (the camera) to `to` (the model's centre), both on the floor,
//   with wrap-around, the short way: each the top-left corner of a cell, in any copy of the maze.
// - `fadeSeeThrough(fades, near, elapsedMs)`: the opacities of the walls turned see-through after
//   a frame, `elapsedMs` after the one before, from those after it (`[]` at first), each
//   `{ x, y, opacity }` for a wall cell whose opacity is below 1, and the cells `near` the line on
//   this frame (from `wallsBetween`, `[]` in first person). Each near cell fades linearly toward
//   0.25 and every other back toward 1, a whole fade taking 200 ms, as X-ray draws walls (3D-10,
//   Look); a cell not listed is opaque.
//
// The times are those of WP 15f, twice those of WP 15d (3D-14, Dec 25, 2026): the glide out over
// 1,200 ms, the dissolve over 1,200 ms (each cube's start from 0 to 800 ms, then 400 ms to go),
// the build-up over 800 ms (each cube's start from 0 to 500 ms, then 300 ms to grow) and the glide
// back over 600 ms. The walls' fade keeps its 200 ms, as X-ray shares it.
// 6.3 rule 2, WP 15f: these tests checked the times of WP 15d: 600, 600 (starts to 400, 200 ms
// each), 400 (starts to 250, 150 ms each) and 300 ms.

const W = 256; // the maze's size, 2.10
const H = 240;
const NEAR = 1e-7; // places, in cells
const DIGITS = 9; // digits for toBeCloseTo

// Spec 3D-6, Death and respawn view.
const GLIDE_OUT = 1_200;
const BUILD_UP = 800;
const GLIDE_BACK = 600;

type DeathView = ReturnType<typeof effects.nextDeathView>;
type Frame = ReturnType<typeof effects.deathFrame>;

interface Place3 {
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

interface Place {
  readonly camera: Place3;
  readonly target: Place3;
}

// 1 − (1 − t)², the glides' easing.
function ease(t: number): number {
  return 1 - (1 - t) ** 2;
}

function unit(heading: number): [number, number] {
  const r = (heading * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r)];
}

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The distance between a and b on an axis that wraps after `size`, the short way round.
function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

function centreOf(vermazer: Vermazer): Point {
  return { x: vermazer.x + 2, y: vermazer.y + 2 };
}

// The first-person camera of a Vermazer drawn at `vermazer`, as cameraView gives it.
function drawnAt(vermazer: Vermazer): CameraView {
  return {
    x: vermazer.x + 2,
    y: vermazer.y + 2,
    height: 2,
    heading: vermazer.heading,
  };
}

// In first person: at the centre, 2 cells high, looking 12 cells ahead, 2 cells high.
function firstPersonPlace(centre: Point, heading: number): Place {
  const [dx, dy] = unit(heading);
  return {
    camera: { x: centre.x, y: centre.y, height: 2 },
    target: { x: centre.x + 12 * dx, y: centre.y + 12 * dy, height: 2 },
  };
}

// Out of first person: 6 cells behind the centre, opposite the heading, 8 cells above the floor,
// looking at the model's centre, 1.5 cells above the floor.
function outPlace(centre: Point, heading: number): Place {
  const [dx, dy] = unit(heading);
  return {
    camera: { x: centre.x - 6 * dx, y: centre.y - 6 * dy, height: 8 },
    target: { x: centre.x, y: centre.y, height: 1.5 },
  };
}

function lerp(a: Place3, b: Place3, e: number): Place3 {
  return {
    x: a.x + e * (b.x - a.x),
    y: a.y + e * (b.y - a.y),
    height: a.height + e * (b.height - a.height),
  };
}

// Both the camera and the point it looks at, `e` of the way from `a` to `b`.
function between(a: Place, b: Place, e: number): Place {
  return {
    camera: lerp(a.camera, b.camera, e),
    target: lerp(a.target, b.target, e),
  };
}

function expectPlace(frame: Frame, want: Place, label = ""): void {
  for (const key of ["camera", "target"] as const) {
    const [got, at] = [frame[key], want[key]];
    const where = `${label} ${key} (${got.x}, ${got.y}, ${got.height}), expected (${at.x}, ${at.y}, ${at.height})`;
    expect(apart(got.x, at.x, W), where).toBeLessThan(NEAR);
    expect(apart(got.y, at.y, H), where).toBeLessThan(NEAR);
    expect(Math.abs(got.height - at.height), where).toBeLessThan(NEAR);
  }
}

function expectModelAt(frame: Frame, centre: Point, heading: number): void {
  const { model } = frame;
  expect(apart(model.x, centre.x, W), `model x ${model.x}`).toBeLessThan(NEAR);
  expect(apart(model.y, centre.y, H), `model y ${model.y}`).toBeLessThan(NEAR);
  expect(
    apart(model.heading, heading, 360),
    `model heading ${model.heading}`,
  ).toBeLessThan(NEAR);
}

// The 92 cubes that hold part of the model, by their centres in its frame.
function cubeKey(across: number, along: number, height: number): string {
  return [across, along, height].map((n) => n.toFixed(3)).join(" ");
}

const ACROSS = [-1.75, -1.25, -0.75, -0.25, 0.25, 0.75, 1.25, 1.75];
const ALONG = [-0.25, 0.25];
const HEIGHTS = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75];
const MODEL_CUBES = ACROSS.flatMap((across) =>
  ALONG.flatMap((along) =>
    HEIGHTS.filter(
      (height) => !(height === 0.25 && Math.abs(across) === 1.75),
    ).map((height) => cubeKey(across, along, height)),
  ),
).sort();

function keysOf(frame: Frame): string[] {
  return frame.cubes
    .map(({ across, along, height }) => cubeKey(across, along, height))
    .sort();
}

// Expects all 92 cubes drawn, each at `scale` and `opacity`.
function expectCubes(frame: Frame, scale: number, opacity = scale): void {
  expect(keysOf(frame)).toEqual(MODEL_CUBES);
  for (const cube of frame.cubes) {
    expect(cube.scale).toBeCloseTo(scale, DIGITS);
    expect(cube.opacity).toBeCloseTo(opacity, DIGITS);
  }
}

// Game states: a game `ticks` ticks in, with the Vermazer at `vermazer`, in play or out of play
// `respawn` ticks before it comes back. Each death costs a life (2.2).
const GAME = createGame(1, "A1");
const LIVES = 4;

function playing(ticks: number, vermazer: Vermazer, lives = LIVES): GameState {
  return { ...GAME, ticks, respawn: 0, lives, vermazer };
}

function outOfPlay(
  ticks: number,
  vermazer: Vermazer,
  respawn = 120,
  lives = LIVES - 1,
): GameState {
  return { ...GAME, ticks, respawn, lives, vermazer };
}

function always(value: number): () => number {
  return () => value;
}

// A varying source of random numbers from 0 to 1, the same on every run.
function varying(): () => number {
  let s = 12_345;
  return () => {
    s = (s * 16_807) % 2_147_483_647;
    return (s - 1) / 2_147_483_646;
  };
}

const T = 10_000; // the frame time of a death's frame
const R = T + 2_000; // of the respawn's, 120 ticks later
const DIED: Vermazer = { x: 100.25, y: 60.5, heading: 30 };
// Spec 2.10: a block's start position, in whole cells.
const SPAWN: Vermazer = { x: 46, y: 21, heading: 90 };

// The view after a death on the frame at `time`, the Vermazer having `lives` lives before it.
function die(
  view: DeathView,
  time: number,
  at: Vermazer = DIED,
  random = always(0.5),
  lives = LIVES,
): DeathView {
  return effects.nextDeathView(
    view,
    playing(500, at, lives),
    outOfPlay(501, at, 120, lives - 1),
    time,
    random,
  );
}

// The view after the respawn at `at` on the frame at `time`, after the death at DIED.
function respawn(
  view: DeathView,
  time: number,
  at: Vermazer = SPAWN,
  random = always(0.5),
): DeathView {
  return effects.nextDeathView(
    view,
    outOfPlay(620, DIED, 1, LIVES - 1),
    playing(621, at, LIVES - 1),
    time,
    random,
  );
}

function expectFirstPerson(frame: Frame, drawn: CameraView): void {
  expectPlace(frame, firstPersonPlace(drawn, drawn.heading), "first person");
  expect(frame.firstPerson).toBe(true);
  expect(frame.cubes).toEqual([]);
}

describe("3D-6 Camera: first person while there is no death and respawn view", () => {
  it.each([0, 30, 90, 180, 225, 359.5])(
    "with no view, at heading %s, it is at the drawn centre 2 cells high, looking 12 cells ahead",
    (heading) => {
      const drawn = { x: 40.25, y: 70.5, height: 2, heading };
      expectFirstPerson(effects.deathFrame(undefined, drawn, T), drawn);
    },
  );

  it("frames in play with no death start no view", () => {
    let view: DeathView = undefined;
    const at = { ...SPAWN };
    view = effects.nextDeathView(
      view,
      playing(10, at),
      playing(12, at),
      T,
      always(0.5),
    );
    view = effects.nextDeathView(
      view,
      playing(12, at),
      playing(13, { ...at, x: at.x + 1 / 3 }),
      T + 17,
      always(0.5),
    );
    const drawn = drawnAt({ ...at, x: at.x + 1 / 3 });
    for (const ms of [17, 100, 1_000]) {
      expectFirstPerson(effects.deathFrame(view, drawn, T + ms), drawn);
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Out: the camera glides out over 1,200 ms", () => {
  const HEADINGS = [0, 30, 90, 180, 225, 300];

  it.each([0, 120, 300, 600, 900, 1_080, 1_199, 1_200])(
    "%s ms after the death it is eased 1 − (1 − t)² of the way from first person to 6 behind and 8 up, at every heading",
    (ms) => {
      for (const heading of HEADINGS) {
        const at = { ...DIED, heading };
        const view = die(undefined, T, at);
        const frame = effects.deathFrame(view, drawnAt(at), T + ms);
        const centre = centreOf(at);
        expectPlace(
          frame,
          between(
            firstPersonPlace(centre, heading),
            outPlace(centre, heading),
            ease(ms / GLIDE_OUT),
          ),
          `heading ${heading}`,
        );
      }
    },
  );

  it("starts in first person, at the centre looking 12 cells ahead, and ends 6 cells behind and 8 up, looking at the model's centre", () => {
    const at = { x: 100, y: 60, heading: 0 };
    const view = die(undefined, T, at);
    const start = effects.deathFrame(view, drawnAt(at), T);
    expect(start.camera.x).toBeCloseTo(102, DIGITS);
    expect(start.camera.y).toBeCloseTo(62, DIGITS);
    expect(start.camera.height).toBeCloseTo(2, DIGITS);
    expect(start.target.x).toBeCloseTo(114, DIGITS);
    expect(start.target.height).toBeCloseTo(2, DIGITS);
    const end = effects.deathFrame(view, drawnAt(at), T + 1_200);
    expect(end.camera.x).toBeCloseTo(96, DIGITS);
    expect(end.camera.y).toBeCloseTo(62, DIGITS);
    expect(end.camera.height).toBeCloseTo(8, DIGITS);
    expect(end.target.x).toBeCloseTo(102, DIGITS);
    expect(end.target.y).toBeCloseTo(62, DIGITS);
    expect(end.target.height).toBeCloseTo(1.5, DIGITS);
  });

  it("is three quarters of the way there at half its time, eased", () => {
    const at = { x: 100, y: 60, heading: 0 };
    const frame = effects.deathFrame(
      die(undefined, T, at),
      drawnAt(at),
      T + 600,
    );
    expect(frame.camera.x).toBeCloseTo(102 - 4.5, DIGITS);
    expect(frame.camera.height).toBeCloseTo(2 + 4.5, DIGITS);
    expect(frame.target.x).toBeCloseTo(114 - 9, DIGITS);
    expect(frame.target.height).toBeCloseTo(2 - 0.375, DIGITS);
  });

  it("glides from the Vermazer's centre and heading after the tick it died on, not from a place between the last two ticks", () => {
    // The frame's ticks end on the death tick: cameraView interpolates from the tick before.
    const before = playing(500, { x: DIED.x - 1 / 3, y: DIED.y, heading: 27 });
    const after = outOfPlay(501, DIED);
    const view = effects.nextDeathView(
      undefined,
      before,
      after,
      T,
      always(0.5),
    );
    const drawn = cameraView(before, after, 0.5, 5);
    const centre = centreOf(DIED);
    expectPlace(
      effects.deathFrame(view, drawn, T),
      firstPersonPlace(centre, DIED.heading),
    );
    expectPlace(
      effects.deathFrame(view, drawn, T + 1_200),
      outPlace(centre, DIED.heading),
    );
  });

  it("is still gliding just before 1,200 ms, not yet there", () => {
    const at = { x: 100, y: 60, heading: 0 };
    const view = die(undefined, T, at);
    // At 1,100 ms, t = 11/12: eased 1 - (1/12)², short of 6 behind by 6/144 of a cell.
    const frame = effects.deathFrame(view, drawnAt(at), T + 1_100);
    expect(frame.camera.x).toBeCloseTo(96 + 6 / 144, DIGITS);
    expect(frame.camera.height).toBeCloseTo(8 - 6 / 144, DIGITS);
  });

  it("is out of first person from the death's frame on", () => {
    const view = die(undefined, T);
    for (const ms of [0, 20, 600, 1_200, 1_900]) {
      expect(effects.deathFrame(view, drawnAt(DIED), T + ms).firstPerson).toBe(
        false,
      );
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Out: the camera stays there while the Vermazer is out of play", () => {
  const centre = centreOf(DIED);
  const there = outPlace(centre, DIED.heading);

  it("through later frames with ticks and while paused, with no ticks run", () => {
    let view = die(undefined, T);
    const out = outOfPlay(540, DIED, 81);
    view = effects.nextDeathView(
      view,
      outOfPlay(501, DIED),
      out,
      T + 1_300,
      always(0.5),
    );
    view = effects.nextDeathView(view, out, out, T + 1_600, always(0.5));
    view = effects.nextDeathView(view, out, out, T + 1_900, always(0.5));
    for (const ms of [1_200, 1_300, 1_600, 1_900, 1_999]) {
      expectPlace(
        effects.deathFrame(view, drawnAt(DIED), T + ms),
        there,
        `${ms} ms`,
      );
    }
  });

  it("at its heading after the tick it died on, whatever mouse turn is pending (3D-3: turns are ignored out of play)", () => {
    const view = die(undefined, T);
    const turned = { ...drawnAt(DIED), heading: DIED.heading + 40 };
    const frame = effects.deathFrame(view, turned, T + 1_500);
    expectPlace(frame, there);
    expectModelAt(frame, centre, DIED.heading);
  });

  it("at the Vermazer's heading after that tick's turn", () => {
    // Spec 3D-3: a turn is made on the tick the Vermazer dies; the core keeps it.
    const turned = { ...DIED, heading: 45 };
    const view = effects.nextDeathView(
      undefined,
      playing(500, { ...DIED, heading: 42 }),
      outOfPlay(501, turned),
      T,
      always(0.5),
    );
    expectPlace(
      effects.deathFrame(view, drawnAt(turned), T + 1_200),
      outPlace(centre, 45),
    );
  });

  it("through the game over after the last life", () => {
    let view = die(undefined, T, DIED, always(0.5), 1);
    view = effects.nextDeathView(
      view,
      outOfPlay(619, DIED, 2, 0),
      { ...outOfPlay(620, DIED, 1, 0), gameOver: true },
      T + 2_000,
      always(0.5),
    );
    for (const ms of [2_000, 2_500, 3_000]) {
      const frame = effects.deathFrame(view, drawnAt(DIED), T + ms);
      expectPlace(frame, there);
      expect(frame.firstPerson).toBe(false);
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Out: across a maze edge the glide goes the short way", () => {
  const EDGES: readonly [name: string, at: Vermazer][] = [
    ["at the west edge, facing east", { x: 0.5, y: 100, heading: 0 }],
    ["at the east edge, facing west", { x: 253.5, y: 100, heading: 180 }],
    ["at the north edge, facing south", { x: 100, y: 0.25, heading: 90 }],
    ["at the south edge, facing north", { x: 100, y: 237.5, heading: 270 }],
    ["at a corner, facing north-east", { x: 254, y: 0.5, heading: 315 }],
  ];

  it.each(EDGES)("%s", (_, at) => {
    const view = die(undefined, T, at);
    const centre = centreOf(at);
    for (const ms of [0, 200, 300, 600, 900, 1_200, 1_900]) {
      expectPlace(
        effects.deathFrame(view, drawnAt(at), T + ms),
        between(
          firstPersonPlace(centre, at.heading),
          outPlace(centre, at.heading),
          ease(Math.min(1, ms / GLIDE_OUT)),
        ),
        `${ms} ms`,
      );
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Dissolve: each cube's scale and opacity by time", () => {
  it.each([0, 200, 500, 800])(
    "a cube starting at %s ms is whole before its start, shrinks and fades linearly over 400 ms, then is gone",
    (s) => {
      for (const ms of [0, s / 2, s - 1, s].filter((ms) => ms >= 0)) {
        const look = effects.dissolveCube(ms, s);
        expect(look, `${ms} ms`).toBeDefined();
        expect(look?.scale, `${ms} ms`).toBeCloseTo(1, DIGITS);
        expect(look?.opacity, `${ms} ms`).toBeCloseTo(1, DIGITS);
      }
      for (const [after, value] of [
        [40, 0.9],
        [100, 0.75],
        [200, 0.5],
        [300, 0.25],
        [398, 0.005],
      ]) {
        const look = effects.dissolveCube(s + after, s);
        expect(look?.scale, `${after} ms after its start`).toBeCloseTo(
          value,
          DIGITS,
        );
        expect(look?.opacity, `${after} ms after its start`).toBeCloseTo(
          value,
          DIGITS,
        );
      }
      for (const after of [400, 400.5, 600, 5_000]) {
        expect(effects.dissolveCube(s + after, s)).toBeUndefined();
      }
    },
  );

  it("is over by 1,200 ms for every start from 0 to 800 ms", () => {
    for (let s = 0; s <= 800; s += 25) {
      expect(effects.dissolveCube(1_200, s), `start ${s}`).toBeUndefined();
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Respawn: each cube's scale and opacity by time in the build-up", () => {
  it.each([0, 100, 250, 500])(
    "a cube starting at %s ms is not drawn before its start, grows and fades in linearly over 300 ms, then is whole",
    (s) => {
      for (const ms of [s / 2, s - 1].filter((ms) => ms >= 0 && ms < s)) {
        expect(effects.buildUpCube(ms, s), `${ms} ms`).toBeUndefined();
      }
      for (const [after, value] of [
        [30, 0.1],
        [150, 0.5],
        [240, 0.8],
        [299, 299 / 300],
      ]) {
        const look = effects.buildUpCube(s + after, s);
        expect(look?.scale, `${after} ms after its start`).toBeCloseTo(
          value,
          DIGITS,
        );
        expect(look?.opacity, `${after} ms after its start`).toBeCloseTo(
          value,
          DIGITS,
        );
      }
      for (const after of [300, 301, 800, 5_000]) {
        const look = effects.buildUpCube(s + after, s);
        expect(look?.scale, `${after} ms after its start`).toBeCloseTo(
          1,
          DIGITS,
        );
        expect(look?.opacity, `${after} ms after its start`).toBeCloseTo(
          1,
          DIGITS,
        );
      }
    },
  );

  it("is whole by 800 ms for every start from 0 to 500 ms", () => {
    for (let s = 0; s <= 500; s += 25) {
      const look = effects.buildUpCube(800, s);
      expect(look?.scale, `start ${s}`).toBeCloseTo(1, DIGITS);
      expect(look?.opacity, `start ${s}`).toBeCloseTo(1, DIGITS);
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Dissolve: the model splits into its cubes where the Vermazer died", () => {
  it("the cubes are in the model's frame, 8 x 2 x 6 of 0.5 cells, with none where the model is empty", () => {
    // With every start at 200 ms, all are whole at 100 ms.
    const frame = effects.deathFrame(
      die(undefined, T, DIED, always(0.25)),
      drawnAt(DIED),
      T + 100,
    );
    expect(frame.cubes.length).toBe(92);
    expectCubes(frame, 1);
  });

  it("the model is at the Vermazer's centre and heading after the tick it died on", () => {
    const frame = effects.deathFrame(
      die(undefined, T, DIED, always(0.25)),
      drawnAt(DIED),
      T + 100,
    );
    expectModelAt(frame, centreOf(DIED), DIED.heading);
  });

  it.each([
    [0.25, 100, 1],
    [0.25, 200, 1],
    [0.25, 300, 0.75],
    [0.25, 500, 0.25],
    [0, 200, 0.5],
    [0, 300, 0.25],
    [0.5, 400, 1],
    [0.5, 600, 0.5],
  ])(
    "with every start at %s of 800 ms, %s ms after the death every cube is at %s",
    (random, ms, value) => {
      const view = die(undefined, T, DIED, always(random));
      expectCubes(effects.deathFrame(view, drawnAt(DIED), T + ms), value);
    },
  );

  it("with the latest start, just under 800 ms, the cubes are whole at 799 ms and half gone at 1,000 ms", () => {
    const view = die(undefined, T, DIED, always(1 - 1e-12));
    expectCubes(effects.deathFrame(view, drawnAt(DIED), T + 799), 1);
    const half = effects.deathFrame(view, drawnAt(DIED), T + 1_000);
    expect(keysOf(half)).toEqual(MODEL_CUBES);
    for (const cube of half.cubes) expect(cube.scale).toBeCloseTo(0.5, 6);
  });

  it.each([0, 0.25, 0.5, 1 - 1e-12])(
    "with every start at %s of 800 ms, nothing of the model is drawn from 1,200 ms on, while out of play",
    (random) => {
      const view = die(undefined, T, DIED, always(random));
      for (const ms of [1_200, 1_400, 1_800, 1_999]) {
        expect(effects.deathFrame(view, drawnAt(DIED), T + ms).cubes).toEqual(
          [],
        );
      }
    },
  );

  it("each cube has its own random start: from a varying source they shrink at different times", () => {
    const view = die(undefined, T, DIED, varying());
    const frame = effects.deathFrame(view, drawnAt(DIED), T + 600);
    const scales = new Set(frame.cubes.map((c) => c.scale.toFixed(6)));
    expect(scales.size).toBeGreaterThan(1);
    for (const cube of frame.cubes) {
      expect(cube.scale).toBeGreaterThanOrEqual(0);
      expect(cube.scale).toBeLessThanOrEqual(1);
      expect(cube.opacity).toBeCloseTo(cube.scale, DIGITS);
    }
    // Every start is from 0 to 800 ms: all are drawn at 399 ms, none from 1,200 ms.
    expect(keysOf(effects.deathFrame(view, drawnAt(DIED), T + 399))).toEqual(
      MODEL_CUBES,
    );
    expect(effects.deathFrame(view, drawnAt(DIED), T + 1_200).cubes).toEqual(
      [],
    );
    // And some are still whole at 600 ms, after a start past it.
    expect(
      frame.cubes.some((c) => c.scale === 1),
      "a cube starting after 600 ms",
    ).toBe(true);
  });
});

describe("3D-6 Figures: Vermazer, not drawn while the camera is inside its box", () => {
  it("at the start of the glide out the camera is at its centre, inside it: nothing is drawn", () => {
    const view = die(undefined, T, DIED, always(0.5));
    // 20 ms in, the camera is 0.2 cells behind the centre and 2.2 cells up: still inside.
    for (const ms of [0, 20]) {
      expect(
        effects.deathFrame(view, drawnAt(DIED), T + ms).cubes,
        `${ms} ms`,
      ).toEqual([]);
    }
    // 200 ms in it is 1.8 cells behind and 3.8 up, outside: the whole model is drawn.
    expectCubes(effects.deathFrame(view, drawnAt(DIED), T + 200), 1);
  });

  it("near the end of the glide back the camera is inside it again: nothing is drawn", () => {
    const view = respawn(die(undefined, T), R, SPAWN, always(0.4));
    const drawn = drawnAt(SPAWN);
    // 540 ms into the glide back the camera is 0.06 cells behind the centre and 2.06 up.
    for (const ms of [540, 580, 599]) {
      expect(
        effects.deathFrame(view, drawn, R + BUILD_UP + ms).cubes,
        `${ms} ms`,
      ).toEqual([]);
    }
    expectCubes(effects.deathFrame(view, drawn, R + BUILD_UP + 300), 1);
  });

  it("it is never drawn in first person", () => {
    for (const heading of [0, 90, 200]) {
      expect(
        effects.deathFrame(undefined, { x: 50, y: 50, height: 2, heading }, T)
          .cubes,
      ).toEqual([]);
    }
  });
});

describe("3D-6 Effects: Death and respawn view, Respawn: the camera moves at once and the model builds up over 800 ms", () => {
  const centre = centreOf(SPAWN);

  it("on the respawn's frame the camera is at once 6 behind the respawn spot and 8 up, at its heading, looking at the model's centre", () => {
    const view = respawn(die(undefined, T), R, SPAWN, always(0.4));
    for (const ms of [0, 200, 500, 799]) {
      const frame = effects.deathFrame(view, drawnAt(SPAWN), R + ms);
      expectPlace(frame, outPlace(centre, SPAWN.heading), `${ms} ms`);
      expect(frame.firstPerson).toBe(false);
    }
  });

  it.each([
    [0.4, 0, undefined],
    [0.4, 100, undefined],
    [0.4, 199, undefined],
    [0.4, 350, 0.5],
    [0.4, 500, 1],
    [0.4, 799, 1],
    [0, 150, 0.5],
    [0, 300, 1],
    [1 - 1e-12, 499, undefined],
    [1 - 1e-12, 650, 0.5],
    [1 - 1e-12, 800, 1],
  ])(
    "with every start at %s of 500 ms, %s ms after the respawn every cube is at %s",
    (random, ms, value) => {
      const view = respawn(die(undefined, T), R, SPAWN, always(random));
      const frame = effects.deathFrame(view, drawnAt(SPAWN), R + ms);
      if (value === undefined) expect(frame.cubes).toEqual([]);
      else {
        expectCubes(frame, value);
        expectModelAt(frame, centre, SPAWN.heading);
      }
    },
  );
});

describe("3D-6 Effects: Death and respawn view, Respawn: during the build-up the camera follows the Vermazer", () => {
  it("after a move and a turn it keeps its place relative to the Vermazer's centre and heading, and the model moves with it", () => {
    const view = respawn(die(undefined, T), R, SPAWN, always(0.4));
    const moved = { x: SPAWN.x + 0.5, y: SPAWN.y - 1 / 3, heading: 99 };
    const frame = effects.deathFrame(view, drawnAt(moved), R + 600);
    expectPlace(frame, outPlace(centreOf(moved), 99));
    expectModelAt(frame, centreOf(moved), 99);
    expectCubes(frame, 1);
  });

  it("the model is drawn at the Vermazer's position and heading interpolated as the camera's are", () => {
    const view = respawn(die(undefined, T), R, SPAWN, always(0.4));
    const previous = playing(625, SPAWN, LIVES - 1);
    const current = playing(
      626,
      { ...SPAWN, x: SPAWN.x + 1 / 3, heading: SPAWN.heading + 3 },
      LIVES - 1,
    );
    // A quarter of a tick on, with a mouse turn of 6 degrees not yet given to a tick (3D-4).
    const drawn = cameraView(previous, current, 0.25, 6);
    const frame = effects.deathFrame(view, drawn, R + 600);
    const centre = { x: SPAWN.x + 2 + 1 / 12, y: SPAWN.y + 2 };
    expectModelAt(frame, centre, SPAWN.heading + 9);
    expectPlace(frame, outPlace(centre, SPAWN.heading + 9));
  });
});

describe("3D-6 Effects: Death and respawn view, Respawn: then the camera glides back into first person over 600 ms", () => {
  const built = (): DeathView =>
    respawn(die(undefined, T), R, SPAWN, always(0.4));
  const centre = centreOf(SPAWN);

  it.each([0, 60, 150, 300, 450, 598])(
    "%s ms into the glide back it is eased 1 − (1 − t)² of the way from 6 behind and 8 up into first person",
    (ms) => {
      const frame = effects.deathFrame(
        built(),
        drawnAt(SPAWN),
        R + BUILD_UP + ms,
      );
      expectPlace(
        frame,
        between(
          outPlace(centre, SPAWN.heading),
          firstPersonPlace(centre, SPAWN.heading),
          ease(ms / GLIDE_BACK),
        ),
      );
      expect(frame.firstPerson).toBe(false);
    },
  );

  it.each([600, 601, 1_000, 10_000])(
    "%s ms into it the camera is in first person, and the model is not drawn",
    (ms) => {
      const drawn = drawnAt(SPAWN);
      expectFirstPerson(
        effects.deathFrame(built(), drawn, R + BUILD_UP + ms),
        drawn,
      );
    },
  );

  it("the model is drawn whole while the camera is outside its box", () => {
    for (const ms of [0, 150, 300]) {
      const frame = effects.deathFrame(
        built(),
        drawnAt(SPAWN),
        R + BUILD_UP + ms,
      );
      expectCubes(frame, 1);
      expectModelAt(frame, centre, SPAWN.heading);
    }
  });

  it("both ends of the glide follow the Vermazer's drawn position and heading in each frame", () => {
    const places: readonly Vermazer[] = [
      { x: SPAWN.x + 2, y: SPAWN.y + 1, heading: 120 },
      { x: SPAWN.x - 3.5, y: SPAWN.y, heading: 10 },
      SPAWN,
    ];
    for (const at of places) {
      const frame = effects.deathFrame(
        built(),
        drawnAt(at),
        R + BUILD_UP + 300,
      );
      const c = centreOf(at);
      expectPlace(
        frame,
        between(outPlace(c, at.heading), firstPersonPlace(c, at.heading), 0.75),
        `at (${at.x}, ${at.y}) heading ${at.heading}`,
      );
      expectModelAt(frame, c, at.heading);
    }
  });

  it("across a maze edge it goes the short way", () => {
    // The Vermazer has moved to the west edge, facing east: 6 behind it is across the edge.
    for (const x of [0, 256]) {
      const drawn = { x: x + 2, y: 100, height: 2, heading: 0 };
      for (const ms of [0, 150, 300, 450]) {
        expectPlace(
          effects.deathFrame(built(), drawn, R + BUILD_UP + ms),
          between(
            outPlace(drawn, 0),
            firstPersonPlace(drawn, 0),
            ease(ms / GLIDE_BACK),
          ),
          `drawn at x ${drawn.x}, ${ms} ms`,
        );
      }
    }
  });

  it("goes on by frame time while paused, as effects do (3, design principle 6)", () => {
    const spot = playing(621, SPAWN, LIVES - 1);
    let paused = built();
    for (const ms of [200, 600, 1_000, 1_400]) {
      paused = effects.nextDeathView(paused, spot, spot, R + ms, always(0.4));
    }
    const drawn = drawnAt(SPAWN);
    expectPlace(
      effects.deathFrame(paused, drawn, R + BUILD_UP + 300),
      between(
        outPlace(centre, SPAWN.heading),
        firstPersonPlace(centre, SPAWN.heading),
        0.75,
      ),
    );
    expectFirstPerson(effects.deathFrame(paused, drawn, R + 1_600), drawn);
  });
});

describe("3D-6 Effects: Death and respawn view, a death during the build-up", () => {
  const centre = centreOf(SPAWN);
  // Every build-up cube starts at 200 ms and is whole from 500 ms.
  function dieAgain(at: number, random: () => number): DeathView {
    const built = respawn(die(undefined, T), R, SPAWN, always(0.4));
    return die(built, at, SPAWN, random, LIVES - 1);
  }

  it("before any cube has started: none is drawn, the cubes not yet started stay hidden", () => {
    const view = dieAgain(R + 100, always(0));
    for (const ms of [0, 100, 200, 400, 600, 1_400]) {
      expect(
        effects.deathFrame(view, drawnAt(SPAWN), R + 100 + ms).cubes,
        `${ms} ms after the death`,
      ).toEqual([]);
    }
  });

  it("while the cubes grow: they start the dissolve whole", () => {
    // At 350 ms each is at scale 0.5; every dissolve start is at 400 ms.
    const D = R + 350;
    const view = dieAgain(D, always(0.5));
    expectCubes(effects.deathFrame(view, drawnAt(SPAWN), D), 1);
    expectCubes(effects.deathFrame(view, drawnAt(SPAWN), D + 200), 1);
    expectCubes(effects.deathFrame(view, drawnAt(SPAWN), D + 600), 0.5);
    expect(effects.deathFrame(view, drawnAt(SPAWN), D + 800).cubes).toEqual([]);
  });

  it("once the cubes are whole: the dissolve is as after any death", () => {
    const D = R + 600;
    const view = dieAgain(D, always(0.25));
    expectCubes(effects.deathFrame(view, drawnAt(SPAWN), D + 100), 1);
    expectCubes(effects.deathFrame(view, drawnAt(SPAWN), D + 300), 0.75);
    expect(effects.deathFrame(view, drawnAt(SPAWN), D + 600).cubes).toEqual([]);
  });

  it("the camera glides out from where it is, 6 behind and 8 up, so it stays there, out of first person", () => {
    for (const D of [R + 100, R + 350, R + 600]) {
      const view = dieAgain(D, always(0.5));
      for (const ms of [0, 600, 1_200, 1_900]) {
        const frame = effects.deathFrame(view, drawnAt(SPAWN), D + ms);
        expectPlace(frame, outPlace(centre, SPAWN.heading), `${ms} ms`);
        expect(frame.firstPerson).toBe(false);
      }
    }
  });
});

describe("3D-6 Effects: Death and respawn view, a death during the glide back", () => {
  const centre = centreOf(SPAWN);
  const built = (): DeathView =>
    respawn(die(undefined, T), R, SPAWN, always(0.4));
  // 300 ms into the glide back: three quarters of the way into first person.
  const D = R + BUILD_UP + 300;
  const dead = (): DeathView => die(built(), D, SPAWN, always(0.25), LIVES - 1);
  const there = between(
    outPlace(centre, SPAWN.heading),
    firstPersonPlace(centre, SPAWN.heading),
    0.75,
  );

  it.each([0, 120, 300, 600, 900, 1_200, 1_900])(
    "%s ms after the death the camera glides out from where it was, eased",
    (ms) => {
      const frame = effects.deathFrame(dead(), drawnAt(SPAWN), D + ms);
      expectPlace(
        frame,
        between(
          there,
          outPlace(centre, SPAWN.heading),
          ease(Math.min(1, ms / GLIDE_OUT)),
        ),
      );
      expect(frame.firstPerson).toBe(false);
    },
  );

  it("the whole model starts the dissolve", () => {
    expectCubes(effects.deathFrame(dead(), drawnAt(SPAWN), D + 100), 1);
    expectCubes(effects.deathFrame(dead(), drawnAt(SPAWN), D + 300), 0.75);
    expect(effects.deathFrame(dead(), drawnAt(SPAWN), D + 600).cubes).toEqual(
      [],
    );
  });

  it("a death once the glide back has ended glides out from first person, as any death", () => {
    const later = die(built(), R + 1_600, SPAWN, always(0.25), LIVES - 1);
    for (const ms of [0, 600, 1_200]) {
      expectPlace(
        effects.deathFrame(later, drawnAt(SPAWN), R + 1_600 + ms),
        between(
          firstPersonPlace(centre, SPAWN.heading),
          outPlace(centre, SPAWN.heading),
          ease(ms / GLIDE_OUT),
        ),
      );
    }
  });
});

describe("3D-6 Effects: Death and respawn view, a respawn and a death in one frame's ticks", () => {
  // The frame's first tick brings the Vermazer back at SPAWN, and it dies on the next, a third of
  // a cell further on.
  const F = R;
  const again: Vermazer = { ...SPAWN, x: SPAWN.x + 1 / 3 };
  const both = (): DeathView =>
    effects.nextDeathView(
      die(undefined, T),
      outOfPlay(620, DIED, 1, LIVES - 1),
      outOfPlay(622, again, 119, LIVES - 2),
      F,
      always(0.5),
    );

  it("treats only the death: the camera ends 6 behind and 8 up from where it died again, and stays there", () => {
    let later = both();
    const out = outOfPlay(700, again, 41, LIVES - 2);
    later = effects.nextDeathView(
      later,
      outOfPlay(622, again, 119, LIVES - 2),
      out,
      F + 1_600,
      always(0.5),
    );
    for (const ms of [1_200, 1_400, 1_600, 1_900]) {
      const frame = effects.deathFrame(later, drawnAt(again), F + ms);
      expectPlace(frame, outPlace(centreOf(again), again.heading), `${ms} ms`);
      expect(frame.firstPerson).toBe(false);
    }
  });

  it("shows no build-up: no cube grows or appears, and none is drawn from 1,200 ms on", () => {
    const seen = new Map<string, number>();
    let first = true;
    const view = both();
    // From 200 ms on, when the camera is out of the model's box however the glide started.
    for (let ms = 200; ms <= 1_900; ms += 10) {
      const frame = effects.deathFrame(view, drawnAt(again), F + ms);
      const now = new Map<string, number>(
        frame.cubes.map((c) => [cubeKey(c.across, c.along, c.height), c.scale]),
      );
      for (const [key, scale] of now) {
        if (!first) {
          expect(seen.has(key), `cube ${key} appears at ${ms} ms`).toBe(true);
        }
        const before = seen.get(key);
        if (before !== undefined) {
          expect(scale, `cube ${key} at ${ms} ms`).toBeLessThanOrEqual(
            before + 1e-12,
          );
        }
      }
      if (frame.cubes.length > 0)
        expectModelAt(frame, centreOf(again), again.heading);
      seen.clear();
      for (const [key, scale] of now) seen.set(key, scale);
      first = false;
      if (ms >= 1_200) expect(frame.cubes, `${ms} ms`).toEqual([]);
    }
  });

  it("the next respawn is shown as any respawn", () => {
    const back: Vermazer = { x: 142, y: 105, heading: 180 };
    const next = effects.nextDeathView(
      both(),
      outOfPlay(741, again, 1, LIVES - 2),
      playing(742, back, LIVES - 2),
      F + 2_000,
      always(0.4),
    );
    expectPlace(
      effects.deathFrame(next, drawnAt(back), F + 2_000),
      outPlace(centreOf(back), 180),
    );
    expectCubes(effects.deathFrame(next, drawnAt(back), F + 2_350), 0.5);
  });
});

describe("3D-6 Effects: Death and respawn view, dropped when a new game or campaign level starts or the game is left", () => {
  const old = (): DeathView => die(undefined, T);

  it("a new game starts in first person, after a death in the game before", () => {
    const fresh = createGame(2, "C3");
    const view = effects.nextDeathView(
      old(),
      fresh,
      fresh,
      T + 300,
      always(0.5),
    );
    const drawn = drawnAt(fresh.vermazer);
    for (const ms of [300, 600, 2_000, 5_000]) {
      expectFirstPerson(effects.deathFrame(view, drawn, T + ms), drawn);
    }
  });

  it("also on a new game's first frame that runs ticks", () => {
    const fresh = createGame(2, "C3");
    const view = effects.nextDeathView(
      old(),
      fresh,
      { ...fresh, ticks: 2 },
      T + 300,
      always(0.5),
    );
    const drawn = drawnAt(fresh.vermazer);
    expectFirstPerson(effects.deathFrame(view, drawn, T + 300), drawn);
    expectFirstPerson(effects.deathFrame(view, drawn, T + 2_500), drawn);
  });

  it("a campaign level starts in first person (2.11), after a death in the level before", () => {
    const level = createGame(3, "B1", 12_345);
    const view = effects.nextDeathView(
      old(),
      level,
      level,
      T + 1_000,
      always(0.5),
    );
    const drawn = drawnAt(level.vermazer);
    expectFirstPerson(effects.deathFrame(view, drawn, T + 1_000), drawn);
    expectFirstPerson(effects.deathFrame(view, drawn, T + 2_500), drawn);
  });

  it("a death on a new game's first frame glides out from the new game's Vermazer, not the old view", () => {
    const fresh = createGame(2, "C3");
    const died = {
      ...fresh,
      ticks: 1,
      respawn: 120,
      lives: fresh.lives - 1,
    };
    const view = effects.nextDeathView(
      old(),
      fresh,
      died,
      T + 3_000,
      always(0.5),
    );
    const centre = centreOf(fresh.vermazer);
    const heading = fresh.vermazer.heading;
    const drawn = drawnAt(fresh.vermazer);
    expectPlace(
      effects.deathFrame(view, drawn, T + 3_000),
      firstPersonPlace(centre, heading),
    );
    expectPlace(
      effects.deathFrame(view, drawn, T + 4_200),
      outPlace(centre, heading),
    );
  });

  it("leaving the game drops it: with no game the camera is in first person", () => {
    for (const from of [old(), respawn(old(), R)]) {
      const view = effects.nextDeathView(
        from,
        undefined,
        undefined,
        R + 100,
        always(0.5),
      );
      const drift = { x: 30, y: 40, height: 2, heading: 0 };
      expectFirstPerson(effects.deathFrame(view, drift, R + 100), drift);
      expectFirstPerson(effects.deathFrame(view, drift, R + 5_000), drift);
    }
  });

  it("the splash's drift is never out of first person", () => {
    let view: DeathView = undefined;
    for (let frame = 0; frame < 10; frame++) {
      view = effects.nextDeathView(
        view,
        undefined,
        undefined,
        frame * 16,
        always(0.5),
      );
      const drift = { x: 30 + frame / 30, y: 40, height: 2, heading: 90 };
      expectFirstPerson(effects.deathFrame(view, drift, frame * 16), drift);
    }
  });
});

// A maze of W x H cells, open but for `walls`.
function mazeWith(walls: readonly Point[]): Grid {
  const set = new Set(walls.map(({ x, y }) => `${mod(x, W)},${mod(y, H)}`));
  return createGrid(W, H, ({ x, y }) =>
    set.has(`${x},${y}`) ? "wall" : "open",
  );
}

// The wall cells listed, wrapped into the maze, as "x,y".
function listed(maze: Grid, from: Point, to: Point): string[] {
  return effects
    .wallsBetween(maze, from, to)
    .map(({ x, y }) => `${mod(x, W)},${mod(y, H)}`)
    .sort();
}

function keys(cells: readonly Point[]): string[] {
  return cells.map(({ x, y }) => `${mod(x, W)},${mod(y, H)}`).sort();
}

describe("3D-6 Effects: Death and respawn view, the walls within 3 cells of the line from the camera to the model", () => {
  it("lists the wall cells whose nearest point is within 3 cells of the segment, not of the line beyond its ends", () => {
    // The segment from (100, 50.5) to (106, 50.5).
    const inside: Point[] = [
      { x: 103, y: 50 }, // on it
      { x: 103, y: 53 }, // 2.5 below
      { x: 103, y: 47 }, // 2.5 above
      { x: 108, y: 50 }, // 2 past its end
      { x: 97, y: 50 }, // 2 before its start
      { x: 108, y: 52 }, // 2.5 from its end, diagonally
    ];
    const outside: Point[] = [
      { x: 103, y: 54 }, // 3.5 below
      { x: 103, y: 46 }, // 3.5 above
      { x: 110, y: 50 }, // 4 past its end
      { x: 95, y: 50 }, // 4 before its start
      { x: 108, y: 53 }, // 3.2 from its end, diagonally
      { x: 115, y: 50 }, // on the line, 9 past its end
      { x: 130, y: 90 },
    ];
    const maze = mazeWith([...inside, ...outside]);
    expect(listed(maze, { x: 100, y: 50.5 }, { x: 106, y: 50.5 })).toEqual(
      keys(inside),
    );
    // The same from the other end.
    expect(listed(maze, { x: 106, y: 50.5 }, { x: 100, y: 50.5 })).toEqual(
      keys(inside),
    );
  });

  it("measures from a slanting segment", () => {
    const [dx, dy] = unit(45);
    const from = { x: 100, y: 100 };
    const to = { x: 100 + 6 * dx, y: 100 + 6 * dy };
    const inside: Point[] = [
      { x: 104, y: 100 }, // 2.12 from it
      { x: 100, y: 104 }, // 2.12 from it
      { x: 97, y: 98 }, // 2.24 from its start
      { x: 102, y: 102 }, // on it
    ];
    const outside: Point[] = [
      { x: 106, y: 100 }, // 3.54 from it
      { x: 96, y: 96 }, // 4.24 from its start
      { x: 109, y: 109 }, // beyond its end
    ];
    const maze = mazeWith([...inside, ...outside]);
    expect(listed(maze, from, to)).toEqual(keys(inside));
  });

  it("goes the short way across a maze edge, with wrap-around", () => {
    // The camera at x 1 and the model at x -5, or 251 in the maze.
    const inside: Point[] = [
      { x: 253, y: 50 },
      { x: 0, y: 50 },
      { x: 3, y: 50 }, // 2 past the camera
      { x: 249, y: 50 }, // 1 past the model
    ];
    const outside: Point[] = [
      { x: 128, y: 50 }, // on the long way round
      { x: 5, y: 50 },
      { x: 246, y: 50 },
    ];
    const maze = mazeWith([...inside, ...outside]);
    for (const to of [
      { x: -5, y: 50.5 },
      { x: 251, y: 50.5 },
    ]) {
      expect(listed(maze, { x: 1, y: 50.5 }, to), `to x ${to.x}`).toEqual(
        keys(inside),
      );
    }
    // And on the other axis.
    const across: Point[] = [
      { x: 50, y: 1 },
      { x: 50, y: 239 },
    ];
    const maze2 = mazeWith([...across, { x: 50, y: 120 }]);
    expect(listed(maze2, { x: 50.5, y: 238 }, { x: 50.5, y: 244 })).toEqual(
      keys(across),
    );
  });

  it("lists only wall cells, each once", () => {
    expect(
      effects.wallsBetween(
        mazeWith([]),
        { x: 100, y: 50.5 },
        { x: 106, y: 50.5 },
      ),
    ).toEqual([]);
    const walls: Point[] = [];
    for (let x = 95; x < 112; x++) {
      for (let y = 45; y < 57; y++) walls.push({ x, y });
    }
    const cells = listed(
      mazeWith(walls),
      { x: 100, y: 50.5 },
      { x: 106, y: 50.5 },
    );
    expect(new Set(cells).size).toBe(cells.length);
  });

  it("the frame's camera and model give the line: out of play a wall between them is listed", () => {
    const at = { x: 100, y: 60, heading: 0 };
    const frame = effects.deathFrame(
      die(undefined, T, at),
      drawnAt(at),
      T + 1_200,
    );
    expect(frame.firstPerson).toBe(false);
    // The camera is at (96, 62), the model's centre at (102, 62).
    const between = { x: 99, y: 61 };
    const far = { x: 99, y: 70 };
    const maze = mazeWith([between, far]);
    expect(listed(maze, frame.camera, frame.model)).toEqual(keys([between]));
  });
});

function opacityOf(
  fades: ReturnType<typeof effects.fadeSeeThrough>,
  cell: Point,
): number {
  const found = fades.find(
    (f) => mod(f.x, W) === cell.x && mod(f.y, H) === cell.y,
  );
  return found?.opacity ?? 1;
}

describe("3D-6 Effects: Death and respawn view, walls near the line fade to 0.25 over 200 ms and back, as X-ray's", () => {
  const CELL = { x: 99, y: 61 };
  const OTHER = { x: 150, y: 20 };

  it.each([
    [0, 1],
    [50, 0.8125],
    [100, 0.625],
    [150, 0.4375],
    [200, 0.25],
    [300, 0.25],
  ])(
    "%s ms after a cell comes near the line its opacity is %s",
    (ms, opacity) => {
      expect(
        opacityOf(effects.fadeSeeThrough([], [CELL], ms), CELL),
      ).toBeCloseTo(opacity, DIGITS);
    },
  );

  it("frame by frame as in one step", () => {
    let fades = effects.fadeSeeThrough([], [CELL], 0);
    for (let frame = 0; frame < 12; frame++) {
      fades = effects.fadeSeeThrough(fades, [CELL], 16);
    }
    expect(opacityOf(fades, CELL)).toBeCloseTo(1 - (0.75 * 192) / 200, DIGITS);
    for (let frame = 0; frame < 10; frame++) {
      fades = effects.fadeSeeThrough(fades, [CELL], 16);
    }
    expect(opacityOf(fades, CELL)).toBeCloseTo(0.25, DIGITS);
  });

  it.each([
    [0, 0.25],
    [50, 0.4375],
    [100, 0.625],
    [200, 1],
    [1_000, 1],
  ])(
    "%s ms after it is no longer near the line its opacity is %s",
    (ms, opacity) => {
      const faded = effects.fadeSeeThrough([], [CELL], 200);
      expect(
        opacityOf(effects.fadeSeeThrough(faded, [], ms), CELL),
      ).toBeCloseTo(opacity, DIGITS);
    },
  );

  it("turns around mid-fade from where it is", () => {
    const faded = effects.fadeSeeThrough([], [CELL], 200);
    const half = effects.fadeSeeThrough(faded, [], 100);
    expect(opacityOf(half, CELL)).toBeCloseTo(0.625, DIGITS);
    expect(
      opacityOf(effects.fadeSeeThrough(half, [CELL], 50), CELL),
    ).toBeCloseTo(0.4375, DIGITS);
  });

  it("leaves the other walls opaque", () => {
    let fades = effects.fadeSeeThrough([], [CELL], 100);
    expect(opacityOf(fades, OTHER)).toBe(1);
    fades = effects.fadeSeeThrough(fades, [CELL], 100);
    expect(opacityOf(fades, OTHER)).toBe(1);
    for (const fade of fades) {
      expect(fade.opacity).toBeGreaterThanOrEqual(0.25 - 1e-12);
      expect(fade.opacity).toBeLessThan(1);
    }
  });

  it("fades each cell on its own", () => {
    let fades = effects.fadeSeeThrough([], [CELL], 100);
    fades = effects.fadeSeeThrough(fades, [OTHER], 50);
    expect(opacityOf(fades, CELL)).toBeCloseTo(0.8125, DIGITS);
    expect(opacityOf(fades, OTHER)).toBeCloseTo(0.8125, DIGITS);
  });
});

describe("3D-12 Interim behaviour ends: no death and respawn cover from WP 15d", () => {
  it("the cover's functions are gone from render/effects", () => {
    expect("nextCover" in effects).toBe(false);
    expect("coverOpacity" in effects).toBe(false);
  });
});
