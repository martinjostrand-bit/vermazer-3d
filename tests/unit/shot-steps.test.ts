import { describe, expect, it } from "vitest";
import { cellAt, createGrid, type Grid, type Point } from "../../src/core/grid";
import { type Rng } from "../../src/core/rng";
import { createGame, NO_INPUT, type GameState } from "../../src/core/state";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 2.1, 2.4, 2.5, 2.10, 3 and 9.1 WP 16b: a Mazerat's shot steps as in the original.
//
// - A straight shot takes one straight step of one cell per tick. A diagonal shot takes its
//   step as two straight steps of one cell: heading up-left or up-right the horizontal step
//   comes first, heading down-left or down-right the vertical one. The second starts from the
//   first step's position, so it ends on the diagonal position. Each step is tested with the
//   shot's 2 x 2 footprint, with wrap-around: it is blocked when its footprint there covers a
//   wall cell.
// - A Mazerat's shot never bounces: it disappears at the first blocked step, where it stood at
//   the start of the tick.
//
// Spec 3D-3 (WP 11): the Vermazer's shots no longer step like this; they fly 0.6 cells per tick
// along the Vermazer's heading (tests/unit/free-aim.test.ts). Its Mazerats' shots are
// unchanged, so these tests now follow only them.
//
// Spec 2.5 (v0.25, WP 16c): a shot steps on ticks 1, 3, 5, 6, 8, 10, 11, ... after the tick it
// appears (3 steps every 5 ticks) and does not move between. `watchMazeratShot` follows a shot
// step by step: it checks that it does not move or turn on the ticks between its steps, and
// gives it and the state after each step. A Mazerat's shot put into a state counts as one that
// appeared on the tick before.
//
// The shots in flight are `state.mazeratShots`, each with its position (`x`, `y`, the top-left
// cell) and direction (`dx`, `dy`), put into the state as plain data.

type Axis = -1 | 0 | 1;
type Dir = readonly [dx: Axis, dy: Axis];
type Shot = GameState["mazeratShots"][number];

interface Flying {
  readonly x: number;
  readonly y: number;
  readonly dir: Dir;
}

const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)

const UP: Dir = [0, -1];
const UP_RIGHT: Dir = [1, -1];
const RIGHT: Dir = [1, 0];
const DOWN_RIGHT: Dir = [1, 1];
const DOWN: Dir = [0, 1];
const DOWN_LEFT: Dir = [-1, 1];
const LEFT: Dir = [-1, 0];
const UP_LEFT: Dir = [-1, -1];
const DIAGONALS: [name: string, d: Dir][] = [
  ["up-right", UP_RIGHT],
  ["down-right", DOWN_RIGHT],
  ["down-left", DOWN_LEFT],
  ["up-left", UP_LEFT],
];
const STRAIGHTS: [name: string, d: Dir][] = [
  ["up", UP],
  ["right", RIGHT],
  ["down", DOWN],
  ["left", LEFT],
];

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function plus(p: Point, [dx, dy]: Dir, k = 1): Point {
  return { x: p.x + k * dx, y: p.y + k * dy };
}

function wrapped(maze: Grid, p: Point): Point {
  return { x: mod(p.x, maze.width), y: mod(p.y, maze.height) };
}

function where(p: Point): Point {
  return { x: p.x, y: p.y };
}

function dirOf(s: { readonly dx: number; readonly dy: number }): Dir {
  return [(s.dx + 0) as Axis, (s.dy + 0) as Axis];
}

function look(s: Shot): Flying {
  return { ...where(s), dir: dirOf(s) };
}

// Spec 2.5 (v0.25): whether a shot steps on the t-th tick after the tick it appears, and the
// tick of its k-th step (k >= 1).
function stepsOn(t: number): boolean {
  return t > 0 && [0, 1, 3].includes(t % 5);
}

function at(maze: Grid, p: Point, dir: Dir): Flying {
  return { ...wrapped(maze, p), dir };
}

// Spec 2.5: heading up-left or up-right the horizontal step comes first, heading down-left or
// down-right the vertical one.
function horizontalFirst([, dy]: Dir): boolean {
  return dy < 0;
}

