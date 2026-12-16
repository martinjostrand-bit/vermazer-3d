import { describe, expect, it } from "vitest";
import { cellAt, createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as vermazerModule from "../../src/core/vermazer";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-3, 3D-11 (6.2 invariants), 3D-12 (interim rules) and 4.3: whole games run headless
// from a seed and scripted input, with the free-moving Vermazer of WP 05. Its position (x, y)
// is real, the top-left corner of its 4 x 4 footprint, with 0 <= x < width and 0 <= y < height;
// its heading is in degrees, 0 east (toward increasing x), 90 south, clockwise. Every tick in
// play is checked against the test's own model of the move stage:
//
// - the heading becomes (heading + turn) mod 360, with 360 becoming 0;
// - the move vector is forward * (cos h, sin h) + strafe * (cos(h + 90), sin(h + 90)), times
//   1/sqrt(2) when both are held, times 1/3 a tick, or 1/2 with fast (Space) held;
// - it moves one axis at a time, x first: a move that would make the footprint overlap a wall
//   (share an area, not only an edge or corner) stops flush against it, at x = c - 4 against a
//   wall cell in column c to the east, at x = c + 1 against one to the west, and likewise for
//   y; the other axis still moves, so it slides along the wall;
// - it wraps around the edges.
//
// Floating point: the model's position may differ from the game's in the last bits, so it is
// compared to within 1e-9 of a cell, and the y move is worked out from the game's own x after
// the x move. The invariants are checked exactly: the exact footprint never overlaps a wall,
// the heading is in [0, 360), and the position and grid position are within the maze.
//
// Spec 3D-3 (step 3) and 3D-12.1 WP 07: with deadly walls on (letters M to Z, 2.6), a move
// whose x or y part would make the footprint overlap a wall touches the wall: the Vermazer dies
// on that tick where it stood at the start of the tick, with its heading turned but no part of
// the move made, loses one life and is out of play. The pairs of letters that differ only in
// deadly walls (2.6) play the same game until the first touch.
//
// The Vermazer's grid position comes from `gridPosition(maze, vermazer)` in
// `src/core/vermazer.ts`: (round(x), round(y)) with `Math.round`, wrapped into the maze.

type Axis = -1 | 0 | 1;

const SIZE = 4; // the Vermazer's footprint is SIZE x SIZE cells (2.10)
const SEEDS = Array.from({ length: 12 }, (_, i) => i * 7919 + 1);
const TICKS = 60 * 60; // one minute at 60 ticks/s (4.3)
const SLOW = 120_000;
const CLOSE = 1e-9;
const SPEED = 1 / 3;
const FAST_SPEED = 1 / 2;
const AXES: Axis[] = [-1, 0, 1];

// Draws whole numbers in [0, n) from the seeded PRNG, so a script is the same on every run.
function drawer(seed: number): (n: number) => number {
  let rng: Rng = createRng(seed);
  return (n) => {
    const [value, next] = nextFloat(rng);
    rng = next;
    return Math.floor(value * n);
  };
}

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function where(p: Point): Point {
  return { x: p.x, y: p.y };
}

// The distance between a and b on a wrapping axis of `size`, the short way round.
function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

// Whether any cell in columns x0..x1 and rows y0..y1 (wrapped) is a wall.
function wallIn(
  maze: Grid,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): number | undefined {
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      if (cellAt(maze, { x, y }) === "wall") return x;
    }
  }
  return undefined;
}

// The columns (or rows) that a footprint from `p` to `p + SIZE` shares an area with.
function span(p: number): [number, number] {
  return [Math.floor(p), Math.ceil(p + SIZE) - 1];
}

// Spec 3D-3: whether the exact footprint at p overlaps a wall cell.
function overlapsWall(maze: Grid, p: Point): boolean {
  const [x0, x1] = span(p.x);
  const [y0, y1] = span(p.y);
  return wallIn(maze, x0, x1, y0, y1) !== undefined;
}

