import { describe, expect, it } from "vitest";
import { createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import { WALL_X, WALL_Y } from "../../src/core/maze";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as guide from "../../src/core/guide";
import {
  join,
  leftLine,
  room,
  roomCell,
  roomOfCell,
  sidesOf,
  startIn,
  nestIn,
  topLine,
  treeMaze,
  type Room,
  type Side,
} from "../guide-maze";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-3, 3D-7 and 3D-12.1 WP 06: the Vermazer's exact footprint.
//
// - The Vermazer's position (`vermazer.x`, `vermazer.y`) is the top-left corner of its 4 x 4
//   axis-aligned footprint, as real numbers. Its exact footprint is [x, x + 4) x [y, y + 4).
//   Its grid position is (round(x), round(y)) with `Math.round`, wrapped into the maze.
// - Overlap (3D-3): two footprints overlap when they share an area greater than zero, with
//   wrap-around. Sharing only an edge or a corner is not overlap. Every rule that asks whether
//   something overlaps, touches or is blocked by the Vermazer uses its exact footprint: a
//   Mazerat touching it (2.2, 2.4), a ghost's step blocked by it and the burst test (2.4), and a
//   Mazerat's shot hitting it (2.5). These replace the interim rule of 3D-12 (until WP 06), under
//   which they used the footprint at the grid position.
// - Every rule that measures a distance or a direction to the Vermazer, or uses the position
//   where it died, uses its grid position: the ghosts' X, Y and P (2.4), the block where it died
//   for the respawn order (2.2), and the room of the maze guide (3D-7: the room of the cell 2
//   right and 2 down from the grid position).
// - Start and respawn (3D-3): at the block start position of 2.10 (whole numbers), with the
//   heading of the first open side of that block's room, in the order east 0, south 90, west
//   180, north 270.
//
// The Vermazer is put at positions with a fraction, where its exact footprint covers part of a
// cell more than its footprint at the grid position does, so the tests tell the two apart.
// Mazerats and ghosts are copies of ones that have just appeared, as in tests/unit/death.test.ts
// and tests/unit/ghosts.test.ts: a Mazerat takes its first step on the next tick, and a "ready"
// ghost too. A shot the tests put into a state is `{ x, y, dx, dy }` and nothing else, so it
// counts as one that appeared on the tick before; it steps on ticks 1, 3, 5, 6, 8, 10, 11, ...
// (2.5).

type Axis = -1 | 0 | 1;
type Dir = readonly [dx: Axis, dy: Axis];
type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type Shot = GameState["mazeratShots"][number];
type Turn = Mazerat["turn"];

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const VERMAZER = 4; // the Vermazer's footprint is VERMAZER x VERMAZER cells (2.10)
const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)
const GHOST = 2; // a ghost's footprint is GHOST x GHOST cells (2.10)
const MAZERAT_W = 4; // a Mazerat's footprint is MAZERAT_W x MAZERAT_H cells (2.10)
const MAZERAT_H = 2;
const BLOCK_W = 16; // the maze's blocks are BLOCK_W x BLOCK_H cells (2.10)
const BLOCK_H = 12;
const KEEP = 3 / 4; // a Mazerat's keep chance (2.4)
const SHORT = 10 * 60; // ten seconds of ticks: the longest a "short delay" (2.2) may be
const PATIENCE = 10 * 60 * 60; // ten minutes of ticks, the longest a test waits for a spawn
const F_BURST = 1 / 64; // 2.6: the burst chance at letter F

const UP: Dir = [0, -1];
const UP_RIGHT: Dir = [1, -1];
const RIGHT: Dir = [1, 0];
const DOWN_RIGHT: Dir = [1, 1];
const DOWN: Dir = [0, 1];
const DOWN_LEFT: Dir = [-1, 1];
const LEFT: Dir = [-1, 0];
const UP_LEFT: Dir = [-1, -1];
// Spec 2.4: the 8 directions clockwise from up; a random direction is item floor(v * 8).
const CLOCKWISE: readonly Dir[] = [
  UP,
  UP_RIGHT,
  RIGHT,
  DOWN_RIGHT,
  DOWN,
  DOWN_LEFT,
  LEFT,
  UP_LEFT,
];
const NAMES = [
  "up",
  "up-right",
  "right",
  "down-right",
  "down",
  "down-left",
  "left",
  "up-left",
];

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function where(p: Point): Point {
  return { x: p.x, y: p.y };
}

function name([dx, dy]: Dir): string {
  return NAMES[CLOCKWISE.findIndex((d) => d[0] === dx && d[1] === dy)];
}

// The area two footprints share, with wrap-around (3D-3: they overlap when it is above 0).
function sharedArea(maze: Grid, a: Box, b: Box): number {
  return (
    shared(a.x, a.width, b.x, b.width, maze.width) *
    shared(a.y, a.height, b.y, b.height, maze.height)
  );
}

// The length [a, a + aLength) and [b, b + bLength) share on an axis that wraps after `size`.
function shared(
  a: number,
  aLength: number,
  b: number,
  bLength: number,
  size: number,
): number {
  const offset = mod(a - b, size); // a starts this far after b
  const ahead = Math.max(0, Math.min(aLength, bLength - offset));
  const behind = Math.max(0, Math.min(bLength, offset + aLength - size));
  return ahead + behind;
}

