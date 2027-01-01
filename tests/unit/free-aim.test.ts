import { describe, expect, it } from "vitest";
import { cellAt, createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-3 (Firing) and 3D-12.1 WP 11: free-aim shots. This ends the interim firing of 3D-12
// (the shot of 2.5 in the one of the 8 directions nearest the heading, from the grid position).
//
// - On a tick when fire is held, fast is not held and at least 13 ticks have passed since its
//   last shot (2.5), the Vermazer fires one shot along its heading θ, after this tick's turn and
//   move. The shot is 2 x 2; its centre is the Vermazer's centre (x + 2, y + 2, from its exact
//   position) plus t · (cos θ, sin θ), t = 3 / max(|cos θ|, |sin θ|), so the two footprints share
//   at most an edge. If the shot's footprint there overlaps a wall cell, no shot is fired and no
//   time is used.
// - It moves 0.6 cells per tick along its direction, on every tick from the tick after it
//   appears, one axis at a time, x first, then y. If its footprint on an axis would overlap a
//   wall cell, that axis is blocked: with bouncing off or no bounces left the shot disappears
//   where it stood at the start of the tick; within 10° of head-on it disappears the same way
//   whatever bounces it has left; otherwise it bounces: that axis's part of its direction is
//   reversed, it keeps its place on that axis, and one bounce is used.
// - With bouncing on (G-L, Q-Z, 2.6) every shot the Vermazer fires draws N, 1 to 8, with one
//   `nextFloat` from `state.rng`; with it off no draw is made. The tests do not assume which
//   value gives which N: they measure it, per eighth of the PRNG's range.
// - Hits, in the first stage of every tick (2.4): a shot whose footprint already overlaps an
//   entity hits it and does not move; otherwise it moves and hits what it overlaps at its new
//   place. Overlap is sharing an area greater than zero, with wrap-around. The first of nests,
//   Mazerats, ghosts and the Vermazer (2.5) is hit. A shot over both halves of a Mazerat hits
//   the half it overlaps by the larger area, the face half on a tie (2.4: with ghosts on, a hit
//   only on the spear half leaves a ghost on the face half). From its first bounce on, the shot
//   kills the Vermazer, including in the hit check at its new place on the tick of the bounce.
//
// The shots in flight are `state.shots`, each with its position (`x`, `y`, the top-left corner
// of its 2 x 2 footprint, real numbers in cells, 0 <= x < width and 0 <= y < height) and its
// direction (`dx`, `dy`), the unit vector (cos θ, sin θ) with the parts a bounce reversed. How a
// shot keeps its bounces is the implementation's. Where a test puts a shot into the state, it
// is plain data { x, y, dx, dy } with no bounces, as in the earlier tests of 2.4 and 2.5.
// Positions are compared to 9 decimal places; the test's own model checks that its layouts are
// at least 0.05 cells from every edge case, so that rounding cannot change what happens.
//
// Spec 3D-11 (Modules): WP 11 removes the slides of the Vermazer's shots from `motion`.

type Shot = GameState["shots"][number];
type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Flying {
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
}

const VERMAZER = 4; // the Vermazer's footprint is VERMAZER x VERMAZER cells (2.10)
const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)
const SPEED = 0.6; // cells per tick (3D-3)
const HEAD_ON = 10; // degrees (3D-3)
const FIRE_TICKS = 13; // 2.5
const MOST = 8; // 2.5: N is at most 8
const SAFE = 0.05; // the least distance from an edge case in the tests' layouts
const PATIENCE = 10 * 60 * 60; // ten minutes of ticks, the longest a test waits for a spawn
const NEVER = Number.MAX_SAFE_INTEGER; // a nest's wait that never runs out
const PLACES = 9; // decimal places positions are compared to

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
// Spec 2.6: the letters with bouncing shots.
const BOUNCING = [..."GHIJKLQRSTUVWXYZ"];

