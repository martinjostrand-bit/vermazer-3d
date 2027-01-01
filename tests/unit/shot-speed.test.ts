import { describe, expect, it } from "vitest";
import { createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";
import { headingOf } from "../aim";

// Spec 2.4, 2.5, 4.3 and 9.1 WP 16c: a Mazerat's shot moves at 36 cells/s, as in the original.
//
// - A shot steps on the tick after it appears and then every 2, 2 and 1 ticks in a repeating
//   cycle: on ticks 1, 3, 5, 6, 8, 10, 11, ... after the tick it appears, 3 steps every 5
//   ticks. Between steps it does not move. This holds for the Mazerats' shots, straight and
//   diagonal; a step of a diagonal shot is its two straight steps (2.5, WP 16b).
// - Hits are found in the first stage of every tick, also on a tick when the shot does not
//   step: an entity that steps onto a shot between its steps is hit in the first stage of the
//   next tick, whether or not the shot steps then.
// - The fire rate is unchanged: a held fire key fires every 13 ticks.
//
// Spec 3D-3 (WP 11): the Vermazer's shots move 0.6 cells on every tick along its heading
// instead (tests/unit/free-aim.test.ts); the tests here of their steps, bounces and corners
// went with it. An entity that steps onto one is still hit on the next tick.
//
// The shots are `state.shots` and `state.mazeratShots`, each with its position (`x`, `y`, the
// top-left cell of its 2 x 2 footprint) and direction (`dx`, `dy`). Anything else a shot
// holds, such as its place in its step cycle, is the implementation's: the tests compare only
// these, and a shot they put into a state has nothing else, so it counts as one that appeared
// on the tick before: its first step is on the next tick.

type Axis = -1 | 0 | 1;
type Dir = readonly [dx: Axis, dy: Axis];
type Shot = GameState["shots"][number];
type Mazerat = GameState["mazerats"][number];

interface Flying {
  readonly x: number;
  readonly y: number;
  readonly dir: Dir;
}

const VERMAZER = 4; // the Vermazer's footprint is VERMAZER x VERMAZER cells (2.10)
const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)
const MAZERAT_W = 4; // a Mazerat's footprint is MAZERAT_W x MAZERAT_H cells (2.10)
const MAZERAT_H = 2;
const KEEP = 3 / 4; // a Mazerat's keep chance (2.4)
const FIRE_TICKS = 13; // 2.5: ticks from one of the Vermazer's shots to the next
const PATIENCE = 10 * 60 * 60; // ten minutes of ticks, the longest a test waits for a spawn

// Spec 2.5: the ticks after it appears on which a shot steps, in its first two cycles and a
// bit.
const STEP_TICKS = [1, 3, 5, 6, 8, 10, 11];