function vermazerBox(p: Point): Box {
  return { x: p.x, y: p.y, width: VERMAZER, height: VERMAZER };
}

// Spec 3D-3: the footprint at the Vermazer's grid position.
function gridBox(maze: Grid, p: Point): Box {
  return vermazerBox({
    x: mod(Math.round(p.x), maze.width),
    y: mod(Math.round(p.y), maze.height),
  });
}

function mazeratBox(p: Point): Box {
  return { x: p.x, y: p.y, width: MAZERAT_W, height: MAZERAT_H };
}

function shotBox(p: Point): Box {
  return { x: p.x, y: p.y, width: SHOT, height: SHOT };
}

function ghostBox(p: Point): Box {
  return { x: p.x, y: p.y, width: GHOST, height: GHOST };
}

function grid(width: number, height: number): Grid {
  return createGrid(width, height, () => "open");
}

// --- The PRNG ------------------------------------------------------------------------------

function values(rng: Rng, n: number): number[] {
  const result: number[] = [];
  let r = rng;
  for (let i = 0; i < n; i++) {
    let v: number;
    [v, r] = nextFloat(r);
    result.push(v);
  }
  return result;
}

// How many draws lead from `before` to `after`; -1 if not 0 to 64.
function drawsUsed(before: Rng, after: Rng): number {
  let r = before;
  for (let n = 0; n <= 64; n++) {
    if (r.state === after.state) return n;
    r = nextFloat(r)[1];
  }
  return -1;
}

const found = new Map<string, Rng>();

// A PRNG whose next values lie in the given ranges [from, to), one range per draw.
function rngIn(...ranges: (readonly [number, number])[]): Rng {
  const key = JSON.stringify(ranges);
  const known = found.get(key);
  if (known !== undefined) return known;
  for (let seed = 0; seed < 20_000_000; seed++) {
    const rng = createRng(seed);
    const v = values(rng, ranges.length);
    if (ranges.every(([from, to], i) => v[i] >= from && v[i] < to)) {
      found.set(key, rng);
      return rng;
    }
  }
  throw new Error(`No PRNG state for ${key}`);
}

// The values that draw direction d as a random one of the 8.
function bucket(d: Dir): readonly [number, number] {
  const b = CLOCKWISE.findIndex((c) => c[0] === d[0] && c[1] === d[1]);
  return [b / 8 + 1e-6, (b + 1) / 8 - 1e-6];
}

const ANY = [0, 1] as const;
const TINY = [0, 1 / 4096] as const; // below every burst chance
const KEEPS = [0, KEEP] as const; // a Mazerat's keep chance succeeds
const HOLDS = [1 / 2, 1] as const; // above every fire chance 2.4 can give
const BURSTS = [F_BURST / 4, F_BURST * 0.99] as const; // below the burst chance at F
const HOLDS_BURST = [F_BURST * 1.01, F_BURST * 1.5] as const; // above it

// --- Games ---------------------------------------------------------------------------------

// An open field that wraps at its edges.
const field = grid(320, 320);
const P = { x: 150, y: 150 };

let mazeratTemplate: Mazerat | undefined;

// A Mazerat that has just appeared, spawned by a lone nest in an open room.
function newMazerat(): Mazerat {
  if (mazeratTemplate !== undefined) return mazeratTemplate;
  const roomGrid = createGrid(64, 48, ({ x, y }) =>
    x === 0 || y === 0 ? "wall" : "open",
  );
  const game = createGame(1, "A9");
  let state: GameState = {
    ...game,
    maze: roomGrid,
    vermazer: { ...game.vermazer, x: 4, y: 4 },
    nests: [{ ...game.nests[0], x: 40, y: 30, hits: 0 }],
    mazerats: [],
    shots: [],
    mazeratShots: [],
  };
  for (let t = 0; t < PATIENCE && state.mazerats.length === 0; t++) {
    state = step(state, NO_INPUT);
  }
  if (state.mazerats.length === 0) throw new Error("No Mazerat appeared");
  mazeratTemplate = state.mazerats[0];
  return mazeratTemplate;
}

// A Mazerat at `p` going d, that takes its first step on the next tick.
function mazerat(p: Point, [dx, dy]: Dir, turn: Turn = 1): Mazerat {
  return { ...newMazerat(), x: p.x, y: p.y, dx, dy, turn };
}

function shot(p: Point, [dx, dy]: Dir): Shot {
  return { x: p.x, y: p.y, dx, dy };
}

interface Setup {
  readonly maze?: Grid;
  readonly vermazer: Point;
  readonly heading?: number;
  readonly skill?: string;
  readonly mazerats?: readonly Mazerat[];
  readonly ghosts?: readonly Ghost[];
  readonly shots?: readonly Shot[];
  readonly mazeratShots?: readonly Shot[];
  readonly rng?: Rng;
  readonly respawn?: number;
}

