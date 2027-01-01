import { describe, expect, it } from "vitest";
import type { Grid, Point } from "../../src/core/grid";
import { mazeGuide } from "../../src/core/guide";
import { createGame, type GameState } from "../../src/core/state";
import {
  HEIGHT,
  WIDTH,
  leftLine,
  mod,
  neighbour,
  nestIn,
  room,
  SIDES,
  startIn,
  topLine,
  treeMaze,
  type Room,
  type Side,
} from "../guide-maze";
// Namespace import, so that a missing export fails these tests one by one.
import * as world from "../../src/render/world";

// Spec 3D-7 (Maze guide), 3.3 (kept by 3D-7), 2.10 (Rooms) and 3D-12.1 WP 16 and WP 20: the maze
// guide's look in 3D. The guide room and its exit come from `mazeGuide(state)` in
// src/core/guide.ts (see tests/unit/guide.test.ts); its strip and arrow on the floor come from
// pure functions in src/render/world.ts.
//
// 6.3 rule 2, WP 20: these tests checked a strip at the letters A to E at any digit, and none with
// no nest left, also with Mazerats or ghosts on the map.
//
// - `guideStrip(state)` is the strip for the guide of the game state `state`, or undefined when
//   there is no guide (digits 6 to 9, the Vermazer out of play, no nest, Mazerat or ghost left, or
//   no branching room on the path, 3.3 and 3D-7). It is `{ x, y, width, height, colour, opacity }`: a rectangle on the
//   floor in map cells (x along columns, y along rows; one cell is one world unit, 3D-6), its
//   corner (x, y) being the one with the smallest coordinates, across the exit's open cells (the
//   opened wall segment, 2.10, without the crossings at its ends) and 0.25 cells wide along the
//   middle of the exit's wall line; `colour` 0x35e0ff and `opacity` 0.6 (3D-7). It has no blur.
//
// So for the room whose left wall line is the column L and top wall line the row T (each block
// is 16 x 12 cells, its room's open cells L + 1 to L + 15 and T + 1 to T + 11):
//
// - left exit: x from L + 0.375 to L + 0.625, y from T + 1 to T + 12;
// - right exit: the next block's left wall line, x from L + 16.375 to L + 16.625, y as above;
// - top exit: y from T + 0.375 to T + 0.625, x from L + 1 to L + 16;
// - bottom exit: the next block's top wall line, y from T + 12.375 to T + 12.625, x as above.
//
// - `guideArrow(state)` is the arrow in front of that strip, or undefined when there is no strip.
//   It is `{ x, y, outline, colour, opacity }`: its tip (x, y) in map cells, wrapped into the maze;
//   its `outline`, the 7 corners of the arrow in order around it, from any of them and either way
//   round, each `{ x, y }` in map cells from the tip (so not wrapped, and the tip is (0, 0)); and
//   `colour` and `opacity` as the strip's. Its tip is 1 cell inside the guide room from the edge of
//   the exit's wall line, on the line through the middle of the exit's open cells. So for the same
//   room:
//
//   - left exit: the tip at (L + 2, T + 6.5), pointing to smaller x;
//   - right exit: at (L + 15, T + 6.5), pointing to greater x;
//   - top exit: at (L + 8.5, T + 2), pointing to smaller y;
//   - bottom exit: at (L + 8.5, T + 11), pointing to greater y.
//
// Coordinates are compared modulo the maze's size (2.1, wrap-around).

const NEVER = Number.MAX_SAFE_INTEGER; // a nest's wait that never runs out
const PLACES = 9;

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// A game at `skill` in `maze`, with the Vermazer at `at` facing east, in play, nests that never
// spawn at `nests`, and nothing else.
function game(
  maze: Grid,
  at: Point,
  nests: readonly Point[],
  skill = "A1",
): GameState {
  const base = createGame(1, skill);
  return {
    ...base,
    maze,
    vermazer: { ...base.vermazer, x: at.x, y: at.y, heading: 0 },
    nests: nests.map((p) => ({ x: p.x, y: p.y, hits: 0, wait: NEVER })),
    mazerats: [],
    ghosts: [],
    shots: [],
    mazeratShots: [],
    respawn: 0,
  };
}