// The position after a diagonal shot's first straight step from q.
function firstStep(q: Point, d: Dir): Point {
  return horizontalFirst(d)
    ? { x: q.x + d[0], y: q.y }
    : { x: q.x, y: q.y + d[1] };
}

// An open grid, walls at the given cells (wrapped).
function grid(width: number, height: number, walls: readonly Point[] = []) {
  const set = new Set(
    walls.map((w) => `${mod(w.x, width)},${mod(w.y, height)}`),
  );
  return createGrid(width, height, ({ x, y }) =>
    set.has(`${x},${y}`) ? "wall" : "open",
  );
}

// Spec 2.10: whether a shot's footprint at p covers no wall, with wrap-around.
function fits(maze: Grid, p: Point): boolean {
  for (let dy = 0; dy < SHOT; dy++) {
    for (let dx = 0; dx < SHOT; dx++) {
      if (cellAt(maze, { x: p.x + dx, y: p.y + dy }) === "wall") return false;
    }
  }
  return true;
}

// --- The test's own model of a shot's flight (2.5, 2.10) -----------------------------------

// Where a Mazerat's shot that starts at `start` going d is after each step, from where it
// starts to the last step before it disappears at a wall. Nothing else is in its way.
function model(maze: Grid, start: Point, d: Dir): Flying[] {
  const path: Flying[] = [at(maze, start, d)];
  while (path.length < 5000) {
    const last = path[path.length - 1];
    const diagonal = d[0] !== 0 && d[1] !== 0;
    if (diagonal && !fits(maze, firstStep(last, d))) return path;
    if (!fits(maze, plus(last, d))) return path;
    path.push(at(maze, plus(last, d), d));
  }
  throw new Error("The test's flight never ends");
}

// --- Games ---------------------------------------------------------------------------------

const games = new Map<string, GameState>();

function game(skill: string): GameState {
  let g = games.get(skill);
  if (g === undefined) {
    g = createGame(1, skill);
    games.set(skill, g);
  }
  return g;
}

interface Setup {
  readonly maze: Grid;
  readonly vermazer: Point;
  readonly skill?: string;
  readonly rng?: Rng;
  readonly nests?: readonly Point[];
  readonly mazeratShots?: readonly Flying[];
}

// A game at `skill` (G1, bouncing and no other feature, if not given) in `maze` with the
// Vermazer at `vermazer`, in play, the given nests with no hits taken and the given Mazerats' shots,
// and nothing else.
function arena(setup: Setup): GameState {
  const g = game(setup.skill ?? "G1");
  const template = createGame(1, "A1").nests[0];
  return {
    ...g,
    maze: setup.maze,
    vermazer: { ...g.vermazer, ...wrapped(setup.maze, setup.vermazer) },
    nests: (setup.nests ?? []).map((h) => ({
      ...template,
      ...wrapped(setup.maze, h),
      hits: 0,
    })),
    mazerats: [],
    ghosts: [],
    shots: [],
    mazeratShots: (setup.mazeratShots ?? []).map((s) => ({
      ...wrapped(setup.maze, s),
      dx: s.dir[0],
      dy: s.dir[1],
    })),
    rng: setup.rng ?? g.rng,
    respawn: 0,
  };
}

// Steps a game with no input and follows its one Mazerat's shot, which appeared on the tick
// before, until it is gone or has taken `limit` steps: the shot after each step, and the
// states after the tick of each step (and of the tick it is gone on). On the ticks between
// its steps it must be where it was, going the same way (2.5).
function watchMazeratShot(
  state: GameState,
  limit = 40,
): { path: Flying[]; states: GameState[] } {
  const path: Flying[] = [];
  const states: GameState[] = [];
  let last = state.mazeratShots.map(look)[0];
  let s = state;
  for (let tick = 1; path.length < limit; tick++) {
    s = step(s, NO_INPUT);
    expect(s.mazeratShots.length, `tick ${tick}`).toBeLessThanOrEqual(1);
    if (s.mazeratShots.length === 0) {
      states.push(s);
      break;
    }
    const now = look(s.mazeratShots[0]);
    if (stepsOn(tick)) {
      path.push(now);
      states.push(s);
    } else {
      expect(now, `tick ${tick}, between steps`).toEqual(last);
    }
    last = now;
  }
  return { path, states };
}