// A game at `skill` (A1 if not given) in `maze` (the field if not given) with only what the
// setup names: no nests, so nothing is spawned. The Vermazer faces right unless told otherwise.
function arena(setup: Setup): GameState {
  const game = createGame(1, setup.skill ?? "A1");
  return {
    ...game,
    maze: setup.maze ?? field,
    vermazer: {
      ...game.vermazer,
      x: setup.vermazer.x,
      y: setup.vermazer.y,
      heading: setup.heading ?? 0,
    },
    nests: [],
    mazerats: setup.mazerats ?? [],
    ghosts: setup.ghosts ?? [],
    shots: setup.shots ?? [],
    mazeratShots: setup.mazeratShots ?? [],
    rng: setup.rng ?? game.rng,
    respawn: setup.respawn ?? 0,
  };
}

let ghostTemplates: { fresh: Ghost; ready: Ghost } | undefined;

// A ghost that has just appeared from a Mazerat going right, hit on its spear half (its right
// half) by a Vermazer's shot that already covers it, and the same ghost two ticks later, which
// steps on the next tick.
function templates(): { fresh: Ghost; ready: Ghost } {
  if (ghostTemplates !== undefined) return ghostTemplates;
  const at = { x: 150, y: 150 };
  let state = step(
    arena({
      skill: "D1",
      vermazer: { x: 20, y: 20 },
      mazerats: [mazerat(at, RIGHT)],
      shots: [shot({ x: at.x + 2, y: at.y }, DOWN)],
    }),
    NO_INPUT,
  );
  if (state.ghosts?.length !== 1) {
    throw new Error("No ghost appeared from a hit on a Mazerat's spear half");
  }
  const fresh = state.ghosts[0];
  state = step(step(state, NO_INPUT), NO_INPUT);
  ghostTemplates = { fresh, ready: state.ghosts[0] };
  return ghostTemplates;
}

// A ghost at `p` going d that steps on the next tick, not in straight mode unless told so.
function ghost(p: Point, [dx, dy]: Dir, straight = false): Ghost {
  return {
    ...templates().ready,
    x: p.x,
    y: p.y,
    dx,
    dy,
    turn: 1,
    straight,
  };
}

function look(g: Ghost) {
  return {
    x: g.x,
    y: g.y,
    dir: name([g.dx, g.dy]),
    straight: g.straight,
  };
}

function expected(p: Point, d: Dir, straight: boolean) {
  return { x: p.x, y: p.y, dir: name(d), straight };
}

// Steps until the Vermazer's lives go down, at most `limit` ticks; the tick it died on, or
// undefined.
function untilDeath(
  start: GameState,
  limit: number,
  input: InputState = NO_INPUT,
): { dead: GameState; tick: number } | undefined {
  let state = start;
  for (let tick = 1; tick <= limit; tick++) {
    state = step(state, input);
    if (state.lives !== start.lives) return { dead: state, tick };
  }
  return undefined;
}

// Steps a Vermazer who has just died until it is back in play, at most SHORT ticks.
function untilBack(
  dead: GameState,
  input: InputState = NO_INPUT,
): GameState | undefined {
  let state = dead;
  for (let ticks = 1; ticks <= SHORT; ticks++) {
    state = step(state, input);
    if (state.respawn === 0) return state;
  }
  return undefined;
}

// Spec 2.5: the tick after it appears on which a shot takes its k-th step (k >= 1).
function tickOfStep(k: number): number {
  return 5 * Math.floor((k - 1) / 3) + [1, 3, 5][(k - 1) % 3];
}

// Expects the Vermazer's exact footprint at `at` to overlap `box`, and its footprint at the
// grid position not to: the case tells the two apart.
function expectOnlyExactOverlaps(maze: Grid, at: Point, box: Box): void {
  expect(sharedArea(maze, vermazerBox(at), box)).toBeGreaterThan(0);
  expect(sharedArea(maze, gridBox(maze, at), box)).toBe(0);
}

// ===========================================================================================