// Spec 3D-3: the move vector for the heading h (after this tick's turn) and the keys held.
function moveVector(h: number, input: InputState): Point {
  const rad = (h * Math.PI) / 180;
  const side = ((h + 90) * Math.PI) / 180;
  let vx = input.forward * Math.cos(rad) + input.strafe * Math.cos(side);
  let vy = input.forward * Math.sin(rad) + input.strafe * Math.sin(side);
  if (input.forward !== 0 && input.strafe !== 0) {
    vx /= Math.SQRT2;
    vy /= Math.SQRT2;
  }
  const speed = input.fast ? FAST_SPEED : SPEED;
  return { x: vx * speed, y: vy * speed };
}

// Spec 3D-3: one axis of the move. `from` is the position on this axis, `v` the move,
// `across` the cells the footprint covers on the other axis, `wallAt(c)` whether line c of
// this axis has a wall within them. Returns the new position, unwrapped, and whether a wall
// stopped it.
function axisMove(
  from: number,
  v: number,
  wallAt: (line: number) => boolean,
): { to: number; stopped: boolean } {
  const to = from + v;
  if (v > 0) {
    // The lines the footprint newly covers: from ceil(from + 4) to ceil(to + 4) - 1.
    for (let c = Math.ceil(from + SIZE); c <= Math.ceil(to + SIZE) - 1; c++) {
      if (wallAt(c)) return { to: c - SIZE, stopped: true };
    }
  } else if (v < 0) {
    for (let c = Math.floor(from) - 1; c >= Math.floor(to); c--) {
      if (wallAt(c)) return { to: c + 1, stopped: true };
    }
  }
  return { to, stopped: false };
}

// Spec 3D-3: the heading after a turn, in [0, 360).
function turned(h: number, turn: number): number {
  const next = mod(h + turn, 360);
  return next === 360 ? 0 : next;
}

// Spec 3D-3: whether the Vermazer at v, in play, touches a wall this tick with `input`: after
// the turn, the x part of the move would make the footprint overlap a wall, or else the y part
// would, from the place the x part took it to.
function touchesWall(
  maze: Grid,
  v: GameState["vermazer"],
  input: InputState,
): boolean {
  const move = moveVector(turned(v.heading, input.turn), input);
  const [ry0, ry1] = span(v.y);
  const xMove = axisMove(
    v.x,
    move.x,
    (c) => wallIn(maze, c, c, ry0, ry1) !== undefined,
  );
  if (xMove.stopped) return true;
  const [cx0, cx1] = span(xMove.to);
  return axisMove(
    v.y,
    move.y,
    (r) => wallIn(maze, cx0, cx1, r, r) !== undefined,
  ).stopped;
}

// What a tick of the model counts, for the guards.
interface Counts {
  checked: number;
  moved: number;
  stoppedX: number;
  stoppedY: number;
  slid: number;
  wrapped: number;
  turnedPast0: number;
}

function newCounts(): Counts {
  return {
    checked: 0,
    moved: 0,
    stoppedX: 0,
    stoppedY: 0,
    slid: 0,
    wrapped: 0,
    turnedPast0: 0,
  };
}

