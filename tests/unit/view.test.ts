import { describe, expect, it } from "vitest";
import { cellAt, createGrid, type Grid, type Point } from "../../src/core/grid";
import { generateMaze } from "../../src/core/maze";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as view from "../../src/render/view";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-6 (World, Wrap-around, Camera), 3D-11 (Modules, Tests) and 3D-12.1 WP 08: the pure
// functions of the Three.js renderer in `src/render/view.ts`. The drawing itself is checked in
// the play check (6.4), not here.
//
// - `cameraView(previous, current, alpha)` is where the camera is for a frame drawn `alpha` of a
//   tick (0 <= alpha <= 1, the frame time carried over by the fixed-tick loop divided by the tick
//   length) after the tick that made `current`, `previous` being the state one tick before it.
//   It returns `{ x, y, height, heading }`: x and y in cells on the map (x toward increasing
//   columns, y toward increasing rows, the core's axes), height in cells above the floor, and
//   heading in degrees as the core's (0 east, 90 south, clockwise), the direction the camera
//   looks along with no vertical tilt.
//   - The camera is at the Vermazer's centre (x + 2, y + 2), 2 cells above the floor, looking
//     along the heading (3D-6, Camera). Its position is the Vermazer's interpolated between the
//     last two ticks by frame time, the short way across a maze edge; its heading is the last
//     tick's (3D-4, Mouse turning: the camera is drawn at the heading of the last tick).
//   - It is not interpolated on the tick of a start (a new game, `ticks` 0) or of a respawn
//     (the Vermazer out of play before the tick and in play after it): the camera is then at the
//     Vermazer's centre in `current`, whatever `previous` is.
//   - The camera's x and y may be given in any copy of the maze (wrap-around, 2.1), so they are
//     compared here modulo the maze's size.
// - `verticalFov(aspect)` is the vertical field of view in degrees that gives the camera its
//   horizontal field of view of 90 degrees on a viewport `aspect` = width / height (3D-6).
// - `wallsNear(maze, at)` lists the wall cells drawn for a camera at `at` (map cells, as
//   `cameraView` gives them): each the top-left corner of a 1 x 1 wall block, in whole cells,
//   in the same copy of the maze as `at`, so that a cell across a maze edge is drawn on the
//   camera's side of it (3D-6, Wrap-around: everything within 60 cells of the camera is drawn
//   with wrap-around, so the maze continues across its edges without a seam). Every cell it
//   lists is a wall cell of the maze at its wrapped position. Every wall cell with any part
//   within 60 cells of the camera (Euclidean distance on the floor, from `at` to the cell's
//   nearest point, the short way round) is in the list, at its copy nearest the camera. It may
//   also list cells farther away.

const W = 256; // the maze's size, 2.10
const H = 240;
const CLOSE = 1e-9;
const HEIGHT = 2; // the camera is 2 cells above the floor (3D-6)
const HALF = 2; // the Vermazer's centre is (x + 2, y + 2) (3D-3)
const REACH = 60; // everything within 60 cells is drawn (3D-6)
const SPEED = 1 / 3; // cells per tick at normal speed (3D-3)
const RESPAWN_TICKS = 120; // 2.2

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The distance between a and b on an axis that wraps after `size`, the short way round.
function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

// A game state one tick into a game (not a start), with the Vermazer at (x, y) facing
// `heading`, in play.
const GAME = createGame(1);
function at(
  x: number,
  y: number,
  heading = 0,
  extra: Partial<GameState> = {},
): GameState {
  return {
    ...GAME,
    ticks: 10,
    respawn: 0,
    ...extra,
    vermazer: { x, y, heading },
  };
}

// Expects the camera at (x, y) on the map, modulo the maze's size, 2 cells high.
function expectCamera(
  camera: { x: number; y: number; height: number },
  x: number,
  y: number,
): void {
  expect(
    apart(camera.x, x, W),
    `camera x ${camera.x}, expected ${x}`,
  ).toBeLessThan(CLOSE);
  expect(
    apart(camera.y, y, H),
    `camera y ${camera.y}, expected ${y}`,
  ).toBeLessThan(CLOSE);
  expect(camera.height).toBe(HEIGHT);
}