describe("3D-3 Overlap: a Mazerat that overlaps the Vermazer's exact footprint kills it (2.2)", () => {
  // The Mazerat keeps its way and steps off on the first tick, out of the exact footprint, so
  // only the check after the Vermazer's move (2.4, its order within a tick) finds it there. The
  // Vermazer stands still; the footprint at its grid position never overlaps the Mazerat.
  it.each([
    [
      "0.4 of a cell past its right edge",
      { x: P.x + 0.4, y: P.y },
      { x: P.x + VERMAZER, y: P.y + 1 },
      RIGHT,
    ],
    [
      "0.4 of a cell past its left edge",
      { x: P.x - 0.4, y: P.y },
      { x: P.x - MAZERAT_W, y: P.y + 1 },
      LEFT,
    ],
    [
      "0.3 of a cell past its bottom edge",
      { x: P.x, y: P.y + 0.3 },
      { x: P.x, y: P.y + VERMAZER },
      DOWN,
    ],
    [
      "0.3 of a cell past its top edge",
      { x: P.x, y: P.y - 0.3 },
      { x: P.x, y: P.y - MAZERAT_H },
      UP,
    ],
    [
      "a quarter of a cell each way past its bottom-right corner",
      { x: P.x + 0.25, y: P.y + 0.25 },
      { x: P.x + VERMAZER, y: P.y + VERMAZER },
      DOWN_RIGHT,
    ],
    [
      "0.4 of a cell across the maze's right edge",
      { x: field.width - VERMAZER + 0.4, y: P.y },
      { x: 0, y: P.y + 1 },
      RIGHT,
    ],
    [
      "0.4 of a cell across the maze's bottom edge",
      { x: P.x, y: field.height - VERMAZER + 0.4 },
      { x: P.x, y: 0 },
      DOWN,
    ],
  ] as const)("a Mazerat %s kills it", (_name, at, m, d) => {
    expectOnlyExactOverlaps(field, at, mazeratBox(m));
    const state = arena({
      vermazer: at,
      mazerats: [mazerat(m, d)],
      rng: rngIn(KEEPS, HOLDS),
    });
    const after = step(state, NO_INPUT);
    // Guard: the Mazerat stepped off the exact footprint.
    expect(where(after.mazerats[0])).toEqual({
      x: mod(m.x + d[0], field.width),
      y: mod(m.y + d[1], field.height),
    });
    expect(
      sharedArea(field, vermazerBox(at), mazeratBox(after.mazerats[0])),
    ).toBe(0);
    expect(after.lives).toBe(state.lives - 1);
    expect(after.respawn).toBeGreaterThan(0);
  });

  it("a Mazerat that steps 0.4 of a cell into the exact footprint kills it", () => {
    const at = { x: P.x + 0.4, y: P.y };
    const from = { x: P.x + VERMAZER + 1, y: P.y + 1 };
    // Guard: before its step the Mazerat does not overlap the exact footprint.
    expect(sharedArea(field, vermazerBox(at), mazeratBox(from))).toBe(0);
    const state = arena({
      vermazer: at,
      mazerats: [mazerat(from, LEFT)],
      rng: rngIn(KEEPS, HOLDS),
    });
    const after = step(state, NO_INPUT);
    const to = { x: P.x + VERMAZER, y: P.y + 1 };
    expect(where(after.mazerats[0])).toEqual(to);
    expectOnlyExactOverlaps(field, at, mazeratBox(to));
    expect(after.lives).toBe(state.lives - 1);
    expect(after.respawn).toBeGreaterThan(0);
  });

  it("moving onto a Mazerat that stands still, it dies on the first tick its exact footprint overlaps it", () => {
    // The Mazerat steps down on tick 1 and then waits 10 ticks (2.4), its left column 7 cells
    // right of P. The Vermazer moves right 1/3 cell per tick from P.x + 0.1 (3D-3): after tick
    // 8 its footprint ends at about P.x + 6.77, clear of the Mazerat; after tick 9 at about
    // P.x + 7.1, 0.1 of a cell into it, while its grid position is still P.x + 3.
    let state = arena({
      vermazer: { x: P.x + 0.1, y: P.y },
      mazerats: [mazerat({ x: P.x + VERMAZER + 3, y: P.y + 1 }, DOWN)],
      rng: rngIn(KEEPS, HOLDS),
    });
    const lives = state.lives;
    const forward: InputState = { ...NO_INPUT, forward: 1 };
    for (let tick = 1; tick <= 8; tick++) {
      state = step(state, forward);
      expect(state.lives, `tick ${tick}`).toBe(lives);
      expect(state.respawn, `tick ${tick}`).toBe(0);
    }
    state = step(state, forward);
    expect(state.vermazer.x).toBeCloseTo(P.x + 0.1 + 3, 9);
    expect(Math.round(state.vermazer.x)).toBe(P.x + 3);
    expect(where(state.mazerats[0])).toEqual({
      x: P.x + VERMAZER + 3,
      y: P.y + 2,
    });
    expect(state.lives).toBe(lives - 1);
    expect(state.respawn).toBeGreaterThan(0);
  });

  it.each([
    [
      "along its right edge, its position with a fraction of a row",
      { x: P.x, y: P.y + 0.4 },
      { x: P.x + VERMAZER, y: P.y + 1 },
      RIGHT,
    ],
    [
      "along its bottom edge, its position with a fraction of a column",
      { x: P.x + 0.5, y: P.y },
      { x: P.x + 1, y: P.y + VERMAZER },
      DOWN,
    ],
  ] as const)(
    "a Mazerat sharing only an edge with it does not kill it: %s",
    (_name, at, m, d) => {
      expect(sharedArea(field, vermazerBox(at), mazeratBox(m))).toBe(0);
      let state = arena({
        vermazer: at,
        mazerats: [mazerat(m, d)],
        rng: rngIn(KEEPS, HOLDS),
      });
      const lives = state.lives;
      for (let tick = 1; tick <= 9; tick++) {
        state = step(state, NO_INPUT);
        expect(state.lives, `tick ${tick}`).toBe(lives);
        expect(state.respawn, `tick ${tick}`).toBe(0);
      }
      // Guard: the Mazerat stepped away.
      expect(where(state.mazerats[0])).toEqual({
        x: m.x + d[0],
        y: m.y + d[1],
      });
    },
  );
});