// Checks the invariants on `after`, and, if the Vermazer was in play, the move from `before`
// against the model. Returns the problems found.
function checkTick(
  before: GameState,
  after: GameState,
  input: InputState,
  counts: Counts,
): string[] {
  const { maze } = after;
  const { width, height } = maze;
  const problems: string[] = [];
  const v = after.vermazer;
  const at = `${v.x},${v.y} heading ${v.heading}`;

  // The invariants (3D-11, 6.2).
  if (!(v.heading >= 0 && v.heading < 360)) {
    problems.push(`heading ${v.heading} outside [0, 360)`);
  }
  if (!(v.x >= 0 && v.x < width && v.y >= 0 && v.y < height)) {
    problems.push(`position outside the maze at ${at}`);
  }
  if (overlapsWall(maze, v)) {
    problems.push(`the exact footprint overlaps a wall at ${at}`);
  }
  const grid = vermazerModule.gridPosition(maze, v);
  const want = {
    x: mod(Math.round(v.x), width),
    y: mod(Math.round(v.y), height),
  };
  if (grid.x !== want.x || grid.y !== want.y) {
    problems.push(
      `grid position ${grid.x},${grid.y} at ${at}, want ${want.x},${want.y}`,
    );
  }

  // The move stage, only for a Vermazer in play all tick (out of play it neither turns nor
  // moves, 3D-3).
  const b = before.vermazer;
  if (before.respawn > 0 || after.respawn > 0 || after.lives !== before.lives) {
    if (before.respawn > 0 && after.respawn > 0) {
      if (v.heading !== b.heading) {
        problems.push(`turned out of play: ${b.heading} to ${v.heading}`);
      }
      if (v.x !== b.x || v.y !== b.y) {
        problems.push(`moved out of play: ${b.x},${b.y} to ${v.x},${v.y}`);
      }
    }
    return problems;
  }
  counts.checked++;
  const heading = turned(b.heading, input.turn);
  if (apart(v.heading, heading, 360) > CLOSE) {
    problems.push(
      `heading ${b.heading} turned by ${input.turn} is ${v.heading}, want ${heading}`,
    );
  }
  if (b.heading + input.turn >= 360 || b.heading + input.turn < 0) {
    counts.turnedPast0++;
  }

  const move = moveVector(v.heading, input);
  const [ry0, ry1] = span(b.y);
  const xMove = axisMove(
    b.x,
    move.x,
    (c) => wallIn(maze, c, c, ry0, ry1) !== undefined,
  );
  if (apart(v.x, xMove.to, width) > CLOSE) {
    problems.push(
      `x ${b.x} moved by ${move.x} is ${v.x}, want ${mod(xMove.to, width)} (y ${b.y})`,
    );
    return problems;
  }
  // The y move, from the game's own x after the x move.
  const [cx0, cx1] = span(v.x);
  const yMove = axisMove(
    b.y,
    move.y,
    (r) => wallIn(maze, cx0, cx1, r, r) !== undefined,
  );
  if (apart(v.y, yMove.to, height) > CLOSE) {
    problems.push(
      `y ${b.y} moved by ${move.y} is ${v.y}, want ${mod(yMove.to, height)} (x ${v.x})`,
    );
    return problems;
  }

  const movedX = apart(v.x, b.x, width) > CLOSE;
  const movedY = apart(v.y, b.y, height) > CLOSE;
  if (movedX || movedY) counts.moved++;
  if (xMove.stopped) counts.stoppedX++;
  if (yMove.stopped) counts.stoppedY++;
  if ((xMove.stopped && movedY) || (yMove.stopped && movedX)) counts.slid++;
  if (Math.abs(v.x - b.x) > width / 2 || Math.abs(v.y - b.y) > height / 2) {
    counts.wrapped++;
  }
  return problems;
}

// A fixed input log: every 5 to 40 ticks new keys. Forward and strafe any of -1, 0 and 1, fast
// one time in three, fire one time in four. The turn: half the time none; otherwise a steady
// turn every tick of up to 5 degrees either way, and one time in four a large turn, up to two
// full turns either way, on the first tick.
function inputLog(seed: number, ticks: number): InputState[] {
  const draw = drawer(seed);
  const log: InputState[] = [];
  while (log.length < ticks) {
    const keys: InputState = {
      ...NO_INPUT,
      forward: AXES[draw(3)],
      strafe: AXES[draw(3)],
      fast: draw(3) === 0,
      fire: draw(4) === 0,
    };
    const steady = draw(2) === 0 ? 0 : (draw(41) - 20) / 4;
    const first = draw(4) === 0 ? (draw(2881) - 1440) / 2 : steady;
    for (let i = 0, n = 5 + draw(36); i < n && log.length < ticks; i++) {
      log.push({ ...keys, turn: i === 0 ? first : steady });
    }
  }
  return log;
}

// A rough, seeded grid: about one cell in twenty is a wall, scattered, so the footprint
// meets corners, wall ends and walls to slide along everywhere, unlike a generated maze.
function roughGrid(seed: number, width: number, height: number): Grid {
  const draw = drawer(seed);
  return createGrid(width, height, () => (draw(20) === 0 ? "wall" : "open"));
}