describe("3D-6 Camera: at the Vermazer's centre", () => {
  it("is at the centre of a Vermazer that did not move, 2 cells above the floor", () => {
    const state = at(40.25, 60.5, 30);
    const camera = view.cameraView(state, state, 0.5);
    expectCamera(camera, 42.25, 62.5);
    expect(camera.heading).toBe(30);
  });

  it.each([0, 45, 90, 135, 180, 225, 270, 315, 0.5, 359.75])(
    "looks along heading %s",
    (heading) => {
      const state = at(100, 100, heading);
      expect(view.cameraView(state, state, 0.25).heading).toBe(heading);
    },
  );

  it.each([0, 0.25, 0.5, 0.75])(
    "follows the position interpolated between the last two ticks, %s of a tick on",
    (alpha) => {
      const previous = at(40, 60, 20);
      const current = at(40 + SPEED, 60 - 0.25, 20, { ticks: 11 });
      const camera = view.cameraView(previous, current, alpha);
      expectCamera(camera, 42 + alpha * SPEED, 62 - alpha * 0.25);
    },
  );

  it("starts from the tick before at 0 and reaches the last tick's position at 1", () => {
    const previous = at(10, 20);
    const current = at(10.3, 20.2, 0, { ticks: 11 });
    expectCamera(view.cameraView(previous, current, 0), 12, 22);
    expectCamera(
      view.cameraView(previous, current, 0.999),
      12 + 0.999 * 0.3,
      22 + 0.999 * 0.2,
    );
    expectCamera(view.cameraView(previous, current, 1), 12.3, 22.2);
  });

  it("looks along the last tick's heading, not one between the two ticks", () => {
    expect(
      view.cameraView(at(50, 50, 90), at(50, 50, 120, { ticks: 11 }), 0.5)
        .heading,
    ).toBe(120);
    expect(
      view.cameraView(at(50, 50, 350), at(50, 50, 10, { ticks: 11 }), 0.5)
        .heading,
    ).toBe(10);
    expect(
      view.cameraView(at(50, 50, 10), at(50, 50, 357, { ticks: 11 }), 0.25)
        .heading,
    ).toBe(357);
  });

  it("does not change the states it is given", () => {
    const previous = at(255.9, 100);
    const current = at(255.9 + SPEED - W, 100, 0, { ticks: 11 });
    const before = structuredClone([previous, current]);
    view.cameraView(previous, current, 0.5);
    expect([previous, current]).toEqual(before);
  });
});

describe("3D-6 Camera: interpolated the short way across a maze edge", () => {
  // From (x0, y0) moving by (dx, dy) in one tick, wrapped into the maze.
  it.each([
    ["east across the right edge", 255.9, 100, SPEED, 0],
    ["west across the left edge", 0.1, 100, -SPEED, 0],
    ["south across the bottom edge", 100, 239.8, 0, SPEED],
    ["north across the top edge", 100, 0.2, 0, -SPEED],
    [
      "south-east across the corner",
      255.9,
      239.9,
      SPEED / Math.SQRT2,
      SPEED / Math.SQRT2,
    ],
    [
      "north-west across the corner",
      0.05,
      0.05,
      -SPEED / Math.SQRT2,
      -SPEED / Math.SQRT2,
    ],
    ["east with the centre across the right edge", 253.9, 50, SPEED, 0],
    ["south with the centre across the bottom edge", 50, 237.8, 0, SPEED],
  ])("moving %s", (_name, x0, y0, dx, dy) => {
    const previous = at(x0, y0);
    const current = at(mod(x0 + dx, W), mod(y0 + dy, H), 0, { ticks: 11 });
    for (const alpha of [0, 0.25, 0.5, 0.75]) {
      const camera = view.cameraView(previous, current, alpha);
      expectCamera(camera, x0 + HALF + alpha * dx, y0 + HALF + alpha * dy);
    }
  });
});