// --- The places the tests use --------------------------------------------------------------

// An open 240 x 240 field; a Mazerat's shot of a test starts at Q, and the walls of a test are
// around Q. The Vermazer stands far from its way, off P.
const SIZE = 240;
const P = { x: 100, y: 100 };
const Q = { x: 112, y: 112 };

// The cell just beyond the shot's footprint at p on each axis, in the direction d.
function beyond(p: Point, [dx, dy]: Dir): { cx: number; ry: number } {
  return {
    cx: dx > 0 ? p.x + SHOT : p.x - 1,
    ry: dy > 0 ? p.y + SHOT : p.y - 1,
  };
}

// The end cell of a wall that blocks only the straight position a shot at p going d tests
// first: the diagonal position and the other straight position stay open.
function firstOnlyCell(p: Point, d: Dir): Point {
  const { cx, ry } = beyond(p, d);
  return horizontalFirst(d)
    ? { x: cx, y: p.y + 1 }
    : { x: d[0] > 0 ? p.x : p.x + 1, y: ry };
}

// A wall line of 8 cells from that end cell, running away from the shot's way: down from it
// heading up, sideways away from the diagonal heading down.
function firstOnlyWall(p: Point, d: Dir): Point[] {
  const end = firstOnlyCell(p, d);
  return range(0, 7).map((i) =>
    horizontalFirst(d)
      ? { x: end.x, y: end.y + i }
      : { x: end.x - i * d[0], y: end.y },
  );
}

// The end cell of a wall that blocks only the straight position a shot at p going d tests
// second: the diagonal position and the first straight position stay open.
function secondOnlyCell(p: Point, d: Dir): Point {
  const { cx, ry } = beyond(p, d);
  return horizontalFirst(d)
    ? { x: d[0] > 0 ? p.x : p.x + 1, y: ry }
    : { x: cx, y: p.y };
}

function secondOnlyWall(p: Point, d: Dir): Point[] {
  const end = secondOnlyCell(p, d);
  return range(0, 7).map((i) =>
    horizontalFirst(d)
      ? { x: end.x - i * d[0], y: end.y }
      : { x: end.x, y: end.y - i },
  );
}

// ===========================================================================================

describe("2.5 Bullets: which straight step a diagonal shot tests first", () => {
  // The wall end that blocks the straight position tested first stops a Mazerat's shot; one
  // that blocks only the other straight position does not. Heading up the horizontal step
  // comes first, heading down the vertical one.
  it.each(["A1", "G1", "Z1"])(
    "a Mazerat's diagonal shot at %s stops at a wall end that blocks the step it tests first, and passes one that blocks only the other",
    (skill) => {
      for (const [name, d] of DIAGONALS) {
        const p = Q;
        for (const [walls, stops] of [
          [firstOnlyWall(p, d), true],
          [secondOnlyWall(p, d), false],
        ] as const) {
          const maze = grid(SIZE, SIZE, walls);
          // The Vermazer far from the shot's way.
          const begin = arena({
            maze,
            vermazer: plus(P, [-1, 0], 60),
            skill,
            mazeratShots: [at(maze, p, d)],
          });
          const { path, states } = watchMazeratShot(begin, 3);
          if (stops) {
            expect(path, `${name}: gone at once`).toEqual([]);
          } else {
            expect(path, name).toEqual([
              at(maze, plus(p, d), d),
              at(maze, plus(p, d, 2), d),
              at(maze, plus(p, d, 3), d),
            ]);
          }
          // Never bounces, and draws nothing.
          for (const s of states) expect(s.rng, name).toEqual(begin.rng);
        }
      }
    },
  );
});