// The whole position whose footprint has the most whole positions around it with room too.
function roomiest(maze: Grid): Point {
  let start: Point = { x: 0, y: 0 };
  let best = -1;
  for (let y = 0; y < maze.height; y++) {
    for (let x = 0; x < maze.width; x++) {
      if (overlapsWall(maze, { x, y })) continue;
      let around = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!overlapsWall(maze, { x: x + dx, y: y + dy })) around++;
        }
      }
      if (around > best) {
        best = around;
        start = { x, y };
      }
    }
  }
  return start;
}

// Plays `log` from `start`, checking every tick. Without nests, Mazerats or ghosts, and without
// firing (at letters with bouncing, its own shot can come back and kill it, 2.5), nothing kills
// the Vermazer, so it is in play all game.
function walk(
  start: GameState,
  log: readonly InputState[],
): { problems: string[]; counts: Counts; end: GameState } {
  let state: GameState = {
    ...start,
    nests: [],
    mazerats: [],
    ghosts: [],
    lives: 1000,
  };
  const problems: string[] = [];
  const counts = newCounts();
  for (const [i, keys] of log.entries()) {
    const input = { ...keys, fire: false };
    const before = state;
    state = step(state, input);
    for (const p of checkTick(before, state, input, counts)) {
      if (problems.length < 10) problems.push(`tick ${i + 1}: ${p}`);
    }
  }
  return { problems, counts, end: state };
}

// Plays `log` from `start` at a letter with deadly walls, as walk() does, checking every tick:
// the invariants and, on a tick in play, either the touch of a wall (the Vermazer dies where it
// stood, turned, one life fewer) or, with no touch, the move of 3D-3 with no death (nothing else
// can kill it here).
function walkDeadly(
  start: GameState,
  log: readonly InputState[],
): {
  problems: string[];
  counts: Counts;
  wallDeaths: number;
  turnedDeaths: number;
} {
  let state: GameState = {
    ...start,
    nests: [],
    mazerats: [],
    ghosts: [],
    lives: 1000,
  };
  const problems: string[] = [];
  const counts = newCounts();
  let wallDeaths = 0;
  let turnedDeaths = 0;
  const report = (p: string) => {
    if (problems.length < 10) problems.push(p);
  };
  for (const [i, keys] of log.entries()) {
    const input = { ...keys, fire: false };
    const before = state;
    state = step(state, input);
    for (const p of checkTick(before, state, input, counts)) {
      report(`tick ${i + 1}: ${p}`);
    }
    if (before.respawn > 0) continue;
    const b = before.vermazer;
    const v = state.vermazer;
    if (touchesWall(before.maze, b, input)) {
      wallDeaths++;
      if (v.x !== b.x || v.y !== b.y) {
        report(
          `tick ${i + 1}: touched a wall at ${b.x},${b.y} but is at ${v.x},${v.y}`,
        );
      }
      const heading = turned(b.heading, input.turn);
      if (apart(v.heading, heading, 360) > CLOSE) {
        report(
          `tick ${i + 1}: died facing ${v.heading}, want ${heading} (turned by ${input.turn})`,
        );
      }
      if (input.turn !== 0) turnedDeaths++;
      if (state.lives !== before.lives - 1 || state.respawn === 0) {
        report(
          `tick ${i + 1}: touched a wall at ${b.x},${b.y} heading ${heading} but lives ${state.lives} (was ${before.lives}), respawn ${state.respawn}`,
        );
      }
    } else if (state.lives !== before.lives || state.respawn > 0) {
      report(`tick ${i + 1}: died at ${b.x},${b.y} without touching a wall`);
    }
  }
  return { problems, counts, wallDeaths, turnedDeaths };
}

function play(seed: number, skill: string, log: readonly InputState[]) {
  let state: GameState = { ...createGame(seed, skill), lives: 1000 };
  for (const input of log) state = step(state, input);
  return state;
}

// ===========================================================================================