describe("3D-6 Camera: no interpolation on a start or respawn tick", () => {
  it.each([0, 0.5, 0.9])(
    "is at a new game's start position at %s of a tick, whatever the state before",
    (alpha) => {
      const start = createGame(5);
      const { x, y, heading } = start.vermazer;
      const elsewhere = at(mod(x + 70, W), mod(y + 50, H), 180, {
        ticks: 900,
      });
      for (const previous of [start, elsewhere]) {
        const camera = view.cameraView(previous, start, alpha);
        expectCamera(camera, x + HALF, y + HALF);
        expect(camera.heading).toBe(heading);
      }
    },
  );

  it.each([0, 0.5, 0.9])(
    "is at the respawn position on the tick of a respawn, at %s of a tick",
    (alpha) => {
      const previous = at(40.5, 60.25, 90, { respawn: 1, ticks: 300 });
      const current = at(150, 112, 180, { respawn: 0, ticks: 301 });
      const camera = view.cameraView(previous, current, alpha);
      expectCamera(camera, 152, 114);
      expect(camera.heading).toBe(180);
    },
  );

  it("interpolates again on the tick after a respawn", () => {
    const respawned = at(150, 112, 0, { respawn: 0, ticks: 301 });
    const next = at(150 + SPEED, 112, 0, { respawn: 0, ticks: 302 });
    expectCamera(view.cameraView(respawned, next, 0.5), 152 + SPEED / 2, 114);
  });

  // A whole death and respawn by the rules: M1 has deadly walls (2.6), and the Vermazer walks
  // into a wall, dies where it stood (3D-3) and comes back 120 ticks later at a safe spot (2.2).
  it("stays where the Vermazer died while it is out of play, and jumps at the respawn", () => {
    // One wall column, at x = 100, in an otherwise open maze; no nests or Mazerats.
    const maze: Grid = createGrid(W, H, ({ x }) =>
      x === 100 ? "wall" : "open",
    );
    const forward: InputState = { ...NO_INPUT, forward: 1 };
    let state: GameState = {
      ...createGame(1, "M1"),
      maze,
      nests: [],
      ticks: 10,
      vermazer: { x: 95.9, y: 50, heading: 0 },
    };
    const before = state;
    state = step(state, forward);
    expect(state.respawn).toBe(RESPAWN_TICKS);
    expectCamera(view.cameraView(before, state, 0.5), 97.9, 52);

    let previous = state;
    while (state.respawn > 0) {
      previous = state;
      state = step(state, NO_INPUT);
      if (state.respawn > 0) {
        expectCamera(view.cameraView(previous, state, 0.5), 97.9, 52);
      }
    }
    const { x, y } = state.vermazer;
    expect(apart(x, 95.9, W) + apart(y, 50, H)).toBeGreaterThan(1);
    for (const alpha of [0, 0.5, 0.9]) {
      expectCamera(view.cameraView(previous, state, alpha), x + HALF, y + HALF);
    }
  });
});

describe("3D-6 Camera: horizontal field of view of 90 degrees", () => {
  // tan(vertical / 2) = tan(45 degrees) / aspect.
  it.each([
    [1, 90],
    [16 / 9, (2 * Math.atan(9 / 16) * 180) / Math.PI],
    [4 / 3, (2 * Math.atan(3 / 4) * 180) / Math.PI],
    [21 / 9, (2 * Math.atan(9 / 21) * 180) / Math.PI],
    [0.5, (2 * Math.atan(2) * 180) / Math.PI],
  ])("on a viewport of aspect %s is %s degrees high", (aspect, degrees) => {
    expect(view.verticalFov(aspect)).toBeCloseTo(degrees, 9);
  });
});