describe("3D-3 Overlap: a Mazerat's shot that overlaps the exact footprint by a fraction of a cell kills it (2.5)", () => {
  // Each shot flies past the Vermazer's footprint at its grid position, sharing only an edge
  // with it, but overlaps its exact footprint by a fraction of a cell. It enters the exact
  // footprint on its k-th step, so it kills on the tick of that step and is gone.
  it.each([
    [
      "down, 0.4 of a cell inside its right edge",
      { x: P.x + 0.4, y: P.y },
      { x: P.x + VERMAZER, y: P.y - 12 },
      DOWN,
      11,
    ],
    [
      "up, 0.4 of a cell inside its left edge",
      { x: P.x - 0.4, y: P.y },
      { x: P.x - SHOT, y: P.y + 15 },
      UP,
      12,
    ],
    [
      "right, 0.3 of a cell inside its top edge",
      { x: P.x, y: P.y - 0.3 },
      { x: P.x - 12, y: P.y - SHOT },
      RIGHT,
      11,
    ],
    [
      "left, 0.3 of a cell inside its bottom edge",
      { x: P.x, y: P.y + 0.3 },
      { x: P.x + 13, y: P.y + VERMAZER },
      LEFT,
      10,
    ],
    [
      "up-left, a quarter of a cell inside its bottom-right corner",
      { x: P.x + 0.25, y: P.y + 0.25 },
      { x: P.x + VERMAZER + 10, y: P.y + VERMAZER + 10 },
      UP_LEFT,
      10,
    ],
  ] as const)(
    "a shot flying %s kills it on the tick it enters the exact footprint",
    (_name, at, start, d, k) => {
      const enters = { x: start.x + k * d[0], y: start.y + k * d[1] };
      expectOnlyExactOverlaps(field, at, shotBox(enters));
      const before = { x: enters.x - d[0], y: enters.y - d[1] };
      expect(sharedArea(field, vermazerBox(at), shotBox(before))).toBe(0);
      const state = arena({ vermazer: at, mazeratShots: [shot(start, d)] });
      const death = untilDeath(state, 40);
      expect(death?.tick).toBe(tickOfStep(k));
      expect(death?.dead.lives).toBe(state.lives - 1);
      expect(death?.dead.respawn).toBeGreaterThan(0);
      expect(death?.dead.mazeratShots).toEqual([]);
    },
  );

  it("a shot that already overlaps the exact footprint by 0.4 of a cell hits it at once, without moving", () => {
    const at = { x: P.x + 0.4, y: P.y };
    const s = { x: P.x + VERMAZER, y: P.y + 1 };
    expectOnlyExactOverlaps(field, at, shotBox(s));
    const state = arena({ vermazer: at, mazeratShots: [shot(s, RIGHT)] });
    const after = step(state, NO_INPUT);
    expect(after.lives).toBe(state.lives - 1);
    expect(after.respawn).toBeGreaterThan(0);
    expect(after.mazeratShots).toEqual([]);
  });

  it("is hit where it stood at the start of the tick: a shot it moves away from still hits", () => {
    // Shots move and hit before the Vermazer moves (2.4). The shot already overlaps the exact
    // footprint by 0.4 of a cell; the Vermazer moves left, off it, on the same tick.
    const at = { x: P.x + 0.4, y: P.y };
    const state = arena({
      vermazer: at,
      heading: 180,
      mazeratShots: [shot({ x: P.x + VERMAZER, y: P.y + 1 }, DOWN)],
    });
    const after = step(state, { ...NO_INPUT, forward: 1 });
    expect(after.lives).toBe(state.lives - 1);
    expect(where(after.vermazer)).toEqual(at);
  });

  it.each([
    [
      "down along its right edge, its position with a fraction of a row",
      { x: P.x, y: P.y + 0.5 },
      { x: P.x + VERMAZER, y: P.y - 12 },
      DOWN,
    ],
    [
      "right along its bottom edge, its position with a fraction of a column",
      { x: P.x + 0.5, y: P.y },
      { x: P.x - 12, y: P.y + VERMAZER },
      RIGHT,
    ],
  ] as const)(
    "a shot flying %s, sharing only an edge with it, does not hurt it",
    (_name, at, start, d) => {
      let state = arena({ vermazer: at, mazeratShots: [shot(start, d)] });
      const lives = state.lives;
      for (let tick = 1; tick <= 30; tick++) {
        state = step(state, NO_INPUT);
        expect(state.lives, `tick ${tick}`).toBe(lives);
        expect(state.respawn, `tick ${tick}`).toBe(0);
      }
      // Guard: the shot flew on past the Vermazer, 18 steps in 30 ticks (2.5).
      expect(state.mazeratShots.map(where)).toEqual([
        { x: start.x + 18 * d[0], y: start.y + 18 * d[1] },
      ]);
    },
  );
});