describe("3D-11 Invariants (6.2): the exact footprint never overlaps a wall, the heading is in [0, 360), the grid position is in the maze", () => {
  it.each(SEEDS)(
    "and every move follows 3D-3, in a generated maze (seed %d)",
    (seed) => {
      const game = createGame(seed);
      expect(overlapsWall(game.maze, game.vermazer)).toBe(false);
      const { problems, counts, end } = walk(game, inputLog(seed, TICKS));
      expect(problems).toEqual([]);
      expect(end.maze).toEqual(game.maze);
      expect(counts.checked).toBe(TICKS);
      // Guards: it moved, and it ran into walls.
      expect(counts.moved).toBeGreaterThan(TICKS / 3);
      expect(counts.stoppedX + counts.stoppedY).toBeGreaterThan(10);
    },
    SLOW,
  );

  it.each(SEEDS)(
    "and every move follows 3D-3, in a rough grid full of wall ends (seed %d)",
    (seed) => {
      const maze = roughGrid(seed, 60, 45);
      const game = createGame(seed);
      const start: GameState = {
        ...game,
        maze,
        vermazer: { ...game.vermazer, ...roomiest(maze) },
      };
      const { problems, counts } = walk(start, inputLog(seed + 7, TICKS));
      expect(problems).toEqual([]);
      expect(counts.checked).toBe(TICKS);
      expect(counts.moved).toBeGreaterThan(TICKS / 3);
      expect(counts.stoppedX).toBeGreaterThan(5);
      expect(counts.stoppedY).toBeGreaterThan(5);
      expect(counts.slid).toBeGreaterThan(5);
    },
    SLOW,
  );

  it(
    "and every move follows 3D-3 across the edges of a small open grid",
    () => {
      // 24 x 20 cells with one wall cell: the Vermazer wraps around all four edges often.
      const maze = createGrid(24, 20, ({ x, y }) =>
        x === 12 && y === 10 ? "wall" : "open",
      );
      const game = createGame(5);
      let counts = newCounts();
      const problems: string[] = [];
      for (const seed of [1, 2, 3, 4]) {
        const start: GameState = {
          ...game,
          maze,
          vermazer: { ...game.vermazer, x: 2, y: 2 },
        };
        const result = walk(start, inputLog(seed + 50, TICKS));
        problems.push(...result.problems);
        counts = {
          checked: counts.checked + result.counts.checked,
          moved: counts.moved + result.counts.moved,
          stoppedX: counts.stoppedX + result.counts.stoppedX,
          stoppedY: counts.stoppedY + result.counts.stoppedY,
          slid: counts.slid + result.counts.slid,
          wrapped: counts.wrapped + result.counts.wrapped,
          turnedPast0: counts.turnedPast0 + result.counts.turnedPast0,
        };
      }
      expect(problems).toEqual([]);
      expect(counts.wrapped).toBeGreaterThan(20);
      expect(counts.turnedPast0).toBeGreaterThan(20);
    },
    SLOW,
  );

  it.each([
    [1, "M5"],
    [2, "P3"],
    [3, "R7"],
    [4, "U5"],
    [5, "W2"],
    [6, "Z9"],
  ])(
    "and at seed %d, %s, every touch of a deadly wall kills where the Vermazer stood, turned, and every other move follows 3D-3",
    (seed, skill) => {
      const game = createGame(seed, skill);
      const { problems, counts, wallDeaths, turnedDeaths } = walkDeadly(
        game,
        inputLog(seed + 3, TICKS),
      );
      expect(problems).toEqual([]);
      // Guards: it moved, and died on walls, some of them on a tick it turned.
      expect(counts.moved).toBeGreaterThan(TICKS / 10);
      expect(wallDeaths).toBeGreaterThan(3);
      expect(turnedDeaths).toBeGreaterThan(0);
    },
    SLOW,
  );

  it(
    "and every move follows 3D-3 in whole games with nests, Mazerats and ghosts, and out of play it neither turns nor moves",
    () => {
      const problems: string[] = [];
      const counts = newCounts();
      let outOfPlay = 0;
      for (const skill of ["A1", "F3", "M5", "Z9"]) {
        let state: GameState = { ...createGame(11, skill), lives: 1000 };
        for (const [i, input] of inputLog(12, 2 * TICKS).entries()) {
          const before = state;
          state = step(state, input);
          if (before.respawn > 0 && state.respawn > 0) outOfPlay++;
          for (const p of checkTick(before, state, input, counts)) {
            if (problems.length < 10) {
              problems.push(`${skill}, tick ${i + 1}: ${p}`);
            }
          }
          if (state.gameOver) break;
        }
      }
      expect(problems).toEqual([]);
      expect(counts.checked).toBeGreaterThan(4 * TICKS);
      // Guard: the Vermazer died, and was out of play for a while.
      expect(outOfPlay).toBeGreaterThan(60);
    },
    SLOW,
  );
});