// The wall cells that must be drawn for a camera at `at`: each wall cell with any part within
// 60 cells, at its copy nearest the camera, as "x,y" keys.
function mustDraw(maze: Grid, at: Point): Set<string> {
  const keys = new Set<string>();
  for (let cy = 0; cy < maze.height; cy++) {
    // The cell's centre, offset the short way round from the camera.
    const oy =
      mod(cy + 0.5 - at.y + maze.height / 2, maze.height) - maze.height / 2;
    const ny = Math.max(Math.abs(oy) - 0.5, 0);
    if (ny >= REACH) continue;
    for (let cx = 0; cx < maze.width; cx++) {
      if (cellAt(maze, { x: cx, y: cy }) !== "wall") continue;
      const ox =
        mod(cx + 0.5 - at.x + maze.width / 2, maze.width) - maze.width / 2;
      const nx = Math.max(Math.abs(ox) - 0.5, 0);
      if (Math.hypot(nx, ny) >= REACH) continue;
      keys.add(`${Math.round(at.x + ox - 0.5)},${Math.round(at.y + oy - 0.5)}`);
    }
  }
  return keys;
}

function expectDrawn(maze: Grid, at: Point): readonly Point[] {
  const drawn: readonly Point[] = view.wallsNear(maze, at);
  for (const cell of drawn) {
    expect(Number.isInteger(cell.x) && Number.isInteger(cell.y)).toBe(true);
    expect(cellAt(maze, cell), `cell (${cell.x}, ${cell.y})`).toBe("wall");
  }
  const keys = new Set(drawn.map(({ x, y }) => `${x},${y}`));
  const missing = [...mustDraw(maze, at)].filter((k) => !keys.has(k));
  expect(missing.slice(0, 10), `${missing.length} missing`).toEqual([]);
  return drawn;
}

describe("3D-6 Wrap-around: the walls drawn within 60 cells of the camera", () => {
  const maze = generateMaze(3);

  it.each([
    ["the middle of the maze", 128.5, 120.5],
    ["the left edge", 1.5, 120.5],
    ["the right edge", 254.5, 120.5],
    ["the top edge", 128.5, 1.5],
    ["the bottom edge", 128.5, 238.5],
    ["the top-left corner", 0.25, 0.75],
    ["the bottom-right corner", 255.75, 239.25],
    ["a position past the right and bottom edges", 257.5, 241.5],
    ["a position before the left and top edges", -1.25, -2.5],
  ])("include every wall cell near a camera at %s", (_name, x, y) => {
    expectDrawn(maze, { x, y });
  });

  it.each([
    ["the left edge", 1.5, 120.5, (p: Point) => p.x < 0],
    ["the right edge", 254.5, 120.5, (p: Point) => p.x >= W],
    ["the top edge", 128.5, 1.5, (p: Point) => p.y < 0],
    ["the bottom edge", 128.5, 238.5, (p: Point) => p.y >= H],
  ])(
    "include the walls across %s on the camera's side of it",
    (_name, x, y, across) => {
      const drawn = expectDrawn(maze, { x, y });
      const beyond = [...mustDraw(maze, { x, y })].filter((k) => {
        const [cx, cy] = k.split(",").map(Number);
        return across({ x: cx, y: cy });
      });
      expect(beyond.length).toBeGreaterThan(100);
      expect(drawn.filter(across).length).toBeGreaterThanOrEqual(beyond.length);
    },
  );

  it("draws a lone wall cell across the left edge next to a camera at the left edge", () => {
    const lone = createGrid(W, H, ({ x, y }) =>
      x === 250 && y === 10 ? "wall" : "open",
    );
    const drawn = view.wallsNear(lone, { x: 3.5, y: 12.5 });
    expect(drawn).toContainEqual({ x: -6, y: 10 });
    for (const cell of drawn) {
      expect(mod(cell.x, W)).toBe(250);
      expect(mod(cell.y, H)).toBe(10);
    }
  });

  it("draws a lone wall cell across the top edge next to a camera at the bottom edge", () => {
    const lone = createGrid(W, H, ({ x, y }) =>
      x === 30 && y === 4 ? "wall" : "open",
    );
    const drawn = view.wallsNear(lone, { x: 28.5, y: 236.5 });
    expect(drawn).toContainEqual({ x: 30, y: 244 });
  });

  it("draws nothing in a maze without walls", () => {
    const empty = createGrid(W, H, () => "open");
    expect(view.wallsNear(empty, { x: 128, y: 120 })).toEqual([]);
  });
});