describe("3D-3 Overlap: a ghost's step is blocked by the Vermazer's exact footprint (2.4)", () => {
  // A ghost at G in straight mode going down-right tries that way first, without drawing
  // anything (2.4 step 2). When it is open it moves there and stays in straight mode; when it
  // is blocked straight mode turns off and it tries down next (turning clockwise).
  const G = { x: 150, y: 150 };
  const DIAGONAL = { x: G.x + 1, y: G.y + 1 };

  function tryDownRight(at: Point, respawn = 0): GameState {
    return step(
      arena({
        skill: "D1",
        vermazer: at,
        ghosts: [ghost(G, DOWN_RIGHT, true)],
        respawn,
      }),
      NO_INPUT,
    );
  }

  it.each([
    ["0.4 of a cell to the left", { x: G.x + 2.6, y: G.y + 2 }],
    ["0.4 of a cell upward", { x: G.x + 2, y: G.y + 2.6 }],
  ] as const)(
    "a diagonal step overlapping the exact footprint by %s is blocked",
    (_name, at) => {
      expectOnlyExactOverlaps(field, at, ghostBox(DIAGONAL));
      const before = arena({ skill: "D1", vermazer: at });
      const after = tryDownRight(at);
      expect(look(after.ghosts[0])).toEqual(
        expected({ x: G.x, y: G.y + 1 }, DOWN, false),
      );
      // Touching a ghost does not kill (2.4).
      expect(after.respawn).toBe(0);
      expect(after.lives).toBe(before.lives);
    },
  );

  it("a step that shares only an edge with the exact footprint is not blocked", () => {
    const at = { x: G.x + 3, y: G.y + 2.5 };
    expect(sharedArea(field, vermazerBox(at), ghostBox(DIAGONAL))).toBe(0);
    const after = tryDownRight(at);
    expect(look(after.ghosts[0])).toEqual(expected(DIAGONAL, DOWN_RIGHT, true));
  });

  it("the exact footprint does not block a ghost while the Vermazer is out of play", () => {
    const after = tryDownRight({ x: G.x + 2.6, y: G.y + 2 }, 60);
    expect(look(after.ghosts[0])).toEqual(expected(DIAGONAL, DOWN_RIGHT, true));
  });

  it("a step across the maze's right edge onto the exact footprint is blocked", () => {
    // The Vermazer at x = width - 0.4 covers the last 0.4 of a column and, across the edge,
    // columns 0 to 3.6; its grid position is column 0. The ghost going right in straight mode
    // would move into the last two columns; it is blocked and turns to down-right, which
    // shares only an edge with the Vermazer.
    const at = { x: field.width - 0.4, y: G.y - 3 };
    const from = { x: field.width - 3, y: G.y };
    const right = { x: field.width - 2, y: G.y };
    expectOnlyExactOverlaps(field, at, ghostBox(right));
    const after = step(
      arena({
        skill: "D1",
        vermazer: at,
        ghosts: [ghost(from, RIGHT, true)],
      }),
      NO_INPUT,
    );
    expect(look(after.ghosts[0])).toEqual(
      expected({ x: field.width - 2, y: G.y + 1 }, DOWN_RIGHT, false),
    );
  });
});

describe("3D-3 Overlap: a ghost's burst test uses the exact footprint, its distances the grid position (2.4)", () => {
  // The Vermazer at (100.4, 100.4) has its grid position at (100, 100); its exact footprint
  // reaches 0.4 of a cell past the right and bottom edges of the footprint there. Measured from
  // the grid position, each ghost has X + Y = 3 and P a diagonal, and the one step in P
  // overlaps only the exact footprint, so it draws the burst chance (2.4 sub-step 1.1).
  const at = { x: 100.4, y: 100.4 };
  const CASES = [
    // dx = -5, dy = 2: P is down-left, X = 2, Y = 1.
    ["down-left", { x: 105, y: 98 }, DOWN_LEFT],
    // dx = 2, dy = -5: P is up-right, X = 1, Y = 2.
    ["up-right", { x: 98, y: 105 }, UP_RIGHT],
  ] as const;

  it.each(CASES)(
    "toward the Vermazer %s: on a draw below the chance the ghost bursts and the Vermazer dies",
    (_name, g, p) => {
      expectOnlyExactOverlaps(
        field,
        at,
        ghostBox({ x: g.x + p[0], y: g.y + p[1] }),
      );
      const state = arena({
        skill: "F1",
        vermazer: at,
        ghosts: [ghost(g, LEFT)],
        rng: rngIn(BURSTS, ANY),
      });
      const after = step(state, NO_INPUT);
      expect(after.ghosts).toEqual([]);
      expect(after.lives).toBe(state.lives - 1);
      expect(after.respawn).toBeGreaterThan(0);
      expect(drawsUsed(state.rng, after.rng)).toBe(1);
    },
  );

  it.each(CASES)(
    "toward the Vermazer %s: on a draw above the chance, P is blocked by the exact footprint and it draws a random direction",
    (_name, g) => {
      // The random direction is up for the first case and left for the second; each is open.
      const state = arena({
        skill: "F1",
        vermazer: at,
        ghosts: [ghost(g, LEFT)],
        rng: rngIn(HOLDS_BURST, bucket(g.x > 100 ? UP : LEFT)),
      });
      const after = step(state, NO_INPUT);
      expect(after.lives).toBe(state.lives);
      expect(after.respawn).toBe(0);
      expect(drawsUsed(state.rng, after.rng)).toBe(2);
      const d = g.x > 100 ? UP : LEFT;
      expect(look(after.ghosts[0])).toEqual(
        expected({ x: g.x + d[0], y: g.y + d[1] }, d, false),
      );
    },
  );

  it("draws no burst chance when the step in P shares only an edge with the exact footprint", () => {
    // The Vermazer at (100, 100.4): the same grid position, but its exact footprint ends at
    // column 104, where the step down-left to (104, 99) starts. So Y = 1 (2.4 sub-step 1.2): the
    // candidate is left, which is open.
    const edge = { x: 100, y: 100.4 };
    const g = { x: 105, y: 98 };
    expect(
      sharedArea(field, vermazerBox(edge), ghostBox({ x: 104, y: 99 })),
    ).toBe(0);
    const state = arena({
      skill: "Z1",
      vermazer: edge,
      ghosts: [ghost(g, LEFT)],
      rng: rngIn(TINY),
    });
    const after = step(state, NO_INPUT);
    expect(after.lives).toBe(state.lives);
    expect(look(after.ghosts[0])).toEqual(
      expected({ x: 104, y: 98 }, LEFT, false),
    );
    expect(drawsUsed(state.rng, after.rng)).toBe(0);
  });
});