// A maze whose room `rm` is open on all four sides, with the Vermazer at its start position and
// the one nest in the room next to it on `side`: the guide room is `rm` and its exit `side`.
function guidedTo(rm: Room, side: Side, skill = "A1"): GameState {
  const maze = treeMaze(
    SIDES.map((s) => ({ from: rm, side: s })),
    [rm],
  );
  return game(maze, startIn(rm), [nestIn(neighbour(rm, side))], skill);
}

// The game `state` with a Mazerat, or a ghost, at `at` that never steps.
function withMazerat(state: GameState, at: Point): GameState {
  const mazerat = { ...at, dx: 1, dy: 0, turn: 1, wait: NEVER, id: 1 } as const;
  return { ...state, mazerats: [mazerat] };
}

function withGhost(state: GameState, at: Point): GameState {
  const own = { dx: 1, dy: 0, turn: 1, wait: NEVER, id: 1 } as const;
  return { ...state, ghosts: [{ ...at, ...own, straight: false }] };
}

// The strip expected for an exit on `side` of room `rm`, as above.
function expected(rm: Room, side: Side): Rect {
  const L = leftLine(rm);
  const T = topLine(rm);
  switch (side) {
    case "left":
      return { x: L + 0.375, y: T + 1, width: 0.25, height: 11 };
    case "right":
      return { x: L + 16.375, y: T + 1, width: 0.25, height: 11 };
    case "top":
      return { x: L + 1, y: T + 0.375, width: 15, height: 0.25 };
    case "bottom":
      return { x: L + 1, y: T + 12.375, width: 15, height: 0.25 };
  }
}

// The short way round from b to a, on an axis of `size` cells.
function off(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

function expectStrip(actual: Rect | undefined, strip: Rect): void {
  expect(actual, "a strip").toBeDefined();
  if (actual === undefined) return;
  expect(
    off(actual.x, strip.x, WIDTH),
    `x is ${actual.x}, expected ${strip.x}`,
  ).toBeCloseTo(0, PLACES);
  expect(
    off(actual.y, strip.y, HEIGHT),
    `y is ${actual.y}, expected ${strip.y}`,
  ).toBeCloseTo(0, PLACES);
  expect(actual.width, "width").toBeCloseTo(strip.width, PLACES);
  expect(actual.height, "height").toBeCloseTo(strip.height, PLACES);
}

describe("3D-7 Maze guide: the strip on the floor across the exit", () => {
  const RM = room(5, 7);

  it.each(SIDES.map((s) => [s] as const))(
    "for an exit on the %s side: across its open cells, 0.25 cells wide along the middle of its wall line",
    (side) => {
      const state = guidedTo(RM, side);
      // Guard: the core's guide is that room and exit.
      const guide = mazeGuide(state);
      expect(guide?.exit, "guard: the exit").toBe(side);
      expectStrip(world.guideStrip(state), expected(RM, side));
    },
  );

  it.each(SIDES.map((s) => [s] as const))(
    "for an exit on the %s side of a room at the maze's corner, with wrap-around",
    (side) => {
      // Block (15, 19): its right and bottom wall lines are the maze's first column and row of
      // blocks' left and top lines, across the maze's edges.
      const rm = room(15, 19);
      const state = guidedTo(rm, side);
      expect(mazeGuide(state)?.exit, "guard: the exit").toBe(side);
      expectStrip(world.guideStrip(state), expected(rm, side));
    },
  );

  it("is #35e0ff at opacity 0.6", () => {
    for (const side of SIDES) {
      const strip = world.guideStrip(guidedTo(RM, side));
      expect(strip?.colour, side).toBe(0x35e0ff);
      expect(strip?.opacity, side).toBeCloseTo(0.6, PLACES);
    }
  });

  it("moves with the guide: once the Vermazer is in the next room on the path, from that room", () => {
    // Rooms (5, 7) and (6, 7) both open on all four sides; the nest two rooms east, in (7, 7).
    const a = room(5, 7);
    const b = room(6, 7);
    const maze = treeMaze(
      [
        ...SIDES.map((s) => ({ from: a, side: s })),
        ...SIDES.filter((s) => s !== "left").map((s) => ({ from: b, side: s })),
      ],
      [a, b],
    );
    const nest = nestIn(room(7, 7));
    expectStrip(
      world.guideStrip(game(maze, startIn(a), [nest])),
      expected(a, "right"),
    );
    expectStrip(
      world.guideStrip(game(maze, startIn(b), [nest])),
      expected(b, "right"),
    );
  });
});

// The corners expected for an arrow pointing (dx, dy), from its tip: the tip, the two ends of the
// head's base, 3 cells wide and 2 cells behind the tip, and the shaft's four corners, 1 cell wide,
// from there to 4 cells behind the tip.
function corners([dx, dy]: readonly [number, number]): Point[] {
  const at = (behind: number, aside: number): Point => ({
    x: -dx * behind - dy * aside,
    y: -dy * behind + dx * aside,
  });
  return [
    at(0, 0),
    ...[1.5, 0.5, -0.5, -1.5].map((aside) => at(2, aside)),
    ...[0.5, -0.5].map((aside) => at(4, aside)),
  ];
}

// The arrow expected for an exit on `side` of room `rm`, as above.
function expectedArrow(
  rm: Room,
  side: Side,
): { tip: Point; to: readonly [number, number] } {
  const L = leftLine(rm);
  const T = topLine(rm);
  switch (side) {
    case "left":
      return { tip: { x: L + 2, y: T + 6.5 }, to: [-1, 0] };
    case "right":
      return { tip: { x: L + 15, y: T + 6.5 }, to: [1, 0] };
    case "top":
      return { tip: { x: L + 8.5, y: T + 2 }, to: [0, -1] };
    case "bottom":
      return { tip: { x: L + 8.5, y: T + 11 }, to: [0, 1] };
  }
}

// The area inside corners in order around a shape (the shoelace formula).
function area(outline: readonly Point[]): number {
  const twice = outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length];
    return a.x * b.y - b.x * a.y;
  });
  return Math.abs(twice.reduce((sum, n) => sum + n, 0)) / 2;
}