// Spec 2.6: pairs of letters that differ only in deadly walls.
const PAIRS = [
  ["B", "M"],
  ["C", "N"],
  ["D", "O"],
  ["E", "P"],
  ["G", "Q"],
  ["H", "R"],
  ["I", "S"],
  ["J", "T"],
  ["K", "U"],
  ["L", "V"],
] as const;

// What the rules decide in a tick, but the skill level.
function plain(s: GameState) {
  return {
    rng: s.rng,
    vermazer: s.vermazer,
    nests: s.nests,
    mazerats: s.mazerats,
    ghosts: s.ghosts,
    shots: s.shots,
    mazeratShots: s.mazeratShots,
    lives: s.lives,
    respawn: s.respawn,
    score: s.score,
    cleared: s.cleared,
    gameOver: s.gameOver,
  };
}

describe("2.6 Skill level / 3D-3: deadly walls change nothing until the Vermazer first touches a wall", () => {
  it.each(PAIRS)(
    "%s and %s play the same game up to the first touch, which kills only at the second, where it stood",
    (off, on) => {
      let touched = 0;
      let survived = 0;
      for (const seed of [1, 2, 3]) {
        let a: GameState = { ...createGame(seed, `${off}5`), lives: 1000 };
        let b: GameState = { ...createGame(seed, `${on}5`), lives: 1000 };
        for (const [i, keys] of inputLog(seed + 200, TICKS).entries()) {
          const at = `seed ${seed}, tick ${i + 1}`;
          const before = b;
          const touch =
            before.respawn === 0 &&
            touchesWall(before.maze, before.vermazer, keys);
          a = step(a, keys);
          b = step(b, keys);
          if (touch) {
            touched++;
            // At the letter with deadly walls the Vermazer dies where it stood, turned as the
            // other letter's Vermazer did (unless a shot already took it out of play, 2.4).
            expect(where(b.vermazer), `${at}: dies where it stood`).toEqual(
              where(before.vermazer),
            );
            expect(b.vermazer.heading, at).toBe(a.vermazer.heading);
            expect(b.lives, at).toBe(before.lives - 1);
            expect(b.respawn, at).toBeGreaterThan(0);
            // Without deadly walls the Vermazer stops flush or slides, and stays in play unless
            // something else killed it on that tick.
            if (a.respawn === 0) survived++;
            break;
          }
          if (JSON.stringify(plain(b)) !== JSON.stringify(plain(a))) {
            expect(plain(b), at).toEqual(plain(a));
          }
          if (a.cleared || a.gameOver) break;
        }
      }
      // Guard: the Vermazer touched a wall in these games, and survived it at the first letter.
      expect(touched).toBeGreaterThan(0);
      expect(survived).toBeGreaterThan(0);
    },
    SLOW,
  );
});

describe("6.2 Determinism with movement", () => {
  it.each([0, 1, 42, 2 ** 32 - 1])(
    "seed %d and the same moving and turning input log give the same final state",
    (seed) => {
      const log = inputLog(seed + 1, TICKS);
      expect(play(seed, "A1", log)).toEqual(play(seed, "A1", log));
    },
    SLOW,
  );

  it("a different input log takes the Vermazer along a different path", () => {
    const path = (log: readonly InputState[]): string[] => {
      let state = createGame(3);
      return log.map((input) => {
        state = step(state, input);
        const v = state.vermazer;
        return `${v.x},${v.y},${v.heading}`;
      });
    };
    expect(path(inputLog(100, TICKS))).not.toEqual(path(inputLog(200, TICKS)));
  });
});