describe("2.1 Maze / 2.5 Bullets: a Mazerat's diagonal shots step across the maze edges", () => {
  // A 64 x 48 maze. Each case: a Mazerat's shot's position Q, where it is after an open step,
  // and the wall cell beyond the edge that blocks only the step that crosses it.
  const W = 64;
  const H = 48;
  type Case = [name: string, d: Dir, q: Point, open: Point, wall: Point];
  const FIRST: Case[] = [
    [
      "down-right",
      DOWN_RIGHT,
      { x: 20, y: 47 },
      { x: 21, y: 0 },
      { x: 20, y: 1 },
    ],
    [
      "down-left",
      DOWN_LEFT,
      { x: 20, y: 47 },
      { x: 19, y: 0 },
      { x: 21, y: 1 },
    ],
    ["up-right", UP_RIGHT, { x: 63, y: 20 }, { x: 0, y: 19 }, { x: 1, y: 21 }],
    ["up-left", UP_LEFT, { x: 0, y: 20 }, { x: 63, y: 19 }, { x: 63, y: 21 }],
  ];
  const SECOND: Case[] = [
    [
      "down-right",
      DOWN_RIGHT,
      { x: 63, y: 20 },
      { x: 0, y: 21 },
      { x: 1, y: 22 },
    ],
    [
      "down-left",
      DOWN_LEFT,
      { x: 0, y: 20 },
      { x: 63, y: 21 },
      { x: 63, y: 22 },
    ],
    ["up-right", UP_RIGHT, { x: 20, y: 0 }, { x: 21, y: 47 }, { x: 22, y: 47 }],
    ["up-left", UP_LEFT, { x: 20, y: 0 }, { x: 19, y: 47 }, { x: 19, y: 47 }],
  ];

  for (const [which, cases] of [
    ["first", FIRST],
    ["second", SECOND],
  ] as const) {
    it.each(cases)(
      `heading %s, a Mazerat's shot whose ${which} step crosses an edge moves with wrap-around, and stops when the wall that blocks that step is on the other side`,
      (name, d, target, open, wall) => {
        // The test's own check: that step crosses the edge, and the wall blocks only it.
        const first = firstStep(target, d);
        const crossing = which === "first" ? first : plus(target, d);
        expect(wrapped(grid(W, H), crossing), name).not.toEqual(crossing);
        if (which === "second") {
          expect(wrapped(grid(W, H), first), name).toEqual(first);
        }
        const walled = grid(W, H, [wall]);
        expect(fits(walled, target), name).toBe(true);
        expect(fits(walled, first), name).toBe(which === "second");
        expect(fits(walled, plus(target, d)), name).toBe(which === "first");

        // With no wall it moves on across the edge.
        const field = grid(W, H);
        const moved = watchMazeratShot(
          arena({
            maze: field,
            vermazer: { x: 30, y: 30 },
            mazeratShots: [{ ...target, dir: d }],
          }),
          1,
        );
        expect(moved.path, `${name}, a Mazerat's shot`).toEqual([
          { ...open, dir: d },
        ]);

        // With the wall it stops where it stood, also at a letter with bouncing.
        const gone = watchMazeratShot(
          arena({
            maze: walled,
            vermazer: { x: 30, y: 30 },
            skill: "G1",
            mazeratShots: [{ ...target, dir: d }],
          }),
          1,
        );
        expect(gone.path, `${name}, a Mazerat's shot`).toEqual([]);
      },
    );
  }
});

describe("2.5 Bullets: a Mazerat's straight shots", () => {
  it.each(["A1", "Z1"])(
    "a Mazerat's straight shot at %s steps one cell at a time and stops at the first wall",
    (skill) => {
      for (const [name, d] of STRAIGHTS) {
        const p = Q;
        const far = plus(p, d, 10);
        const line = range(-20, 20).map((i) =>
          d[0] !== 0 ? { x: far.x, y: p.y + i } : { x: p.x + i, y: far.y },
        );
        const maze = grid(SIZE, SIZE, line);
        const begin = arena({
          maze,
          vermazer: plus(P, [0, 1], 60),
          skill,
          mazeratShots: [at(maze, p, d)],
        });
        const { path } = watchMazeratShot(begin, 20);
        expect(path, name).toEqual(model(maze, p, d).slice(1));
        expect(path.length, name).toBeGreaterThan(5);
      }
    },
  );
});