// Spec 2.10: the start position of the block in column `col` and row `row` of blocks, block
// (0, 0) being the one whose left wall line is at x = WALL_X and top wall line at y = WALL_Y.
function blockStart(maze: Grid, col: number, row: number): Point {
  const cols = maze.width / BLOCK_W;
  const rows = maze.height / BLOCK_H;
  return {
    x: mod(WALL_X + mod(col, cols) * BLOCK_W + 6, maze.width),
    y: mod(WALL_Y + mod(row, rows) * BLOCK_H + 4, maze.height),
  };
}

// A Mazerat's shot on the cell 1 right and 1 down from the Vermazer's grid position: it
// overlaps both the exact footprint and the one there, and kills on the next tick.
function killer(maze: Grid, at: Point): Shot {
  const box = gridBox(maze, at);
  return shot({ x: box.x + 1, y: box.y + 1 }, RIGHT);
}

describe("2.2 Vermazer / 3D-3: the respawn order is from the grid position where it died", () => {
  // An open maze of 16 x 20 blocks with nothing in it but the shot that kills the Vermazer: the
  // farthest block from where it died is safe, 8 columns and 10 rows away (2.2).
  const maze = grid(256, 240);

  it.each([
    // [where it dies, the block of its grid position (column, row)]
    [
      "x half a cell before block column 4, rounding up",
      { x: 71.5, y: 70 },
      [4, 5],
    ],
    ["x 0.4 of a cell before it, rounding down", { x: 71.4, y: 70 }, [3, 5]],
    [
      "y half a cell before block row 6, rounding up",
      { x: 62, y: 77.5 },
      [3, 6],
    ],
    ["y 0.4 of a cell before it, rounding down", { x: 62, y: 77.4 }, [3, 5]],
    [
      "both half a cell before block (0, 0), across the maze edges from block (15, 19)",
      { x: WALL_X - 0.5, y: WALL_Y - 0.5 },
      [0, 0],
    ],
    [
      "both 0.6 of a cell before block (0, 0), so in block (15, 19)",
      { x: WALL_X - 0.6, y: WALL_Y - 0.6 },
      [15, 19],
    ],
  ] as const)(
    "dying %s, it comes back in the block farthest from that",
    (_n, at, [col, row]) => {
      // Guard: the block of the grid position is the one named.
      const g = gridBox(maze, at);
      expect(Math.floor(mod(g.x - WALL_X, 256) / BLOCK_W)).toBe(col);
      expect(Math.floor(mod(g.y - WALL_Y, 240) / BLOCK_H)).toBe(row);
      const state = arena({
        maze,
        vermazer: at,
        mazeratShots: [killer(maze, at)],
      });
      const death = untilDeath(state, 1);
      expect(death).toBeDefined();
      if (death === undefined) return;
      expect(where(death.dead.vermazer)).toEqual(at);
      const back = untilBack(death.dead);
      expect(back).toBeDefined();
      expect(where(back?.vermazer ?? at)).toEqual(
        blockStart(maze, col + 8, row + 10),
      );
    },
  );
});