function rad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The signed distance from a to b along an axis that wraps after `size`, the short way round.
function delta(a: number, b: number, size: number): number {
  const d = mod(b - a, size);
  return d > size / 2 ? d - size : d;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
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

// A grid whose walls are where `wall` says.
function walled(
  width: number,
  height: number,
  wall: (p: Point) => boolean,
): Grid {
  return createGrid(width, height, (p) => (wall(p) ? "wall" : "open"));
}

// The length two spans share on an axis that wraps after `size`: [a, a + aLength) and
// [b, b + bLength), with real ends.
function shared(
  a: number,
  aLength: number,
  b: number,
  bLength: number,
  size: number,
): number {
  const d = mod(a - b, size);
  const after = Math.max(0, Math.min(d + aLength, bLength) - d);
  const e = d - size;
  const before = Math.max(0, Math.min(e + aLength, bLength) - Math.max(e, 0));
  return after + before;
}

// Spec 3D-3: the area two footprints share, with wrap-around. Overlap is an area above 0.
function area(maze: Grid, a: Box, b: Box): number {
  return (
    shared(a.x, a.width, b.x, b.width, maze.width) *
    shared(a.y, a.height, b.y, b.height, maze.height)
  );
}

function shotBox(p: Point): Box {
  return { x: p.x, y: p.y, width: SHOT, height: SHOT };
}

function vermazerBox(p: Point): Box {
  return { x: p.x, y: p.y, width: VERMAZER, height: VERMAZER };
}

// Spec 3D-3: how far a footprint at p is from overlapping a wall cell on the axis that moves:
// the least, over the wall cells it would overlap with any part of its real span, of how deep it
// is in them. Negative when it overlaps none. Used for the tests' own margins.
function wallDepth(maze: Grid, p: Point, size = SHOT): number {
  let deepest = -Infinity;
  for (let y = Math.floor(p.y) - 1; y <= Math.ceil(p.y + size); y++) {
    for (let x = Math.floor(p.x) - 1; x <= Math.ceil(p.x + size); x++) {
      if (cellAt(maze, { x, y }) !== "wall") continue;
      const across = Math.min(p.x + size, x + 1) - Math.max(p.x, x);
      const down = Math.min(p.y + size, y + 1) - Math.max(p.y, y);
      deepest = Math.max(deepest, Math.min(across, down));
    }
  }
  return deepest;
}

// Spec 3D-3: whether a shot's footprint at p overlaps a wall cell. The test's own check that its
// layouts keep SAFE away from an edge case is made in `modelTick`.
function onWall(maze: Grid, p: Point): boolean {
  return wallDepth(maze, p) > 0;
}

// --- The test's own model of 3D-3 ----------------------------------------------------------

// Where a shot fired along `heading` by the Vermazer at v starts, not wrapped.
function startOf(v: Point, heading: number): Point {
  const c = Math.cos(rad(heading));
  const s = Math.sin(rad(heading));
  const t = 3 / Math.max(Math.abs(c), Math.abs(s));
  return { x: v.x + 2 + t * c - 1, y: v.y + 2 + t * s - 1 };
}

function wrapped(maze: Grid, p: Point): Point {
  return { x: mod(p.x, maze.width), y: mod(p.y, maze.height) };
}

interface Modelled {
  readonly shot?: Flying;
  readonly bounces: number;
  /** The axes it bounced on this tick, in order. */
  readonly bounced: readonly ("x" | "y")[];
  /** It disappeared this tick at a wall: blocked with no bounces left, or head-on. */
  readonly stopped: boolean;
}

// One tick of a shot at s with `left` bounces left, walls only. Throws when a layout comes within
// SAFE of an edge case.
function modelTick(maze: Grid, s: Flying, left: number): Modelled {
  let { x, y, dx, dy } = s;
  let bounces = left;
  const bounced: ("x" | "y")[] = [];
  for (const axis of ["x", "y"] as const) {
    const next =
      axis === "x" ? { x: x + SPEED * dx, y } : { x, y: y + SPEED * dy };
    const depth = wallDepth(maze, next);
    if (Math.abs(depth) < SAFE) {
      throw new Error(`The test's layout is too near an edge case at ${axis}`);
    }
    if (depth <= 0) {
      x = next.x;
      y = next.y;
      continue;
    }
    const along = axis === "x" ? Math.abs(dx) : Math.abs(dy);
    const across = axis === "x" ? Math.abs(dy) : Math.abs(dx);
    const headOn = across <= Math.tan(rad(HEAD_ON)) * along;
    if (bounces === 0 || headOn) {
      return { bounces, bounced, stopped: true };
    }
    if (axis === "x") dx = -dx;
    else dy = -dy;
    bounces--;
    bounced.push(axis);
  }
  return {
    shot: { ...wrapped(maze, { x, y }), dx, dy },
    bounces,
    bounced,
    stopped: false,
  };
}

// The shot fired along `heading` from v with n bounces, walls only: where it is after the tick
// it appears (path[0]) and after each tick after that while it is there, at most `limit` places.
function model(
  maze: Grid,
  v: Point,
  heading: number,
  n: number,
  limit = 2000,
): { path: Flying[]; bounceTicks: number[]; ended: boolean } {
  const start = wrapped(maze, startOf(v, heading));
  const path: Flying[] = [
    { ...start, dx: Math.cos(rad(heading)), dy: Math.sin(rad(heading)) },
  ];
  const bounceTicks: number[] = [];
  let left = n;
  while (path.length < limit) {
    const m = modelTick(maze, path[path.length - 1], left);
    if (m.shot === undefined) return { path, bounceTicks, ended: true };
    if (m.bounced.length > 0) bounceTicks.push(path.length);
    left = m.bounces;
    path.push(m.shot);
  }
  return { path, bounceTicks, ended: false };
}

// --- Reading the game -----------------------------------------------------------------------

function look(s: Shot): Flying {
  return { x: s.x, y: s.y, dx: s.dx, dy: s.dy };
}

function expectAt(actual: Flying, expected: Flying, what: string): void {
  expect(actual.x, `${what}: x`).toBeCloseTo(expected.x, PLACES);
  expect(actual.y, `${what}: y`).toBeCloseTo(expected.y, PLACES);
  expect(actual.dx, `${what}: dx`).toBeCloseTo(expected.dx, PLACES);
  expect(actual.dy, `${what}: dy`).toBeCloseTo(expected.dy, PLACES);
}

function expectPlace(actual: Point, expected: Point, what: string): void {
  expect(actual.x, `${what}: x`).toBeCloseTo(expected.x, PLACES);
  expect(actual.y, `${what}: y`).toBeCloseTo(expected.y, PLACES);
}

// --- The PRNG ------------------------------------------------------------------------------

// How many draws lead from `before` to `after`; -1 if not 0 to 16.
function drawsUsed(before: Rng, after: Rng): number {
  let r = before;
  for (let n = 0; n <= 16; n++) {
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
    let rng = createRng(seed);
    let ok = true;
    for (const [from, to] of ranges) {
      let v: number;
      [v, rng] = nextFloat(rng);
      if (v < from || v >= to) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const first = createRng(seed);
      found.set(key, first);
      return first;
    }
  }
  throw new Error(`No PRNG state for ${key}`);
}

// --- Games ---------------------------------------------------------------------------------

interface Setup {
  readonly maze?: Grid;
  readonly vermazer?: Point & { readonly heading?: number };
  readonly skill?: string;
  readonly rng?: Rng;
  readonly nests?: readonly Point[];
  readonly mazerats?: readonly Mazerat[];
  readonly ghosts?: readonly Ghost[];
  readonly shots?: readonly Shot[];
}

const field = grid(240, 240);
const V = { x: 100, y: 80 };
// Walls on each side of V, placed so that no shot fired from V comes within SAFE of an edge
// case at them.
const EAST = 128;
const WEST = 63;
const SOUTH = 108;
const NORTH = 43;

// A game at `skill` (A1 if not given) in `maze` (the open field if not given) with the Vermazer
// at `vermazer` (V facing heading 0 if not given), in play, and only what the setup names. Nests
// are copies of a new game's nest whose wait never runs out. With no nests, Mazerats or ghosts,
// only a shot's bounce draw draws from the PRNG.
function arena(setup: Setup = {}): GameState {
  const game = createGame(1, setup.skill ?? "A1");
  return {
    ...game,
    maze: setup.maze ?? field,
    vermazer: { ...game.vermazer, heading: 0, ...(setup.vermazer ?? V) },
    nests: (setup.nests ?? []).map((h) => ({
      ...game.nests[0],
      x: h.x,
      y: h.y,
      hits: 0,
      wait: NEVER,
    })),
    mazerats: setup.mazerats ?? [],
    ghosts: setup.ghosts ?? [],
    shots: setup.shots ?? [],
    mazeratShots: [],
    rng: setup.rng ?? game.rng,
    respawn: 0,
  };
}

// This tick's input that turns the Vermazer in `state` to face `heading` and holds fire.
function fireAt(
  state: GameState,
  heading: number,
  keys: Partial<InputState> = {},
): InputState {
  return {
    ...NO_INPUT,
    turn: heading - state.vermazer.heading,
    fire: true,
    ...keys,
  };
}

interface Followed {
  /** The state after the tick the shot was fired on (states[0]), then after each later tick. */
  readonly states: GameState[];
  /** The shot after each of those ticks while it is there. */
  readonly path: Flying[];
  /** It was gone by the end. */
  readonly ended: boolean;
}

// Fires along `heading` on the first tick, then holds nothing, and follows the one shot fired
// for at most `ticks` ticks after that, or until it is gone. `change`, if given, may change the
// state after a tick (0 being the tick it was fired on).
function follow(
  begin: GameState,
  heading: number,
  ticks = 400,
  change?: (s: GameState, tick: number) => GameState,
): Followed {
  const states: GameState[] = [];
  const path: Flying[] = [];
  let s = step(begin, fireAt(begin, heading));
  for (let tick = 0; tick <= ticks; tick++) {
    if (tick > 0) s = step(s, NO_INPUT);
    if (change) s = change(s, tick);
    states.push(s);
    expect(s.shots.length, `tick ${tick}`).toBeLessThanOrEqual(1);
    if (s.shots.length === 0) {
      expect(tick, "no shot was fired").toBeGreaterThan(0);
      return { states, path, ended: true };
    }
    path.push(look(s.shots[0]));
  }
  return { states, path, ended: false };
}

// --- Bounces: which draw gives which N (2.5) -------------------------------------------------

// A corridor 400 cells long, open from row 1 to row 8, with walls on rows 0 and 9: a shot fired
// along heading 30 bounces off them, away from the Vermazer at its left end.
const corridor = walled(400, 10, ({ y }) => y === 0 || y === 9);
const IN_CORRIDOR = { x: 10, y: 2 };

function low(b: number): readonly [number, number] {
  return [b / 8, b / 8 + 1 / 64];
}

function high(b: number): readonly [number, number] {
  return [(b + 1) / 8 - 1 / 64, (b + 1) / 8];
}

// How often a shot bounces in the corridor for a draw in `r`.
function bouncesFor(r: readonly [number, number]): number {
  const { path, ended } = follow(
    arena({
      maze: corridor,
      vermazer: IN_CORRIDOR,
      skill: "G1",
      rng: rngIn(r),
    }),
    30,
    2000,
  );
  expect(ended, "the corridor's shot never stopped").toBe(true);
  return path.filter(
    (p, i) => i > 0 && Math.sign(p.dy) !== Math.sign(path[i - 1].dy),
  ).length;
}

let table: number[] | undefined;

// N for a draw in the bottom of each eighth of the PRNG's range.
function bounceTable(): number[] {
  table ??= range(0, 7).map((b) => bouncesFor(low(b)));
  return table;
}

// A PRNG whose next draw gives a shot n bounces.
function rngFor(n: number): Rng {
  const b = bounceTable().indexOf(n);
  if (b < 0) throw new Error(`No draw gives ${n} bounces`);
  return rngIn(low(b));
}

// --- Mazerats and ghosts --------------------------------------------------------------------

let mazeratTemplate: Mazerat | undefined;

// A Mazerat that has just appeared, spawned by a lone nest in an open room.
function newMazerat(): Mazerat {
  if (mazeratTemplate !== undefined) return mazeratTemplate;
  const room = walled(64, 48, ({ x, y }) => x === 0 || y === 0);
  const game = createGame(1, "A9");
  let state: GameState = {
    ...game,
    maze: room,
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

// A Mazerat at `p` going (dx, dy), that takes its first step on the next tick. Its turning
// sense, which it keeps (2.4), tells two of them apart.
function mazerat(
  p: Point,
  dx: -1 | 0 | 1,
  dy: -1 | 0 | 1,
  turn: Mazerat["turn"] = 1,
): Mazerat {
  return { ...newMazerat(), x: p.x, y: p.y, dx, dy, turn };
}

let ghostTemplate: Ghost | undefined;

// A ghost that has just appeared: from a Mazerat going right hit on its spear half (its right
// half) by a Mazerat's shot that already covers it (2.4).
function newGhost(): Ghost {
  if (ghostTemplate !== undefined) return ghostTemplate;
  const at = { x: 150, y: 150 };
  const begin = arena({ skill: "D1", mazerats: [mazerat(at, 1, 0)] });
  const after = step(
    { ...begin, mazeratShots: [{ x: at.x + 2, y: at.y, dx: 0, dy: 1 }] },
    NO_INPUT,
  );
  if (after.ghosts.length !== 1) throw new Error("No ghost appeared");
  ghostTemplate = after.ghosts[0];
  return ghostTemplate;
}

function ghost(p: Point): Ghost {
  return { ...newGhost(), x: p.x, y: p.y, dx: 0, dy: -1, straight: false };
}

// ===========================================================================================

describe("3D-3 Firing: where a shot starts", () => {
  // The Vermazer at V = (100, 80): its centre is (102, 82).
  const STARTS: [heading: number, x: number, y: number][] = [
    [0, 104, 81],
    [30, 104, 81 + Math.sqrt(3)],
    [45, 104, 84],
    [90, 101, 84],
    [200, 98, 81 - 3 * Math.tan(rad(20))],
  ];

  it("the test's own model gives the start positions of the table", () => {
    for (const [heading, x, y] of STARTS) {
      expectPlace(startOf(V, heading), { x, y }, `heading ${heading}`);
    }
  });

  it.each(STARTS)(
    "facing %d degrees, the shot starts at (%d, %d), going along the heading",
    (heading, x, y) => {
      const after = step(
        arena({ vermazer: { ...V, heading } }),
        fireAt(arena({ vermazer: { ...V, heading } }), heading),
      );
      expect(after.shots).toHaveLength(1);
      expectAt(
        look(after.shots[0]),
        { x, y, dx: Math.cos(rad(heading)), dy: Math.sin(rad(heading)) },
        `heading ${heading}`,
      );
    },
  );

  it.each([22, 23, 337, 338, 1, 44, 46, 89, 91, 179, 181, 269, 271, 359])(
    "facing %d degrees, it fires along that heading, not the nearest of 8 directions (the interim firing has ended)",
    (heading) => {
      const begin = arena({ vermazer: { ...V, heading } });
      const after = step(begin, fireAt(begin, heading));
      expect(after.shots).toHaveLength(1);
      expectAt(
        look(after.shots[0]),
        {
          ...startOf(V, heading),
          dx: Math.cos(rad(heading)),
          dy: Math.sin(rad(heading)),
        },
        `heading ${heading}`,
      );
    },
  );

  it.each([
    { x: 100.4, y: 80.7 },
    { x: 75.5, y: 75.5 },
    { x: 74.5, y: 75.49 },
    { x: 30.25, y: 60.75 },
  ])("at %j it fires from its exact position, not its grid position", (at) => {
    for (const heading of [0, 30, 90, 135, 200, 300]) {
      const begin = arena({ vermazer: { ...at, heading } });
      const after = step(begin, fireAt(begin, heading));
      expect(after.shots, `heading ${heading}`).toHaveLength(1);
      expectPlace(after.shots[0], startOf(at, heading), `heading ${heading}`);
    }
  });

  it("the shot's footprint touches the Vermazer's along an edge and never overlaps it", () => {
    for (let heading = 0; heading < 360; heading += 7.5) {
      const begin = arena({ vermazer: { ...V, heading } });
      const after = step(begin, fireAt(begin, heading));
      const s = after.shots[0];
      expect(area(field, shotBox(s), vermazerBox(V)), `${heading}`).toBe(0);
      // On the axis the heading leans to most, the centres are exactly 3 apart: the edges meet.
      const c = Math.cos(rad(heading));
      const sn = Math.sin(rad(heading));
      const gap =
        Math.abs(c) >= Math.abs(sn)
          ? Math.abs(s.x + 1 - (V.x + 2))
          : Math.abs(s.y + 1 - (V.y + 2));
      expect(gap, `${heading}`).toBeCloseTo(3, PLACES);
    }
  });

  it("it fires after this tick's turn and move, from where the Vermazer ends the tick", () => {
    for (const [forward, strafe, turn] of [
      [1, 0, 30],
      [-1, 0, -45],
      [0, 1, 200],
      [1, -1, 10],
    ] as const) {
      const begin = arena();
      const after = step(begin, {
        ...NO_INPUT,
        forward,
        strafe,
        turn,
        fire: true,
      });
      const heading = mod(turn, 360);
      // Guard: it moved this tick (3D-3).
      expect(after.vermazer.heading).toBeCloseTo(heading, PLACES);
      expect(
        Math.hypot(after.vermazer.x - V.x, after.vermazer.y - V.y),
      ).toBeGreaterThan(0.3);
      expect(after.shots).toHaveLength(1);
      expectAt(
        look(after.shots[0]),
        {
          ...startOf(after.vermazer, heading),
          dx: Math.cos(rad(heading)),
          dy: Math.sin(rad(heading)),
        },
        `turn ${turn}`,
      );
    }
  });

  it("a shot that starts over a maze edge appears wrapped into the maze", () => {
    const small = grid(64, 48);
    for (const [at, heading] of [
      [{ x: 60.5, y: 20 }, 0],
      [{ x: 0.5, y: 20 }, 180],
      [{ x: 20, y: 44.25 }, 90],
      [{ x: 20, y: 0.25 }, 270],
      [{ x: 61.5, y: 45.2 }, 45],
      [{ x: 0.3, y: 0.6 }, 225],
    ] as const) {
      const begin = arena({ maze: small, vermazer: { ...at, heading } });
      const after = step(begin, fireAt(begin, heading));
      expect(after.shots, `heading ${heading}`).toHaveLength(1);
      const s = after.shots[0];
      expectPlace(
        s,
        wrapped(small, startOf(at, heading)),
        `heading ${heading}`,
      );
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThan(small.width);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThan(small.height);
    }
  });
});

describe("3D-3 Firing: no shot from a wall start, and no time used", () => {
  // The Vermazer at V. Facing 0 the shot would cover [104, 106) x [81, 83); facing 30,
  // [104, 106) x [82.73, 84.73). A wall cell that shares only an edge with it does not stop it.
  const CASES: [what: string, heading: number, wall: Point, fires: boolean][] =
    [
      ["facing 0, a wall cell under the shot", 0, { x: 105, y: 82 }, false],
      ["facing 0, a wall cell under its corner", 0, { x: 104, y: 81 }, false],
      [
        "facing 0, a wall cell touching its bottom edge",
        0,
        { x: 104, y: 83 },
        true,
      ],
      [
        "facing 0, a wall cell touching its right edge",
        0,
        { x: 106, y: 81 },
        true,
      ],
      [
        "facing 30, a wall cell under its lower part",
        30,
        { x: 105, y: 84 },
        false,
      ],
      [
        "facing 30, a wall cell under its top part",
        30,
        { x: 104, y: 82 },
        false,
      ],
      [
        "facing 30, a wall cell touching its right edge",
        30,
        { x: 106, y: 83 },
        true,
      ],
      ["facing 30, a wall cell just above it", 30, { x: 105, y: 81 }, true],
      ["facing 90, a wall cell under the shot", 90, { x: 102, y: 85 }, false],
      ["facing 200, a wall cell under the shot", 200, { x: 98, y: 80 }, false],
      [
        "facing 200, a wall cell touching its left edge",
        200,
        { x: 97, y: 80 },
        true,
      ],
    ];

  it.each(CASES)("%s", (_what, heading, wall, fires) => {
    for (const skill of ["A1", "G1"]) {
      const begin = arena({
        maze: grid(240, 240, [wall]),
        vermazer: { ...V, heading },
        skill,
      });
      const after = step(begin, fireAt(begin, heading));
      expect(after.shots.length, skill).toBe(fires ? 1 : 0);
      expect(after.shotsFired, skill).toBe(fires ? 1 : 0);
      // Spec 2.5 and 2.6: the bounce draw is made only for a shot fired, at G1.
      expect(drawsUsed(begin.rng, after.rng), skill).toBe(
        fires && skill === "G1" ? 1 : 0,
      );
      if (!fires) {
        // No time used: turned to a heading with room, it fires on the very next tick.
        const next = step(after, fireAt(after, heading + 180));
        expect(next.shots, skill).toHaveLength(1);
      }
      // The wall is unharmed.
      expect(after.maze, skill).toEqual(begin.maze);
    }
  });

  it("holding fire into a wall fires nothing, and the first heading with room fires at once", () => {
    const maze = grid(240, 240, [{ x: 105, y: 82 }]);
    let state = arena({ maze });
    for (let t = 0; t < 40; t++) {
      state = step(state, fireAt(state, 0));
      expect(state.shots, `tick ${t + 1}`).toEqual([]);
    }
    state = step(state, fireAt(state, 180));
    expect(state.shots).toHaveLength(1);
  });
});

describe("3D-3 Firing: 0.6 cells per tick along its direction", () => {
  it.each([0, 30, 45, 90, 135, 200, 333])(
    "facing %d degrees, it stays where it appears on its tick and moves 0.6 cells along its direction on every tick after",
    (heading) => {
      const begin = arena({ vermazer: { ...V, heading } });
      const { path } = follow(begin, heading, 60);
      expect(path).toHaveLength(61);
      const c = Math.cos(rad(heading));
      const s = Math.sin(rad(heading));
      const start = startOf(V, heading);
      for (let k = 0; k <= 60; k++) {
        expectAt(
          path[k],
          {
            ...wrapped(field, {
              x: start.x + SPEED * k * c,
              y: start.y + SPEED * k * s,
            }),
            dx: c,
            dy: s,
          },
          `${k} ticks after it appeared`,
        );
      }
      // 36 cells in a second (2.5).
      const moved = Math.hypot(
        delta(path[0].x, path[60].x, field.width),
        delta(path[0].y, path[60].y, field.height),
      );
      expect(moved).toBeCloseTo(36, PLACES);
    },
  );

  it.each([0, 30, 45, 90, 200, 333])(
    "facing %d degrees, it flies across the maze edges with wrap-around",
    (heading) => {
      const small = grid(64, 48);
      const begin = arena({ maze: small, vermazer: { x: 30, y: 20, heading } });
      const { path } = follow(begin, heading, 150);
      expect(path).toHaveLength(151);
      const start = startOf({ x: 30, y: 20 }, heading);
      for (let k = 0; k <= 150; k += 10) {
        const want = wrapped(small, {
          x: start.x + SPEED * k * Math.cos(rad(heading)),
          y: start.y + SPEED * k * Math.sin(rad(heading)),
        });
        // Compared the short way round, so that a place just below an edge and one just above 0
        // count as the same.
        expect(
          Math.abs(delta(path[k].x, want.x, small.width)),
          `${k}: x`,
        ).toBeLessThan(1e-9);
        expect(
          Math.abs(delta(path[k].y, want.y, small.height)),
          `${k}: y`,
        ).toBeLessThan(1e-9);
        expect(path[k].x).toBeGreaterThanOrEqual(0);
        expect(path[k].x).toBeLessThan(small.width);
        expect(path[k].y).toBeGreaterThanOrEqual(0);
        expect(path[k].y).toBeLessThan(small.height);
      }
    },
  );

  it("moves faster than the Vermazer with fast held, which fires nothing meanwhile", () => {
    const begin = arena();
    let state = step(begin, fireAt(begin, 30));
    const first = look(state.shots[0]);
    for (let t = 0; t < 20; t++) {
      state = step(state, { ...NO_INPUT, forward: 1, fast: true, fire: true });
      expect(state.shots, `tick ${t + 2}`).toHaveLength(1);
    }
    const shotMoved = Math.hypot(
      state.shots[0].x - first.x,
      state.shots[0].y - first.y,
    );
    const vermazerMoved = Math.hypot(
      state.vermazer.x - begin.vermazer.x,
      state.vermazer.y - begin.vermazer.y,
    );
    expect(shotMoved).toBeCloseTo(12, PLACES);
    expect(vermazerMoved).toBeGreaterThan(9);
    expect(shotMoved).toBeGreaterThan(vermazerMoved);
  });

  it("several shots fly on, each on its own line, while fire is held", () => {
    const begin = arena();
    let state = begin;
    const headings = [0, 20, 40, 60];
    for (let t = 0; t < 4 * FIRE_TICKS; t++) {
      state = step(state, fireAt(state, headings[Math.floor(t / FIRE_TICKS)]));
    }
    expect(state.shots).toHaveLength(4);
    for (const s of state.shots) {
      expect(Math.hypot(s.dx, s.dy)).toBeCloseTo(1, PLACES);
    }
    expect(
      state.shots.map((s) => Math.round(Math.atan2(s.dy, s.dx) / rad(1))),
    ).toEqual(headings);
  });
});

describe("3D-3 Firing: walls stop a shot", () => {
  // A corridor along x, open on rows 1 to 10, with an end wall at column 150. Fired along it
  // from V' = (100, 4) the shot starts at (104, 5) and is at 104 + 0.6k after k ticks: its
  // footprint would overlap column 150 on its 74th move, so it is there after 73 ticks
  // (x = 147.8) and gone after the 74th, where it stood.
  const along = walled(200, 12, ({ x, y }) => y === 0 || y === 11 || x === 150);
  // The same up a corridor along y, open on columns 1 to 10, with an end wall at row 40: from
  // (4, 100.3) the shot starts at (5, 98.3); its footprint would overlap row 40 on its 96th move.
  const up = walled(12, 200, ({ x, y }) => x === 0 || x === 11 || y === 40);

  it.each(["A1", "G1"])(
    "along a corridor it stops at the first wall at %s, also with bounces left (head-on)",
    (skill) => {
      for (const [maze, at, heading, last] of [
        [along, { x: 100, y: 4 }, 0, 73],
        [up, { x: 4, y: 100.3 }, 270, 95],
      ] as const) {
        const begin = arena({
          maze,
          vermazer: { ...at, heading },
          skill,
          rng: skill === "G1" ? rngFor(MOST) : undefined,
        });
        const expected = model(maze, at, heading, skill === "G1" ? MOST : 0);
        // The test's own check of its layout.
        expect(expected.ended).toBe(true);
        expect(expected.path).toHaveLength(last + 1);
        expect(expected.bounceTicks).toEqual([]);
        const { path, states, ended } = follow(begin, heading, last + 5);
        expect(ended, `heading ${heading}`).toBe(true);
        expect(path, `heading ${heading}`).toHaveLength(last + 1);
        path.forEach((p, k) =>
          expectAt(p, expected.path[k], `heading ${heading}, ${k}`),
        );
        for (const s of states) {
          for (const shot of s.shots) {
            expect(onWall(maze, shot), `heading ${heading}`).toBe(false);
          }
          expect(s.lives).toBe(begin.lives);
        }
        // Spec 2.5: the wall is unharmed.
        expect(states[states.length - 1].maze).toEqual(maze);
      }
    },
  );

  it("a shot never passes through a wall one cell thick, whatever its heading", () => {
    // A ring of wall one cell thick around the Vermazer, 10 cells out.
    const ring = walled(240, 240, ({ x, y }) =>
      (x === V.x - 10 || x === V.x + VERMAZER + 9) &&
      y >= V.y - 10 &&
      y <= V.y + VERMAZER + 9
        ? true
        : (y === V.y - 10 || y === V.y + VERMAZER + 9) &&
          x >= V.x - 10 &&
          x <= V.x + VERMAZER + 9,
    );
    for (let heading = 0; heading < 360; heading += 3) {
      const { states, ended } = follow(
        arena({ maze: ring, vermazer: { ...V, heading } }),
        heading,
        100,
      );
      expect(ended, `heading ${heading}`).toBe(true);
      for (const s of states) {
        for (const shot of s.shots) {
          expect(onWall(ring, shot), `heading ${heading}`).toBe(false);
          // Still inside the ring.
          expect(shot.x, `heading ${heading}`).toBeGreaterThan(V.x - 10);
          expect(shot.x + SHOT, `heading ${heading}`).toBeLessThan(
            V.x + VERMAZER + 9.01,
          );
          expect(shot.y, `heading ${heading}`).toBeGreaterThan(V.y - 10);
          expect(shot.y + SHOT, `heading ${heading}`).toBeLessThan(
            V.y + VERMAZER + 9.01,
          );
        }
      }
    }
  });

  it("with bouncing off, a shot that meets a wall at an angle disappears where it stood", () => {
    // East wall at column EAST; fired along 30 degrees from V at A1.
    const maze = walled(240, 240, ({ x }) => x === EAST);
    const expected = model(maze, V, 30, 0);
    expect(expected.ended).toBe(true);
    const { path, ended } = follow(arena({ maze }), 30);
    expect(ended).toBe(true);
    expect(path).toHaveLength(expected.path.length);
    expectAt(
      path[path.length - 1],
      expected.path[expected.path.length - 1],
      "last",
    );
    // Where it stood: its footprint would overlap the wall on its next move along x.
    const last = path[path.length - 1];
    expect(onWall(maze, { x: last.x + SPEED * last.dx, y: last.y })).toBe(true);
  });

  it("with only its y part blocked it disappears, though its x part had room", () => {
    // A south wall at row 110; fired along 60 degrees from V at A1: blocked on y, open on x.
    const maze = walled(240, 240, ({ y }) => y === SOUTH);
    const expected = model(maze, V, 60, 0);
    const { path, ended } = follow(arena({ maze }), 60);
    expect(ended).toBe(true);
    expect(path).toHaveLength(expected.path.length);
    const last = path[path.length - 1];
    expect(onWall(maze, { x: last.x + SPEED * last.dx, y: last.y })).toBe(
      false,
    );
    expect(
      onWall(maze, {
        x: last.x + SPEED * last.dx,
        y: last.y + SPEED * last.dy,
      }),
    ).toBe(true);
  });
});

describe("3D-3 Firing: mirror bounces off each side of a wall", () => {
  // A long wall on one side of the Vermazer at V: a column east (x EAST) or west (x WEST), or a
  // row south (y SOUTH) or north (y NORTH). The shot is fired at it 30, 45 and 60 degrees from the wall's
  // normal, at G1 with 8 bounces. On the tick it bounces it keeps its place on the blocked axis,
  // moves on the other, and that axis's part of its direction is reversed.
  const SIDES: [
    side: string,
    maze: Grid,
    axis: "x" | "y",
    headings: number[],
  ][] = [
    [
      "east",
      walled(240, 240, ({ x }) => x === EAST),
      "x",
      [30, 45, 60, 330, 315, 300],
    ],
    [
      "west",
      walled(240, 240, ({ x }) => x === WEST),
      "x",
      [150, 135, 120, 210, 225, 240],
    ],
    [
      "south",
      walled(240, 240, ({ y }) => y === SOUTH),
      "y",
      [60, 45, 30, 120, 135, 150],
    ],
    [
      "north",
      walled(240, 240, ({ y }) => y === NORTH),
      "y",
      [300, 315, 330, 240, 225, 210],
    ],
  ];

  it.each(SIDES)("off a wall to the %s", (side, maze, axis, headings) => {
    for (const heading of headings) {
      const what = `${side}, heading ${heading}`;
      const expected = model(maze, V, heading, MOST, 150);
      // The test's own check: one bounce, on the wall's axis.
      expect(expected.bounceTicks, what).toHaveLength(1);
      const b = expected.bounceTicks[0];
      const before = expected.path[b - 1];
      const after = expected.path[b];
      expect(after[axis], what).toBeCloseTo(before[axis], PLACES);

      const { path } = follow(
        arena({
          maze,
          vermazer: { ...V, heading },
          skill: "G1",
          rng: rngFor(MOST),
        }),
        heading,
        b + 20,
      );
      expect(path.length, what).toBeGreaterThan(b + 20);
      for (let k = 0; k <= b + 20; k++) {
        expectAt(
          path[k],
          expected.path[k],
          `${what}, ${k} ticks after it appeared`,
        );
      }
      // The bounce: the blocked axis's part reversed, the other kept; its place on the blocked
      // axis kept, and the other moved by 0.6 times its part.
      const other = axis === "x" ? "y" : "x";
      const was = path[b - 1];
      const now = path[b];
      const d =
        axis === "x" ? (["dx", "dy"] as const) : (["dy", "dx"] as const);
      expect(now[d[0]], what).toBeCloseTo(-was[d[0]], PLACES);
      expect(now[d[1]], what).toBeCloseTo(was[d[1]], PLACES);
      expect(now[axis], what).toBeCloseTo(was[axis], PLACES);
      expect(now[other], what).toBeCloseTo(
        was[other] + SPEED * was[d[1]],
        PLACES,
      );
      // Its footprint never overlaps the wall.
      for (const p of path) expect(onWall(maze, p), what).toBe(false);
    }
  });

  it("a bounce uses one of its N: with N = 1 it bounces once and stops at the next wall", () => {
    // Between a west wall at column 69 and an east wall at column 131, fired along 30 degrees.
    const maze = walled(240, 240, ({ x }) => x === 69 || x === 131);
    for (const n of [1, 2, 3]) {
      const expected = model(maze, V, 30, n);
      expect(expected.ended, `N = ${n}`).toBe(true);
      expect(expected.bounceTicks, `N = ${n}`).toHaveLength(n);
      const { path, ended } = follow(
        arena({ maze, skill: "G1", rng: rngFor(n) }),
        30,
        2000,
      );
      expect(ended, `N = ${n}`).toBe(true);
      expect(path, `N = ${n}`).toHaveLength(expected.path.length);
      path.forEach((p, k) => expectAt(p, expected.path[k], `N = ${n}, ${k}`));
    }
  });
});

describe("3D-3 Firing: the head-on stop within 10 degrees", () => {
  // The walls of the mirror-bounce tests. 9 degrees off the wall's normal the shot stops on the
  // tick it is blocked, whatever bounces it has left; 11 degrees off it bounces. Straight at the
  // wall (0 degrees off) it stops too.
  const CASES: [
    side: string,
    maze: Grid,
    stops: number[],
    bounces: number[],
  ][] = [
    ["east", walled(240, 240, ({ x }) => x === EAST), [0, 9, 351], [11, 349]],
    [
      "west",
      walled(240, 240, ({ x }) => x === WEST),
      [180, 171, 189],
      [169, 191],
    ],
    [
      "south",
      walled(240, 240, ({ y }) => y === SOUTH),
      [90, 81, 99],
      [79, 101],
    ],
    [
      "north",
      walled(240, 240, ({ y }) => y === NORTH),
      [270, 261, 279],
      [259, 281],
    ],
  ];

  it.each(CASES)("at a wall to the %s", (side, maze, stops, bounces) => {
    for (const [heading, bounce] of [
      ...stops.map((h) => [h, false] as const),
      ...bounces.map((h) => [h, true] as const),
    ]) {
      const what = `${side}, heading ${heading}`;
      const expected = model(maze, V, heading, MOST, 150);
      const { path, ended } = follow(
        arena({
          maze,
          vermazer: { ...V, heading },
          skill: "G1",
          rng: rngFor(MOST),
        }),
        heading,
        bounce ? expected.bounceTicks[0] + 10 : 400,
      );
      if (bounce) {
        expect(expected.bounceTicks.length, what).toBeGreaterThan(0);
        const b = expected.bounceTicks[0];
        expect(path.length, what).toBeGreaterThan(b + 10);
        for (let k = 0; k <= b + 10; k++)
          expectAt(path[k], expected.path[k], `${what}, ${k}`);
      } else {
        expect(expected.ended, what).toBe(true);
        expect(expected.bounceTicks, what).toEqual([]);
        expect(ended, what).toBe(true);
        expect(path, what).toHaveLength(expected.path.length);
        path.forEach((p, k) => expectAt(p, expected.path[k], `${what}, ${k}`));
      }
    }
  });

  it("the test's own check: 9 and 11 degrees fall either side of the 10-degree test", () => {
    const tan10 = Math.tan(rad(HEAD_ON));
    expect(Math.abs(Math.sin(rad(9)))).toBeLessThan(
      tan10 * Math.abs(Math.cos(rad(9))),
    );
    expect(Math.abs(Math.sin(rad(11)))).toBeGreaterThan(
      tan10 * Math.abs(Math.cos(rad(11))),
    );
  });
});

describe("3D-3 Firing: two bounces in a corner", () => {
  // A corner of a column and a row of wall. The Vermazer stands so that its shot, fired
  // diagonally into the corner, starts 0.3 cells from both walls: on its first move both axes
  // are blocked. With N >= 2 it bounces twice on that tick, keeping its place on both axes, and
  // goes back the way it came. With N = 1 the x bounce uses it, and the y axis stops the shot.
  const C = { x: 130, y: 110 };
  const CORNERS: [
    name: string,
    heading: number,
    wall: (p: Point) => boolean,
    at: Point,
  ][] = [
    [
      "south-east",
      45,
      ({ x, y }) => x === C.x || y === C.y,
      { x: C.x - 6.3, y: C.y - 6.3 },
    ],
    [
      "south-west",
      135,
      ({ x, y }) => x === C.x || y === C.y,
      { x: C.x + 3.3, y: C.y - 6.3 },
    ],
    [
      "north-west",
      225,
      ({ x, y }) => x === C.x || y === C.y,
      { x: C.x + 3.3, y: C.y + 3.3 },
    ],
    [
      "north-east",
      315,
      ({ x, y }) => x === C.x || y === C.y,
      { x: C.x - 6.3, y: C.y + 3.3 },
    ],
  ];

  const away = (s: GameState, tick: number): GameState =>
    tick === 0 ? { ...s, vermazer: { ...s.vermazer, x: 20, y: 20 } } : s;

  it.each(CORNERS)("fired %s into a corner", (name, heading, wall, at) => {
    const maze = walled(240, 240, wall);
    for (const n of [2, 3, MOST]) {
      const expected = model(maze, at, heading, n, 20);
      expect(expected.bounceTicks, name).toEqual([1]);
      // After it fires, the Vermazer is taken out of the way the shot comes back.
      const { path } = follow(
        arena({
          maze,
          vermazer: { ...at, heading },
          skill: "G1",
          rng: rngFor(n),
        }),
        heading,
        10,
        away,
      );
      expectAt(path[0], expected.path[0], `${name}, N = ${n}, start`);
      expectAt(
        path[1],
        { x: path[0].x, y: path[0].y, dx: -path[0].dx, dy: -path[0].dy },
        `${name}, N = ${n}, the two bounces`,
      );
      for (let k = 2; k <= 10; k++)
        expectAt(path[k], expected.path[k], `${name}, N = ${n}, ${k}`);
    }
    // With N = 1 the second blocked axis stops it, on that same tick, at either corner order.
    const one = follow(
      arena({
        maze,
        vermazer: { ...at, heading },
        skill: "G1",
        rng: rngFor(1),
      }),
      heading,
      10,
    );
    expect(one.ended, name).toBe(true);
    expect(one.path, name).toHaveLength(1);
  });
});

describe("2.5 Bullets / 3D-3 Firing: N is drawn for every shot, only with bouncing on", () => {
  it.each(LETTERS.map((l) => `${l}1`))(
    "at %s, one draw for each shot fired, whatever its heading, only when the letter has bouncing",
    (skill) => {
      const bouncing = BOUNCING.includes(skill[0]);
      for (const heading of [0, 30, 45, 90, 180, 270, 333]) {
        const begin = arena({ skill, vermazer: { ...V, heading } });
        const after = step(begin, fireAt(begin, heading));
        expect(after.shots, `heading ${heading}`).toHaveLength(1);
        expect(drawsUsed(begin.rng, after.rng), `heading ${heading}`).toBe(
          bouncing ? 1 : 0,
        );
      }
    },
  );

  it("draws nothing when no shot is fired: fast held, or reloading", () => {
    const begin = arena({ skill: "G1" });
    const fast = step(begin, fireAt(begin, 30, { fast: true }));
    expect(fast.shots).toEqual([]);
    expect(drawsUsed(begin.rng, fast.rng)).toBe(0);
    let s = step(begin, fireAt(begin, 30));
    const fired = s.rng;
    for (let t = 0; t < FIRE_TICKS - 1; t++) {
      s = step(s, fireAt(s, 30));
      expect(s.shots).toHaveLength(1);
      expect(s.rng).toEqual(fired);
    }
  });

  it("draws once, on the tick it is fired, and nothing while it flies and bounces", () => {
    const begin = arena({
      maze: corridor,
      vermazer: IN_CORRIDOR,
      skill: "G1",
      rng: rngFor(MOST),
    });
    const { states } = follow(begin, 30, 2000);
    expect(drawsUsed(begin.rng, states[0].rng)).toBe(1);
    for (const s of states) expect(s.rng).toEqual(states[0].rng);
  });

  it("each eighth of the PRNG's range gives a different N, from 1 to 8", () => {
    const counts = range(0, 7).map((b) => {
      const n = bouncesFor(low(b));
      expect(bouncesFor(high(b)), `the top and bottom of eighth ${b}`).toBe(n);
      return n;
    });
    expect([...counts].sort((a, b) => a - b)).toEqual(range(1, MOST));
  });

  it("in the corridor a shot bounces exactly N times, then stops at the next wall", () => {
    for (const n of range(1, MOST)) {
      const expected = model(corridor, IN_CORRIDOR, 30, n);
      expect(expected.bounceTicks, `N = ${n}`).toHaveLength(n);
      const { path, ended } = follow(
        arena({
          maze: corridor,
          vermazer: IN_CORRIDOR,
          skill: "G1",
          rng: rngFor(n),
        }),
        30,
        2000,
      );
      expect(ended, `N = ${n}`).toBe(true);
      expect(path, `N = ${n}`).toHaveLength(expected.path.length);
      path.forEach((p, k) => expectAt(p, expected.path[k], `N = ${n}, ${k}`));
    }
  });

  it("a letter that differs only in bouncing flies a shot the same until it meets a wall", () => {
    // B and G, M and Q: the same other features, accuracy and burst chance (2.6).
    const maze = walled(240, 240, ({ x }) => x === EAST);
    for (const [off, on] of [
      ["B1", "G1"],
      ["M1", "Q1"],
    ]) {
      const a = follow(arena({ maze, skill: off }), 30);
      const b = follow(
        arena({ maze, skill: on, rng: rngFor(MOST) }),
        30,
        a.path.length + 5,
      );
      for (let k = 0; k < a.path.length; k++)
        expectAt(b.path[k], a.path[k], `${off} and ${on}, ${k}`);
      // The shot without bouncing stops at the wall; the other bounces off it.
      expect(a.ended).toBe(true);
      expect(b.path.length).toBeGreaterThan(a.path.length);
      expect(Math.sign(b.path[a.path.length].dx)).toBe(-1);
    }
  });

  it("a Mazerat's shot never bounces, and draws nothing, at a letter with bouncing", () => {
    const maze = walled(240, 240, ({ x }) => x === EAST);
    let state: GameState = {
      ...arena({ maze, skill: "Z1", vermazer: { x: 20, y: 200 } }),
      mazeratShots: [{ x: 120, y: 100, dx: 1, dy: 1 }],
    };
    const rng = state.rng;
    for (let t = 0; t < 40 && state.mazeratShots.length > 0; t++) {
      state = step(state, NO_INPUT);
      for (const s of state.mazeratShots) {
        expect(s.dx).toBe(1);
        expect(s.dy).toBe(1);
      }
    }
    expect(state.mazeratShots).toEqual([]);
    expect(state.rng).toEqual(rng);
  });
});

describe("3D-3 Firing / 2.5: a shot hits only the first entity it overlaps", () => {
  // Fired along 0 degrees from V, the shot is at (104, 81) after its tick. Entities put there
  // after that tick are overlapped by it at the start of the next tick: it hits in the first
  // stage, without moving.
  function shotThenPut(skill: string, put: Partial<Setup>): GameState {
    const begin = arena({ skill, nests: [{ x: 10, y: 10 }] });
    const fired = step(begin, fireAt(begin, 0));
    expect(fired.shots).toHaveLength(1);
    const ready = arena({ skill, ...put });
    return {
      ...fired,
      nests: [...fired.nests, ...ready.nests],
      mazerats: ready.mazerats,
      ghosts: ready.ghosts,
    };
  }
  const AT = { x: 104, y: 80 };

  it("a nest before a Mazerat and a ghost: the nest takes the hit", () => {
    const state = shotThenPut("D1", {
      nests: [AT],
      mazerats: [mazerat({ x: 104, y: 81 }, 0, 1)],
      ghosts: [ghost({ x: 104, y: 81 })],
    });
    const after = step(state, NO_INPUT);
    expect(after.nests.map((h) => h.hits)).toEqual([0, 1]);
    expect(after.mazerats).toHaveLength(1);
    expect(after.ghosts).toHaveLength(1);
    expect(after.shots).toEqual([]);
  });

  it("a Mazerat before a ghost: the Mazerat dies, the ghost stays", () => {
    const state = shotThenPut("A1", {
      mazerats: [mazerat({ x: 104, y: 82 }, 0, 1)],
      ghosts: [ghost({ x: 105, y: 81 })],
    });
    const after = step(state, NO_INPUT);
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts).toHaveLength(1);
    expect(after.shots).toEqual([]);
  });

  it("of two Mazerats, the one that appeared first", () => {
    // Both overlap the shot; they are told apart by their turning senses.
    const a = mazerat({ x: 105, y: 80 }, 1, 0, 1);
    const b = mazerat({ x: 104, y: 82 }, 1, 0, -1);
    for (const [order, survivor] of [
      [[a, b], -1],
      [[b, a], 1],
    ] as const) {
      const after = step(shotThenPut("A1", { mazerats: order }), NO_INPUT);
      expect(after.mazerats.map((m) => m.turn)).toEqual([survivor]);
      expect(after.shots).toEqual([]);
    }
  });

  it("entering a nest and a Mazerat on its move: the nest takes the hit", () => {
    // From (104, 81) the shot moves to (104.6, 81); a nest and a Mazerat begin at column 106.
    const state = shotThenPut("A1", {
      nests: [{ x: 106, y: 79 }],
      mazerats: [mazerat({ x: 106, y: 82 }, 1, 0)],
    });
    const after = step(state, NO_INPUT);
    expect(after.nests.map((h) => h.hits)).toEqual([0, 1]);
    expect(after.mazerats).toHaveLength(1);
    expect(after.shots).toEqual([]);
  });

  it("an entity that shares only an edge with the shot is not hit", () => {
    // Fired along 0 degrees from V, the shot covers rows 81 to 83 exactly (sin 0 is 0). A nest
    // whose top edge is the shot's bottom edge, on rows 83 to 87, lies along its way.
    const begin = arena({ nests: [{ x: 10, y: 10 }] });
    const fired = step(begin, fireAt(begin, 0));
    const nest = arena({ nests: [{ x: 110, y: 83 }] }).nests[0];
    let state: GameState = { ...fired, nests: [...fired.nests, nest] };
    let alongside = 0;
    for (let t = 0; t < 20; t++) {
      state = step(state, NO_INPUT);
      expect(state.nests.map((h) => h.hits)).toEqual([0, 0]);
      expect(state.shots).toHaveLength(1);
      if (state.shots[0].x + SHOT > 110 && state.shots[0].x < 114) alongside++;
    }
    // Guard: the shot passed along the nest's edge.
    expect(alongside).toBeGreaterThan(3);
  });
});

describe("2.4 Ghosts / 3D-3 Firing: the half hit by the larger area, the face half on a tie", () => {
  // A Mazerat at G, 4 x 2; its halves are [G.x, G.x + 2) and [G.x + 2, G.x + 4). Going right its
  // face half is the left one; going left, the right one (2.4). A Vermazer's shot going down is
  // put into the state over both halves: its left edge at G.x + 1 overlaps each by 1 (a tie),
  // at G.x + 1.4 the right half more, at G.x + 0.6 the left half more. With ghosts on (D1) a hit
  // only on the spear half leaves a ghost on the face half.
  const G = { x: 150, y: 150 };
  const CASES: [what: string, dx: -1 | 1, offset: number, ghost: boolean][] = [
    ["going right, a tie: the face (left) half", 1, 1, false],
    ["going left, a tie: the face (right) half", -1, 1, false],
    ["going right, more of the right half: the spear half", 1, 1.4, true],
    ["going left, more of the right half: the face half", -1, 1.4, false],
    ["going right, more of the left half: the face half", 1, 0.6, false],
    ["going left, more of the left half: the spear half", -1, 0.6, true],
  ];

  it.each(CASES)("%s", (_what, dx, offset, leaves) => {
    for (const y of [G.y - 1, G.y, G.y + 0.5]) {
      const state = arena({
        skill: "D1",
        vermazer: { x: 20, y: 20 },
        mazerats: [mazerat(G, dx, 0)],
        shots: [{ x: G.x + offset, y, dx: 0, dy: 1 }],
      });
      const after = step(state, NO_INPUT);
      expect(after.mazerats, `y ${y}`).toEqual([]);
      expect(after.shots, `y ${y}`).toEqual([]);
      const face = dx > 0 ? G : { x: G.x + 2, y: G.y };
      expect(
        after.ghosts.map((g) => ({ x: g.x, y: g.y })),
        `y ${y}`,
      ).toEqual(leaves ? [face] : []);
    }
  });

  it("a shot that enters both halves on its move counts the areas at its new place", () => {
    // The shot comes down from above, clear of the Mazerat, and overlaps its top 0.3 rows after
    // its move, the left half by 1.4 columns and the right by 0.6.
    for (const [dx, leaves] of [
      [-1, true],
      [1, false],
    ] as const) {
      const after = step(
        arena({
          skill: "D1",
          vermazer: { x: 20, y: 20 },
          mazerats: [mazerat(G, dx, 0)],
          shots: [{ x: G.x + 0.6, y: G.y - 2.3, dx: 0, dy: 1 }],
        }),
        NO_INPUT,
      );
      expect(after.mazerats).toEqual([]);
      // Going left the left half is the spear half: a ghost on the face (right) half. Going
      // right the left half is the face half: no ghost.
      expect(after.ghosts.map((g) => ({ x: g.x, y: g.y }))).toEqual(
        leaves ? [{ x: G.x + 2, y: G.y }] : [],
      );
    }
  });

  it("a Mazerat's shot over both halves keeps the left half on a tie (2.4)", () => {
    // Going left the left half is the spear half: a ghost on the face (right) half.
    const begin = arena({
      skill: "D1",
      vermazer: { x: 20, y: 20 },
      mazerats: [mazerat(G, -1, 0)],
    });
    const after = step(
      { ...begin, mazeratShots: [{ x: G.x + 1, y: G.y, dx: 0, dy: 1 }] },
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts.map((g) => ({ x: g.x, y: g.y }))).toEqual([
      { x: G.x + 2, y: G.y },
    ]);
  });
});

describe("3D-3 Firing: the Vermazer and its own shot", () => {
  // The east wall at column EAST, fired along 30 degrees from V at G1 with 8 bounces.
  const maze = walled(240, 240, ({ x }) => x === EAST);
  const expected = model(maze, V, 30, MOST, 150);
  const b = expected.bounceTicks[0];

  it("the test's own check: the shot bounces once, on its x axis", () => {
    expect(expected.bounceTicks).toHaveLength(1);
    expect(expected.path[b].x).toBeCloseTo(expected.path[b - 1].x, PLACES);
    expect(expected.path[b].dx).toBeLessThan(0);
  });

  it("a shot that has not bounced flies through the Vermazer and does not hurt it", () => {
    for (const skill of ["A1", "G1"]) {
      // After 5 ticks the Vermazer is put where the shot will be 3 ticks on.
      const ahead = expected.path[8];
      const spot = { x: ahead.x - 1, y: ahead.y - 1 };
      const begin = arena({ maze, skill, rng: rngFor(MOST) });
      const { states, path } = follow(begin, 30, 20, (s, tick) =>
        tick === 5 ? { ...s, vermazer: { ...s.vermazer, ...spot } } : s,
      );
      // Guard: the shot overlapped the Vermazer's footprint on some ticks.
      expect(
        path.some((p) => area(maze, shotBox(p), vermazerBox(spot)) > 0),
        skill,
      ).toBe(true);
      for (const s of states) {
        expect(s.lives, skill).toBe(begin.lives);
        expect(s.respawn, skill).toBe(0);
      }
      expect(path, skill).toHaveLength(21);
    }
  });

  it("a shot that comes round the maze unbounced does not hurt the Vermazer", () => {
    // A lane 64 cells round; the shot fired along 0 comes round to the Vermazer.
    const lane = grid(64, 8);
    const at = { x: 10, y: 2 };
    let state = arena({ maze: lane, vermazer: at });
    const lives = state.lives;
    let cameRound = false;
    for (let tick = 1; tick <= 120; tick++) {
      state = step(state, tick === 1 ? fireAt(state, 0) : NO_INPUT);
      expect(state.lives, `tick ${tick}`).toBe(lives);
      expect(state.respawn, `tick ${tick}`).toBe(0);
      if (
        tick > 2 &&
        state.shots.some((s) => area(lane, shotBox(s), vermazerBox(at)) > 0)
      ) {
        cameRound = true;
      }
    }
    expect(cameRound).toBe(true);
  });

  it("a bounced shot kills the Vermazer on the tick it bounces, at its new place", () => {
    // After the tick before the bounce, the Vermazer is put flush against the wall over the
    // shot's place after the bounce (and over where it is before it, which does not count).
    const was = expected.path[b - 1];
    const next = expected.path[b];
    const spot = { x: EAST - VERMAZER, y: next.y - 1 };
    expect(area(maze, shotBox(next), vermazerBox(spot))).toBeGreaterThan(0);
    expect(area(maze, shotBox(was), vermazerBox(spot))).toBeGreaterThan(0);
    const begin = arena({ maze, skill: "G1", rng: rngFor(MOST) });
    const { states } = follow(begin, 30, b + 2, (s, tick) =>
      tick === b - 1 ? { ...s, vermazer: { ...s.vermazer, ...spot } } : s,
    );
    for (let k = 0; k < b; k++) {
      expect(states[k].lives, `${k}`).toBe(begin.lives);
      expect(states[k].respawn, `${k}`).toBe(0);
    }
    expect(states[b].lives).toBe(begin.lives - 1);
    expect(states[b].respawn).toBeGreaterThan(0);
    expect(states[b].shots).toEqual([]);
  });

  it("a bounced shot kills the Vermazer when it reaches it after the bounce", () => {
    // Five ticks after the bounce the Vermazer is put over where the shot will be 9 ticks on:
    // the shot enters its footprint on its move on the first tick it overlaps it.
    const spot = {
      x: expected.path[b + 14].x - 1,
      y: expected.path[b + 14].y - 1,
    };
    const enters = range(b + 6, b + 40).find(
      (k) => area(maze, shotBox(expected.path[k]), vermazerBox(spot)) > 0,
    );
    if (enters === undefined)
      throw new Error("The test's shot never reaches the spot");
    expect(area(maze, shotBox(expected.path[b + 5]), vermazerBox(spot))).toBe(
      0,
    );
    for (const skill of ["G1", "Z1"]) {
      const begin = arena({ maze, skill, rng: rngFor(MOST) });
      const { states } = follow(begin, 30, enters + 2, (s, tick) =>
        tick === b + 5 ? { ...s, vermazer: { ...s.vermazer, ...spot } } : s,
      );
      for (let k = 0; k < enters; k++) {
        expect(states[k].lives, `${skill}, ${k}`).toBe(begin.lives);
      }
      expect(states[enters].lives, skill).toBe(begin.lives - 1);
      expect(states[enters].respawn, skill).toBeGreaterThan(0);
      expect(states[enters].shots, skill).toEqual([]);
    }
  });

  it("a bounced shot over a ghost and the Vermazer kills only the ghost (the Vermazer comes last)", () => {
    // After the bounce tick, a ghost and the Vermazer are put over the shot: on the next tick it
    // hits in the first stage.
    const now = expected.path[b];
    const spot = { x: EAST - VERMAZER, y: now.y - 1 };
    const g = { x: Math.floor(now.x), y: Math.floor(now.y) };
    expect(area(maze, shotBox(now), vermazerBox(spot))).toBeGreaterThan(0);
    expect(
      area(maze, shotBox(now), { ...g, width: 2, height: 2 }),
    ).toBeGreaterThan(0);
    const begin = arena({ maze, skill: "Q1", rng: rngFor(MOST) });
    const { states } = follow(begin, 30, b + 2, (s, tick) =>
      tick === b
        ? { ...s, vermazer: { ...s.vermazer, ...spot }, ghosts: [ghost(g)] }
        : s,
    );
    expect(states[b + 1].ghosts).toEqual([]);
    expect(states[b + 1].lives).toBe(begin.lives);
    expect(states[b + 1].respawn).toBe(0);
    expect(states[b + 1].shots).toEqual([]);
    // Without the ghost, the same shot kills the Vermazer there.
    const alone = follow(begin, 30, b + 2, (s, tick) =>
      tick === b ? { ...s, vermazer: { ...s.vermazer, ...spot } } : s,
    );
    expect(alone.states[b + 1].lives).toBe(begin.lives - 1);
  });

  it("a bounced shot does not hit the Vermazer out of play, and flies on through where it is", () => {
    const next = expected.path[b];
    const spot = { x: EAST - VERMAZER, y: next.y - 1 };
    const begin = arena({ maze, skill: "G1", rng: rngFor(MOST) });
    const { states, path } = follow(begin, 30, b + 10, (s, tick) =>
      tick === b - 1
        ? { ...s, vermazer: { ...s.vermazer, ...spot }, respawn: 100 }
        : s,
    );
    for (const s of states) expect(s.lives).toBe(begin.lives);
    expect(path.length).toBeGreaterThan(b + 10);
    for (let k = 0; k <= b + 10; k++)
      expectAt(path[k], expected.path[k], `${k}`);
  });
});

describe("3D-11 Modules: the slides of the Vermazer's shots are gone from motion", () => {
  it("motion keeps the slides of Mazerats, ghosts and Mazerats' shots, and none of the Vermazer's shots", () => {
    const begin = arena();
    let state = step(begin, fireAt(begin, 30));
    for (let t = 0; t < 5; t++) {
      expect(state.motion, `tick ${t + 1}`).toHaveProperty("mazerats");
      expect(state.motion, `tick ${t + 1}`).toHaveProperty("ghosts");
      expect(state.motion, `tick ${t + 1}`).toHaveProperty("mazeratShots");
      expect(state.motion, `tick ${t + 1}`).not.toHaveProperty("shots");
      expect(state.motion, `tick ${t + 1}`).not.toHaveProperty("movedShots");
      state = step(state, NO_INPUT);
    }
    expect(createGame(1).motion).not.toHaveProperty("shots");
    expect(createGame(1).motion).not.toHaveProperty("movedShots");
  });
});
