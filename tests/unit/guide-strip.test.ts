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

// Spec 3D-7 (Maze guide), 3.3 (kept by 3D-7), 2.10 (Rooms) and 3D-12.1 WP 16: the maze guide's
// look in 3D. The guide room and its exit come from `mazeGuide(state)` in src/core/guide.ts (see
// tests/unit/guide.test.ts); its strip on the floor comes from a pure function in
// src/render/world.ts:
//
// - `guideStrip(state)` is the strip for the guide of the game state `state`, or undefined when
//   there is no guide (letters F to Z, the Vermazer out of play, no nest left, or no branching
//   room on the path, 3.3). It is `{ x, y, width, height, colour, opacity }`: a rectangle on the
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

describe("3D-7 Maze guide: no strip where 3.3 finds no guide", () => {
  const RM = room(5, 7);

  it.each(["A1", "B5", "C9", "D3", "E7"])(
    "at %s there is a strip (letters A to E)",
    (skill) => {
      expect(world.guideStrip(guidedTo(RM, "top", skill))).toBeDefined();
    },
  );

  it.each(["F1", "G5", "M5", "Q2", "W8", "Z9"])(
    "at %s there is none (letters F to Z)",
    (skill) => {
      const state = guidedTo(RM, "top", skill);
      // Guard: the same game at A1 has one.
      expect(
        world.guideStrip({ ...state, skill: "A1" }),
        "guard: at A1",
      ).toBeDefined();
      expect(world.guideStrip(state)).toBeUndefined();
    },
  );

  it("none while the Vermazer is out of play", () => {
    const state = guidedTo(RM, "right");
    expect(world.guideStrip(state), "guard: in play").toBeDefined();
    expect(
      world.guideStrip({ ...state, respawn: 60, lives: 4 }),
    ).toBeUndefined();
  });

  it("none when no nest is left", () => {
    const state = guidedTo(RM, "bottom");
    expect(world.guideStrip(state), "guard: with the nest").toBeDefined();
    expect(world.guideStrip({ ...state, nests: [] })).toBeUndefined();
  });

  it("none when the nest is in the Vermazer's own room", () => {
    const state = guidedTo(RM, "left");
    expect(
      world.guideStrip({
        ...state,
        nests: [{ ...nestIn(RM), hits: 0, wait: NEVER }],
      }),
    ).toBeUndefined();
  });
});