const UP: Dir = [0, -1];
const UP_RIGHT: Dir = [1, -1];
const RIGHT: Dir = [1, 0];
const DOWN_RIGHT: Dir = [1, 1];
const DOWN: Dir = [0, 1];
const DOWN_LEFT: Dir = [-1, 1];
const LEFT: Dir = [-1, 0];
const UP_LEFT: Dir = [-1, -1];
const EIGHT: [name: string, d: Dir][] = [
  ["up", UP],
  ["up-right", UP_RIGHT],
  ["right", RIGHT],
  ["down-right", DOWN_RIGHT],
  ["down", DOWN],
  ["down-left", DOWN_LEFT],
  ["left", LEFT],
  ["up-left", UP_LEFT],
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

// The direction of a shot, with -0 read as 0.
function dirOf(s: { readonly dx: number; readonly dy: number }): Dir {
  return [(s.dx + 0) as Axis, (s.dy + 0) as Axis];
}

function look(s: Shot): Flying {
  return { ...where(s), dir: dirOf(s) };
}

function flying(p: Point, dir: Dir): Flying {
  return { x: p.x, y: p.y, dir };
}

function shot(p: Point, [dx, dy]: Dir): Shot {
  return { x: p.x, y: p.y, dx, dy };
}

// Spec 3D-3: the Vermazer in the tests' arenas faces right (heading 0); this tick's input
// turns it to face d and fires, so the shot goes d. Holding fire
// on later ticks keeps firing that way.
function fire(d: Dir): InputState {
  return { ...NO_INPUT, turn: headingOf(d), fire: true };
}

const FIRE: InputState = { ...NO_INPUT, fire: true };

// Forward held for a Vermazer facing right: it moves right 1/3 cell per tick (3D-3).
const FORWARD: InputState = { ...NO_INPUT, forward: 1 };

// An open grid, walls at the given cells.
function grid(width: number, height: number, walls: readonly Point[] = []) {
  const set = new Set(
    walls.map((w) => `${mod(w.x, width)},${mod(w.y, height)}`),
  );
  return createGrid(width, height, ({ x, y }) =>
    set.has(`${x},${y}`) ? "wall" : "open",
  );
}

// Spec 2.4: where a Mazerat at p firing d puts its shot.
function mazeratShotStart(p: Point, [dx, dy]: Dir): Point {
  return {
    x: dx < 0 ? p.x - SHOT : dx > 0 ? p.x + MAZERAT_W : p.x + 1,
    y: dy < 0 ? p.y - SHOT : dy > 0 ? p.y + MAZERAT_H : p.y,
  };
}

// The test's own count of the steps a shot has taken by the t-th tick after it appears, from
// the list of 2.5 and its 5-tick cycle.
function stepsBy(t: number): number {
  let n = 0;
  for (let k = 1; k <= t; k++) if (STEP_TICKS.includes(((k - 1) % 5) + 1)) n++;
  return n;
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

const KEEPS = [0, KEEP] as const; // a Mazerat's keep chance succeeds (2.4)
const SURE = [0, 1 / 4096] as const; // below every fire chance 2.4 can give

// --- Games ---------------------------------------------------------------------------------

const field = grid(240, 240);
const P = { x: 100, y: 100 };

interface Setup {
  readonly maze?: Grid;
  readonly vermazer?: Point;
  readonly skill?: string;
  readonly rng?: Rng;
  readonly mazerats?: readonly Mazerat[];
  readonly shots?: readonly Shot[];
  readonly mazeratShots?: readonly Shot[];
}

// A game at `skill` (A1 if not given) in `maze` (the open field if not given) with the Vermazer
// at `vermazer` (P if not given), in play, and only what the setup names: no nests, Mazerats,
// ghosts or shots otherwise.
function arena(setup: Setup = {}): GameState {
  const g = createGame(1, setup.skill ?? "A1");
  return {
    ...g,
    maze: setup.maze ?? field,
    vermazer: { ...g.vermazer, heading: 0, ...(setup.vermazer ?? P) },
    nests: [],
    mazerats: setup.mazerats ?? [],
    ghosts: [],
    shots: setup.shots ?? [],
    mazeratShots: setup.mazeratShots ?? [],
    rng: setup.rng ?? g.rng,
    respawn: 0,
  };
}

// The states after each of `inputs`, one per tick; states[0] is `start`.
function run(start: GameState, inputs: readonly InputState[]): GameState[] {
  const states = [start];
  for (const input of inputs) {
    states.push(step(states[states.length - 1], input));
  }
  return states;
}

function quiet(ticks: number): InputState[] {
  return Array.from({ length: ticks }, () => NO_INPUT);
}

let template: Mazerat | undefined;

// A Mazerat that has just appeared, spawned by a lone nest in an open room.
function newMazerat(): Mazerat {
  if (template !== undefined) return template;
  const room = createGrid(64, 48, ({ x, y }) =>
    x === 0 || y === 0 ? "wall" : "open",
  );
  const g = createGame(1, "A9");
  let state: GameState = {
    ...g,
    maze: room,
    vermazer: { ...g.vermazer, x: 4, y: 4 },
    nests: [{ ...g.nests[0], x: 40, y: 30, hits: 0 }],
    mazerats: [],
    shots: [],
    mazeratShots: [],
  };
  for (let t = 0; t < PATIENCE && state.mazerats.length === 0; t++) {
    state = step(state, NO_INPUT);
  }
  if (state.mazerats.length === 0) throw new Error("No Mazerat appeared");
  template = state.mazerats[0];
  return template;
}

// A Mazerat at `p` going d, that takes its first step on the next tick, as a new Mazerat does.
function mazerat(p: Point, [dx, dy]: Dir): Mazerat {
  return { ...newMazerat(), x: p.x, y: p.y, dx, dy, turn: 1 };
}

// ===========================================================================================

describe("2.5 Bullets: a shot steps on ticks 1, 3, 5, 6, 8, 10 and 11 after it appears", () => {
  it.each(EIGHT)(
    "a Mazerat's shot fired %s by a Mazerat, and between its steps it does not move",
    (_name, d) => {
      // The Mazerat keeps on course one cell (2.4) and fires d at the Vermazer 30 cells on along
      // d, where its shot does not reach in 12 ticks. Then it is taken away.
      const S = { x: 100, y: 100 };
      const end = plus(S, d);
      const begin = arena({
        vermazer: plus(end, d, 30),
        mazerats: [mazerat(S, d)],
        rng: rngIn(KEEPS, SURE),
      });
      const fired = step(begin, NO_INPUT);
      const start = mazeratShotStart(end, d);
      expect(fired.mazeratShots.map(look)).toEqual([flying(start, d)]);
      const states = run({ ...fired, mazerats: [] }, quiet(12));
      let k = 0;
      for (let t = 1; t <= 12; t++) {
        if (STEP_TICKS.includes(t)) k++;
        expect(states[t].mazeratShots.map(look), `tick ${t}`).toEqual([
          flying(plus(start, d, k), d),
        ]);
      }
    },
  );

  it.each(EIGHT)(
    "a Mazerat's shot going %s put into a state steps on the next tick, then on the same cycle",
    (_name, d) => {
      // The Vermazer is off the shot's line.
      const start = { x: 120, y: 120 };
      const vermazer = plus(start, [d[1], (0 - d[0]) as Axis], 20);
      const states = run(
        arena({ vermazer, mazeratShots: [shot(start, d)] }),
        quiet(12),
      );
      let k = 0;
      for (let t = 1; t <= 12; t++) {
        if (STEP_TICKS.includes(t)) k++;
        expect(states[t].mazeratShots.map(look), `tick ${t}`).toEqual([
          flying(plus(start, d, k), d),
        ]);
      }
    },
  );
});

describe("2.5 Bullets: 36 cells/s, 3 steps every 5 ticks", () => {
  it.each(EIGHT)(
    "a Mazerat's shot going %s takes 36 steps in ticks 1 to 60 after it appears",
    (_name, d) => {
      const start = { x: 120, y: 120 };
      const vermazer = plus(start, [d[1], (0 - d[0]) as Axis], 20);
      const states = run(
        arena({ vermazer, mazeratShots: [shot(start, d)] }),
        quiet(60),
      );
      let moves = 0;
      for (let t = 1; t <= 60; t++) {
        const [a, b] = [
          states[t - 1].mazeratShots[0],
          states[t].mazeratShots[0],
        ];
        if (a.x !== b.x || a.y !== b.y) moves++;
      }
      expect(moves).toBe(36);
      expect(states[60].mazeratShots.map(look)).toEqual([
        flying(wrapped(field, plus(start, d, 36)), d),
      ]);
    },
  );

  it("the test's own count: 3 steps in every 5 ticks, 36 in 60", () => {
    expect(range(1, 15).filter((t) => stepsBy(t) > stepsBy(t - 1))).toEqual([
      1, 3, 5, 6, 8, 10, 11, 13, 15,
    ]);
    expect(stepsBy(60)).toBe(36);
  });
});

describe("2.5 Bullets / 4.3: an entity that steps onto a shot between its steps is hit on the next tick", () => {
  // A Mazerat's shot going up in column 120, from row 100. It steps up on ticks 1, 3, 5, ...:
  // after tick 1 it covers rows 99 and 100, after tick 3 rows 98 and 99. The Vermazer, at
  // column - 4 - 0.2 (its exact footprint ending 0.2 of a cell left of the shot's column),
  // moves right 1/3 cell between two of the shot's steps, which puts its exact footprint 0.13
  // of a cell onto the shot (3D-3, WP 06: overlap is judged by the exact footprint).
  const column = 120;
  const upShot = shot({ x: column, y: 100 }, UP);

  it("the Vermazer moves onto it on tick 2 and is hit on tick 3, a tick the shot would step", () => {
    const vermazer = { x: column - VERMAZER - 0.2, y: 97 };
    const states = run(arena({ vermazer, mazeratShots: [upShot] }), [
      NO_INPUT,
      FORWARD,
      NO_INPUT,
    ]);
    const lives = states[0].lives;
    // After tick 2: the Vermazer is on the shot, which has not moved since tick 1, and alive.
    expect(states[2].mazeratShots.map(look)).toEqual([
      flying({ x: column, y: 99 }, UP),
    ]);
    expect(states[2].vermazer.x).toBeCloseTo(
      column - VERMAZER - 0.2 + 1 / 3,
      9,
    );
    expect(states[2].vermazer.y).toBe(97);
    expect(states[2].lives).toBe(lives);
    expect(states[2].respawn).toBe(0);
    // Tick 3: hit where it stands, and gone.
    expect(states[3].lives).toBe(lives - 1);
    expect(states[3].respawn).toBeGreaterThan(0);
    expect(states[3].mazeratShots).toEqual([]);
  });

  it("the Vermazer moves onto it on tick 3 and is hit on tick 4, a tick the shot does not step", () => {
    const vermazer = { x: column - VERMAZER - 0.2, y: 96 };
    const states = run(arena({ vermazer, mazeratShots: [upShot] }), [
      NO_INPUT,
      NO_INPUT,
      FORWARD,
      NO_INPUT,
    ]);
    const lives = states[0].lives;
    expect(states[3].mazeratShots.map(look)).toEqual([
      flying({ x: column, y: 98 }, UP),
    ]);
    expect(states[3].vermazer.x).toBeCloseTo(
      column - VERMAZER - 0.2 + 1 / 3,
      9,
    );
    expect(states[3].vermazer.y).toBe(96);
    expect(states[3].lives).toBe(lives);
    expect(states[3].respawn).toBe(0);
    expect(states[4].lives).toBe(lives - 1);
    expect(states[4].respawn).toBeGreaterThan(0);
    expect(states[4].mazeratShots).toEqual([]);
  });

  // A Mazerat going right steps on ticks 1 and 11, kept on course, from S: its footprint is at
  // columns S.x + 1 to S.x + 5 from tick 1, and S.x + 2 to S.x + 6 from tick 11. A Vermazer's
  // shot going left along its rows, put in at S.x + 11.8, moves 0.6 cells on every tick from
  // tick 1 (3D-3): after tick 11 its left edge is at S.x + 5.2, clear of the Mazerat before its
  // step, so the Mazerat steps onto it. The Vermazer is far below, so the Mazerat draws only
  // its keep chance.
  const S = { x: 100, y: 100 };
  const below = { x: S.x, y: S.y + 150 };

  it("a Mazerat steps onto a Vermazer's shot on tick 11 and is hit on tick 12", () => {
    let state = arena({
      vermazer: below,
      mazerats: [mazerat(S, RIGHT)],
      rng: rngIn(KEEPS, KEEPS),
    });
    state = { ...state, shots: [{ x: S.x + 11.8, y: S.y, dx: -1, dy: 0 }] };
    for (let t = 1; t <= 12; t++) {
      state = step(state, NO_INPUT);
      if (t < 12) {
        expect(state.mazerats, `tick ${t}`).toHaveLength(1);
        expect(state.shots, `tick ${t}`).toHaveLength(1);
        expect(state.shots[0].x, `tick ${t}`).toBeCloseTo(
          S.x + 11.8 - 0.6 * t,
          9,
        );
        expect(state.shots[0].y, `tick ${t}`).toBe(S.y);
      }
      if (t === 11) {
        // The Mazerat stepped onto the shot and was not hit on this tick.
        expect(where(state.mazerats[0])).toEqual({ x: S.x + 2, y: S.y });
      }
    }
    // Tick 12: the Mazerat is hit and the shot is gone.
    expect(state.mazerats).toEqual([]);
    expect(state.shots).toEqual([]);
  });
});
describe("2.5 Bullets: the fire rate is unchanged", () => {
  it.each(EIGHT)(
    "holding fire %s fires on ticks 1, 14, 27 and 40, every 13 ticks",
    (_name, d) => {
      const states = run(arena(), [
        fire(d),
        ...Array.from({ length: 44 }, () => FIRE),
      ]);
      const fired = range(1, 45).filter(
        (t) => states[t].shots.length > states[t - 1].shots.length,
      );
      expect(fired).toEqual([1, 1 + FIRE_TICKS, 1 + 2 * FIRE_TICKS, 40]);
    },
  );
});