describe("3D-3 Start and respawn: the respawn heading is that of the first open side of its room", () => {
  // Spec 3D-3: the heading of each side of a room, in the order the start heading tries them.
  const HEADINGS: Record<Side, number> = {
    right: 0,
    bottom: 90,
    left: 180,
    top: 270,
  };
  const ORDER: readonly Side[] = ["right", "bottom", "left", "top"];

  // The Vermazer dies at the start of room (0, 0), facing 123 degrees, so it comes back at the
  // start of room (8, 10), the farthest (2.2). Turning and moving are held all along: while it
  // is out of play the turn is ignored, and on the tick it comes back it is not yet in play in
  // the move stage (2.4), so it comes back with the room's heading exactly.
  it.each<[string, Side[], number]>([
    ["right only", ["right"], 0],
    ["bottom only", ["bottom"], 90],
    ["left only", ["left"], 180],
    ["top only", ["top"], 270],
    ["left and top", ["left", "top"], 180],
    ["bottom and top", ["bottom", "top"], 90],
    ["right, bottom, left and top", ["right", "bottom", "left", "top"], 0],
  ])("a room open on the %s faces %d", (_name, sides, heading) => {
    const there: Room = room(8, 10);
    const maze = treeMaze(
      sides.map((s) => join(there.c, there.r, s)),
      [there],
    );
    // Guard: the room's open sides are the ones named.
    expect([...sidesOf(maze, there)].sort()).toEqual([...sides].sort());
    expect(HEADINGS[ORDER.find((s) => sides.includes(s)) ?? "right"]).toBe(
      heading,
    );
    const at = startIn(room(0, 0));
    const held: InputState = { ...NO_INPUT, forward: 1, strafe: 1, turn: 7 };
    const state = arena({
      maze,
      vermazer: at,
      heading: 123,
      mazeratShots: [killer(maze, at)],
    });
    const death = untilDeath(state, 1, held);
    expect(death).toBeDefined();
    if (death === undefined) return;
    expect(death.dead.vermazer.heading).toBe(123);
    const back = untilBack(death.dead, held);
    expect(back).toBeDefined();
    if (back === undefined) return;
    expect(where(back.vermazer)).toEqual(startIn(there));
    expect(back.vermazer.heading).toBe(heading);
    // On the next tick it is in play and turns from there.
    const next = step(back, { ...NO_INPUT, turn: 7 });
    expect(next.vermazer.heading).toBeCloseTo(heading + 7, 9);
  });

  it.each([1, 2, 3, 42, 77])(
    "in a generated maze, it comes back facing the first open side of its room (seed %d)",
    (seed) => {
      const game = createGame(seed);
      const state: GameState = {
        ...game,
        nests: [],
        mazerats: [],
        vermazer: { ...game.vermazer, heading: 200 },
        mazeratShots: [killer(game.maze, game.vermazer)],
      };
      const death = untilDeath(state, 1);
      expect(death).toBeDefined();
      if (death === undefined) return;
      const back = untilBack(death.dead);
      expect(back).toBeDefined();
      if (back === undefined) return;
      const open = sidesOf(back.maze, roomOfCell(back.vermazer));
      const first = ORDER.find((s) => open.includes(s));
      expect(first).toBeDefined();
      expect(back.vermazer.heading).toBe(HEADINGS[first ?? "right"]);
    },
  );
});

describe("3D-7 Maze guide: the Vermazer's room is the room of its grid position", () => {
  // Along row 5: room 2 (3 open sides: left, right, top), room 3 (2), room 4 (3: left, right,
  // bottom), room 5 (2), and the target in room 6. Above room 2, room (2, 4) opens left, right
  // and down. From room (2, 5) the guide is its own right side; from room (3, 5) it is room
  // (4, 5)'s right side; from room (2, 4) it is its own bottom side.
  const maze = treeMaze(
    [
      join(1, 5, "right"),
      join(2, 5, "right"),
      join(2, 5, "top"),
      join(3, 5, "right"),
      join(4, 5, "right"),
      join(4, 5, "bottom"),
      join(5, 5, "right"),
      join(1, 4, "right"),
      join(2, 4, "right"),
    ],
    [room(2, 5), room(3, 5), room(4, 5), room(5, 5), room(2, 4)],
  );
  const NEVER = Number.MAX_SAFE_INTEGER;
  const nest = nestIn(room(6, 5));

  function guideAt(at: Point) {
    const base = arena({ maze, vermazer: at });
    const state: GameState = {
      ...base,
      nests: [{ ...createGame(1).nests[0], ...nest, hits: 0, wait: NEVER }],
    };
    return guide.mazeGuide(state);
  }

  // The x of room (3, 5)'s left wall line, and the y of room (2, 5)'s top wall line. The
  // Vermazer's cell 2 right of its grid position is on that line, in room (3, 5)'s block, when
  // the grid position is 2 left of it.
  const L = leftLine(room(3, 5));
  const T = topLine(room(2, 5));
  const inRow = startIn(room(2, 5)).y;
  const inColumn = startIn(room(2, 5)).x;

  it.each([
    [
      "x 2.4 left of room 3's wall line, rounding to 2 left",
      { x: L - 2.4, y: inRow },
      room(3, 5),
      room(4, 5),
      "right",
    ],
    [
      "x 2.5 left of it, rounding half up to 2 left",
      { x: L - 2.5, y: inRow },
      room(3, 5),
      room(4, 5),
      "right",
    ],
    [
      "x 2.6 left of it, rounding to 3 left",
      { x: L - 2.6, y: inRow },
      room(2, 5),
      room(2, 5),
      "right",
    ],
    [
      "y 2.4 above room (2, 5)'s top wall line",
      { x: inColumn, y: T - 2.4 },
      room(2, 5),
      room(2, 5),
      "right",
    ],
    [
      "y 2.6 above it",
      { x: inColumn, y: T - 2.6 },
      room(2, 4),
      room(2, 4),
      "bottom",
    ],
  ] as const)(
    "with the Vermazer at %s, the path starts in the room of its grid position",
    (_name, at, from, guideRoom, exit) => {
      // Guard: the cell 2 right and 2 down from the grid position is in `from`.
      const g = gridBox(maze, at);
      expect(roomOfCell({ x: g.x + 2, y: g.y + 2 })).toEqual(from);
      const found = guideAt(at);
      expect(found).toBeDefined();
      expect(found?.path[0]).toEqual(roomCell(from));
      expect(found?.path[found.path.length - 1]).toEqual(roomCell(room(6, 5)));
      expect(found?.room).toEqual(roomCell(guideRoom));
      expect(found?.exit).toBe(exit);
    },
  );
});