function expectArrow(state: GameState, rm: Room, side: Side): void {
  const arrow = world.guideArrow(state);
  expect(arrow, "an arrow").toBeDefined();
  if (arrow === undefined) return;
  const { tip, to } = expectedArrow(rm, side);
  expect(
    off(arrow.x, tip.x, WIDTH),
    `the tip's x is ${arrow.x}, expected ${tip.x}`,
  ).toBeCloseTo(0, PLACES);
  expect(
    off(arrow.y, tip.y, HEIGHT),
    `the tip's y is ${arrow.y}, expected ${tip.y}`,
  ).toBeCloseTo(0, PLACES);
  expect(arrow.x >= 0 && arrow.x < WIDTH, "the tip's x in the maze").toBe(true);
  expect(arrow.y >= 0 && arrow.y < HEIGHT, "the tip's y in the maze").toBe(
    true,
  );
  const outline: readonly Point[] = arrow.outline;
  expect(outline, "corners").toHaveLength(7);
  for (const want of corners(to)) {
    const near = outline.filter(
      (p) => Math.hypot(p.x - want.x, p.y - want.y) < 1e-9,
    );
    expect(near, `a corner at (${want.x}, ${want.y})`).toHaveLength(1);
  }
  // In order around the arrow: the head's 3 cells and the shaft's 2. Another order of the same
  // corners crosses itself, or cuts some of it off.
  expect(area(outline), "its area").toBeCloseTo(5, PLACES);
}

describe("3D-7 Maze guide: the arrow on the floor in front of the strip", () => {
  const RM = room(5, 7);

  it.each(SIDES.map((s) => [s] as const))(
    "for an exit on the %s side: 4 cells long, its tip 1 cell inside the guide room from the wall line, pointing out through the middle of the exit",
    (side) => {
      const state = guidedTo(RM, side);
      expect(mazeGuide(state)?.exit, "guard: the exit").toBe(side);
      expectArrow(state, RM, side);
    },
  );

  it.each(SIDES.map((s) => [s] as const))(
    "for an exit on the %s side of a room at the maze's corner, with wrap-around",
    (side) => {
      const rm = room(15, 19);
      const state = guidedTo(rm, side);
      expect(mazeGuide(state)?.exit, "guard: the exit").toBe(side);
      expectArrow(state, rm, side);
    },
  );

  it("is #35e0ff at opacity 0.6, as the strip", () => {
    for (const side of SIDES) {
      const arrow = world.guideArrow(guidedTo(RM, side));
      expect(arrow?.colour, side).toBe(0x35e0ff);
      expect(arrow?.opacity, side).toBeCloseTo(0.6, PLACES);
    }
  });

  it("is in the guide room, not the Vermazer's, when they are not the same", () => {
    // Room (4, 7) opens right only, into room (5, 7), which opens on all four sides.
    const maze = treeMaze(
      SIDES.map((s) => ({ from: RM, side: s })),
      [RM, room(4, 7)],
    );
    const state = game(maze, startIn(room(4, 7)), [nestIn(room(5, 6))]);
    expectArrow(state, RM, "top");
  });

  it("does not move or blink while the guide room and exit stay the same", () => {
    const state = guidedTo(RM, "right");
    const first = world.guideArrow(state);
    expect(first).toBeDefined();
    const { x, y } = state.vermazer;
    for (const [k, ticks] of [1, 30, 61, 600].entries()) {
      const vermazer = { x: x + k + 0.3, y: y - k / 2, heading: 77 * k };
      expect(
        world.guideArrow({ ...state, ticks, vermazer }),
        `after ${ticks} ticks`,
      ).toEqual(first);
    }
  });
});

describe("3D-7 Maze guide: the strip and the arrow with no nest left", () => {
  const RM = room(5, 7);

  it.each(SIDES.map((s) => [s] as const))(
    "lead to a Mazerat, and to a ghost, in the room through the %s side",
    (side) => {
      const at = nestIn(neighbour(RM, side));
      const base = { ...guidedTo(RM, side), nests: [] };
      for (const state of [withMazerat(base, at), withGhost(base, at)]) {
        expectStrip(world.guideStrip(state), expected(RM, side));
        expectArrow(state, RM, side);
      }
    },
  );
});

describe("3D-7 Maze guide: no strip and no arrow where 3.3 and 3D-7 find no guide", () => {
  const RM = room(5, 7);

  function expectBoth(state: GameState, what?: string): void {
    expect(world.guideStrip(state), what).toBeDefined();
    expect(world.guideArrow(state), what).toBeDefined();
  }

  function expectNeither(state: GameState, what?: string): void {
    expect(world.guideStrip(state), what).toBeUndefined();
    expect(world.guideArrow(state), what).toBeUndefined();
  }

  it.each(["A1", "B5", "E4", "F1", "G5", "M3", "Q2", "Z5"])(
    "at %s there are both (digits 1 to 5)",
    (skill) => {
      expectBoth(guidedTo(RM, "top", skill));
    },
  );

  it.each(["A6", "C9", "E7", "F6", "M8", "Z9"])(
    "at %s there is neither (digits 6 to 9)",
    (skill) => {
      const state = guidedTo(RM, "top", skill);
      expectBoth({ ...state, skill: "A1" }, "guard: the same game at A1");
      expectNeither(state);
    },
  );

  it("none while the Vermazer is out of play", () => {
    const state = guidedTo(RM, "right");
    expectBoth(state, "guard: in play");
    expectNeither({ ...state, respawn: 60, lives: 4 });
  });

  it("none when no nest, Mazerat or ghost is left", () => {
    const state = guidedTo(RM, "bottom");
    expectBoth(state, "guard: with the nest");
    expectNeither({ ...state, nests: [] });
  });

  it("none when the nest is in the Vermazer's own room", () => {
    const state = guidedTo(RM, "left");
    expectBoth(state, "guard: with the nest in the next room");
    expectNeither({
      ...state,
      nests: [{ ...nestIn(RM), hits: 0, wait: NEVER }],
    });
  });

  it("none when no nest is left and the Mazerat or ghost is in the Vermazer's own room", () => {
    const base = { ...guidedTo(RM, "left"), nests: [] };
    const next = nestIn(neighbour(RM, "left"));
    for (const add of [withMazerat, withGhost]) {
      expectBoth(add(base, next), "guard: in the next room");
      expectNeither(add(base, nestIn(RM)));
    }
  });
});
