import { describe, expect, it } from "vitest";
import { cellAt, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";

// Spec 2.4, 2.5, 2.6, 2.10, 4.3, 6.2 and 9.1 WP 16: bouncing shots in whole games, run
// headless from a seed, a skill level and scripted input.
//
// Every tick, every shot in flight is accounted for.
// - Spec 3D-3 (Firing, WP 11): a Vermazer's shot (`state.shots`) moves 0.6 cells along its
//   direction (`dx`, `dy`) on every tick after the tick it appears, one axis at a time, x
//   first, then y. When its footprint at an axis's new place would overlap a wall it keeps its
//   place on that axis and bounces (that axis's direction reverses, one of its N bounces used),
//   unless the letter has no bouncing, it has no bounces left, or it meets the wall head-on
//   (within 10 degrees of straight at it): then it disappears where it stood. Otherwise it is
//   new: a shot fired this tick (its number is above the `shotsFired` before it, WP 10), at the
//   start position along the Vermazer's heading. No shot bounces more than 8 times. The shots
//   are told apart by their numbers; their positions are real, compared to within EPS, and a
//   move that comes within EPS of a wall, or a meeting within EPS of 10 degrees, is not
//   checked.
// - A Mazerat's shot (`state.mazeratShots`) either stepped on along its direction or stayed
//   put, as the cycle of 2.5 (v0.25, WP 16c) says, or is new, just outside a Mazerat's
//   footprint in the Mazerat's direction or one-eighth of a turn from it (2.4, 6.2, v0.25): it
//   never bounces.
// No cell covered by a shot is a wall (6.2). At letters without bouncing, no shot bounces. The
// same seed and input log give the same game.

type Axis = -1 | 0 | 1;
type Dir = readonly [dx: Axis, dy: Axis];

const SHOT = 2;
const MAZERAT_W = 4;
const MAZERAT_H = 2;
const MOST = 8; // 2.5: N is at most 8
const SPEED = 0.6; // cells per tick (3D-3)
const EPS = 1e-9;
const HEAD_ON = Math.tan((10 * Math.PI) / 180); // 3D-3: within 10 degrees
const MINUTE = 60 * 60;
const SLOW = 120_000;

const UP: Dir = [0, -1];
const UP_RIGHT: Dir = [1, -1];
const RIGHT: Dir = [1, 0];
const DOWN_RIGHT: Dir = [1, 1];
const DOWN: Dir = [0, 1];
const DOWN_LEFT: Dir = [-1, 1];
const LEFT: Dir = [-1, 0];
const UP_LEFT: Dir = [-1, -1];
const AXES: Axis[] = [-1, 0, 1];

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function wrapped(maze: Grid, p: Point): Point {
  return { x: mod(p.x, maze.width), y: mod(p.y, maze.height) };
}

function plus(p: Point, [dx, dy]: Dir): Point {
  return { x: p.x + dx, y: p.y + dy };
}

function at(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

// The 8 directions clockwise on the screen, and the one k eighths of a turn from d.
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

function rotate(d: Dir, k: number): Dir {
  const i = CLOCKWISE.findIndex((c) => c[0] === d[0] && c[1] === d[1]);
  return CLOCKWISE[(((i + k) % 8) + 8) % 8];
}

// Spec 2.5 (v0.25): whether a shot steps on the t-th tick after the tick it appeared on.
function stepsOn(t: number): boolean {
  return t > 0 && [0, 1, 3].includes(t % 5);
}

function dirOf(s: { readonly dx: number; readonly dy: number }): Dir {
  return [(s.dx + 0) as Axis, (s.dy + 0) as Axis];
}

function same(a: Dir, b: Dir): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function diagonal([dx, dy]: Dir): boolean {
  return dx !== 0 && dy !== 0;
}

function inside(maze: Grid, { x, y }: Point): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    x < maze.width &&
    y >= 0 &&
    y < maze.height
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

// Spec 2.5: the position after a diagonal shot's first straight step from p: horizontal
// heading up, vertical heading down.
function firstStep(p: Point, [dx, dy]: Dir): Point {
  return dy < 0 ? { x: p.x + dx, y: p.y } : { x: p.x, y: p.y + dy };
}

// Spec 2.5 and 2.10: whether a shot at p going d may not move on.
function blockedAt(maze: Grid, p: Point, d: Dir): { blocked: boolean } {
  const blocked =
    !fits(maze, plus(p, d)) || (diagonal(d) && !fits(maze, firstStep(p, d)));
  return { blocked };
}

// Spec 2.10: where a shot fired d appears, next to a footprint of width x height at p.
function spawnNext(p: Point, width: number, height: number, [dx, dy]: Dir) {
  return {
    x: dx < 0 ? p.x - SHOT : dx > 0 ? p.x + width : p.x + (width - SHOT) / 2,
    y: dy < 0 ? p.y - SHOT : dy > 0 ? p.y + height : p.y + (height - SHOT) / 2,
  };
}

// The signed distance from a to b along an axis that wraps after `size`, the short way round.
function delta(a: number, b: number, size: number): number {
  const d = mod(b - a, size);
  return d > size / 2 ? d - size : d;
}

function near(maze: Grid, a: Point, b: Point): boolean {
  return (
    Math.abs(delta(a.x, b.x, maze.width)) < EPS &&
    Math.abs(delta(a.y, b.y, maze.height)) < EPS
  );
}

// How far a shot's footprint at p reaches into the walls, with wrap-around: above 0 when it
// overlaps a wall cell (by the smaller of its two overlaps with it), 0 or below when clear.
function wallDepth(maze: Grid, p: Point): number {
  let depth = -1;
  for (let cy = Math.floor(p.y) - 1; cy <= Math.ceil(p.y + SHOT); cy++) {
    for (let cx = Math.floor(p.x) - 1; cx <= Math.ceil(p.x + SHOT); cx++) {
      if (cellAt(maze, { x: cx, y: cy }) !== "wall") continue;
      const ox = Math.min(p.x + SHOT, cx + 1) - Math.max(p.x, cx);
      const oy = Math.min(p.y + SHOT, cy + 1) - Math.max(p.y, cy);
      depth = Math.max(depth, Math.min(ox, oy));
    }
  }
  return depth;
}

function rad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

// Spec 3D-3: where a shot fired along `heading` by the Vermazer at v starts, not wrapped.
function startOf(v: Point, heading: number): Point {
  const c = Math.cos(rad(heading));
  const s = Math.sin(rad(heading));
  const t = 3 / Math.max(Math.abs(c), Math.abs(s));
  return { x: v.x + 2 + t * c - 1, y: v.y + 2 + t * s - 1 };
}

// Whether shot a goes against b on an axis: it bounced on the tick between.
function sign(a: Flying, b: Flying): boolean {
  return a.dx * b.dx < 0 || a.dy * b.dy < 0;
}

interface Flying {
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
}

type Flight =
  | { readonly kind: "flies"; readonly to: Flying; readonly bounced: string[] }
  | {
      readonly kind: "stops";
      readonly bounced: string[];
      readonly headOn: boolean;
    }
  | { readonly kind: "unclear" };

// Spec 3D-3: one tick of a Vermazer's shot at s with `left` bounces left (Infinity when the
// test does not know its N), walls only.
function fly(maze: Grid, s: Flying, left: number): Flight {
  let { x, y, dx, dy } = s;
  const bounced: string[] = [];
  for (const axis of ["x", "y"] as const) {
    const next =
      axis === "x" ? { x: x + SPEED * dx, y } : { x, y: y + SPEED * dy };
    const depth = wallDepth(maze, next);
    if (Math.abs(depth) < EPS) return { kind: "unclear" };
    if (depth <= 0) {
      ({ x, y } = next);
      continue;
    }
    const [along, across] =
      axis === "x"
        ? [Math.abs(dx), Math.abs(dy)]
        : [Math.abs(dy), Math.abs(dx)];
    if (Math.abs(across - HEAD_ON * along) < 1e-6) return { kind: "unclear" };
    const headOn = across < HEAD_ON * along;
    if (headOn || bounced.length >= left) {
      return { kind: "stops", bounced, headOn };
    }
    bounced.push(axis);
    if (axis === "x") dx = -dx;
    else dy = -dy;
  }
  return {
    kind: "flies",
    to: { x: mod(x, maze.width), y: mod(y, maze.height), dx, dy },
    bounced,
  };
}

function drawer(seed: number): (n: number) => number {
  let rng: Rng = createRng(seed);
  return (n) => {
    const [value, next] = nextFloat(rng);
    rng = next;
    return Math.floor(value * n);
  };
}

// A scripted input log: new movement and fire keys every 20 ticks, three times in four a
// diagonal fire key; Space now and then.
function inputLog(seed: number, ticks: number): InputState[] {
  const draw = drawer(seed);
  const log: InputState[] = [];
  let keys = NO_INPUT;
  for (let t = 0; t < ticks; t++) {
    if (t % 20 === 0) {
      keys = {
        ...NO_INPUT,
        forward: AXES[draw(3)],
        strafe: AXES[draw(3)],
        fast: draw(8) === 0,
        fire: true,
      };
      // Spec 3D-3: a turn of a multiple of 22.5 degrees on the first tick, three times in four
      // one off the axes, so that shots meet walls at many angles, head-on too.
      const turn = draw(4) === 0 ? draw(4) * 90 : draw(16) * 22.5;
      log.push({ ...keys, turn });
      continue;
    }
    log.push(keys);
  }
  return log;
}

interface Watch {
  readonly bouncing: boolean;
  readonly problems: string[];
  /** The bounces seen of each kind: "x", "y", "both" (two on one tick), "head-on" (a stop). */
  readonly kinds: Map<string, number>;
  /** The bounces of each Vermazer's shot in flight, by its number. */
  counts: Map<number, number>;
  /** The ticks since each Mazerat's shot in flight appeared, in the order of
   * `state.mazeratShots`. */
  mazeratAges: number[];
  /** Mazerats' shots that stayed put on a tick their step was not due. */
  stayed: number;
  most: number;
  /** The Vermazer's shots fired off the axes, which can bounce. */
  angledShots: number;
}

// Spec 2.4, 2.5, 2.10 and 6.2: every shot after the tick from `before` to `after`, accounted
// for.
function check(
  watch: Watch,
  before: GameState,
  after: GameState,
  tick: number,
): void {
  const { maze } = after;
  const report = (what: string): void => {
    if (watch.problems.length < 10) {
      watch.problems.push(`tick ${tick}: ${what}`);
    }
  };
  const count = (kind: string): void => {
    watch.kinds.set(kind, (watch.kinds.get(kind) ?? 0) + 1);
  };
  const counts = new Map<number, number>();
  for (const b of before.shots) {
    const n = b.number ?? 0;
    const was = watch.counts.get(n) ?? 0;
    const now = after.shots.filter((a) => a.number === b.number);
    const what = `the Vermazer's shot ${n} at ${b.x},${b.y} going ${b.dx},${b.dy}`;
    if (now.length > 1) report(`${what} is there twice`);
    const flight = fly(maze, b, watch.bouncing ? Infinity : 0);
    if (flight.kind === "unclear") {
      if (now.length > 0) counts.set(n, was + (sign(now[0], b) ? 1 : 0));
      continue;
    }
    if (flight.kind === "stops") {
      if (flight.headOn) {
        count("head-on");
        if (now.length > 0) report(`${what} met a wall head-on and flew on`);
      } else if (now.length > 0) {
        if (!watch.bouncing)
          report(`${what} bounced at a letter without bouncing`);
        else
          report(`${what} has no bounces left, the test thinks, yet flies on`);
      }
      continue;
    }
    if (now.length === 0) continue; // it hit something, or used its last bounce
    const a = now[0];
    if (!near(maze, a, flight.to)) {
      report(
        `${what} went to ${a.x},${a.y}, not ${flight.to.x},${flight.to.y}`,
      );
    } else if (
      Math.abs(a.dx - flight.to.dx) > EPS ||
      Math.abs(a.dy - flight.to.dy) > EPS
    ) {
      report(
        `${what} turned to ${a.dx},${a.dy}, not ${flight.to.dx},${flight.to.dy}`,
      );
    }
    for (const axis of flight.bounced) count(axis);
    if (flight.bounced.length === 2) count("both");
    counts.set(n, was + flight.bounced.length);
  }
  for (const a of after.shots) {
    const n = a.number ?? 0;
    if (
      wallDepth(maze, a) > EPS ||
      !(a.x >= 0 && a.x < maze.width && a.y >= 0 && a.y < maze.height)
    ) {
      report(`a Vermazer's shot at ${a.x},${a.y} covers a wall`);
    }
    if (n > before.shotsFired) {
      const heading = after.vermazer.heading;
      if (
        !near(maze, a, startOf(after.vermazer, heading)) ||
        Math.abs(a.dx - Math.cos(rad(heading))) > EPS ||
        Math.abs(a.dy - Math.sin(rad(heading))) > EPS
      ) {
        report(
          `a new shot at ${a.x},${a.y} going ${a.dx},${a.dy} is not where a shot along ${heading} starts`,
        );
      }
      if (heading % 90 !== 0) watch.angledShots++;
      counts.set(n, 0);
    } else if (!counts.has(n)) {
      report(`a Vermazer's shot ${n} at ${a.x},${a.y} came from nowhere`);
    }
    const bounces = counts.get(n) ?? 0;
    if (bounces > MOST) report(`a shot bounced ${bounces} times`);
    watch.most = Math.max(watch.most, bounces);
  }
  watch.counts = counts;

  const mazeratAges: number[] = [];
  const usedMazerat = new Set<number>();
  for (const a of after.mazeratShots) {
    const d = dirOf(a);
    if (!inside(maze, a) || !fits(maze, a)) {
      report(`a Mazerat's shot at ${a.x},${a.y} covers a wall`);
    }
    const flown = before.mazeratShots.findIndex((b, i) => {
      if (usedMazerat.has(i) || !same(dirOf(b), d)) return false;
      if (!stepsOn(watch.mazeratAges[i] + 1)) {
        if (at(b, a)) watch.stayed++;
        return at(b, a);
      }
      return !blockedAt(maze, b, d).blocked && at(wrapped(maze, plus(b, d)), a);
    });
    const fired = after.mazerats.some((s) =>
      [0, 1, -1].some((k) => {
        const F = rotate(dirOf(s), k);
        return (
          same(F, d) &&
          at(wrapped(maze, spawnNext(s, MAZERAT_W, MAZERAT_H, F)), a)
        );
      }),
    );
    if (flown < 0 && !fired) {
      report(
        `a Mazerat's shot at ${a.x},${a.y} going ${d.join(",")} came from nowhere`,
      );
    }
    if (flown >= 0) usedMazerat.add(flown);
    mazeratAges.push(flown < 0 ? 0 : watch.mazeratAges[flown] + 1);
  }
  watch.mazeratAges = mazeratAges;
}

function play(seed: number, skill: string, ticks: number): Watch {
  let state: GameState = { ...createGame(seed, skill), lives: 1000 };
  const watch: Watch = {
    bouncing: /^[G-LQ-Z]/.test(skill),
    problems: [],
    kinds: new Map(),
    counts: new Map(),
    mazeratAges: [],
    stayed: 0,
    most: 0,
    angledShots: 0,
  };
  for (const [i, keys] of inputLog(seed + 1, ticks).entries()) {
    const before = state;
    state = step(state, keys);
    check(watch, before, state, i + 1);
    if (state.cleared || state.gameOver) break;
  }
  return watch;
}

// ===========================================================================================

describe("6.2 Invariants: shots in whole games at letters with bouncing (2.5, 2.10, 3D-3)", () => {
  const cases = [
    [31, "G5"],
    [32, "L9"],
    [33, "R3"],
    [34, "W7"],
    [35, "Z9"],
  ] as const;
  const seen = new Map<string, Watch>();
  const watchOf = (seed: number, skill: string): Watch => {
    const key = `${seed} ${skill}`;
    let w = seen.get(key);
    if (w === undefined) {
      w = play(seed, skill, 2 * MINUTE);
      seen.set(key, w);
    }
    return w;
  };

  it.each(cases)(
    "seed %d at %s, two minutes of moving and firing: every shot moves, bounces or is new as 2.5 and 3D-3 say",
    (seed, skill) => {
      expect(watchOf(seed, skill).problems).toEqual([]);
    },
    SLOW,
  );

  it(
    "the Vermazer's shots bounce in these games, off walls on either axis, and stop head-on",
    () => {
      // Guard: the checks above saw bounces and stops, so they checked something.
      const kinds = new Map<string, number>();
      let most = 0;
      let angledShots = 0;
      for (const [seed, skill] of cases) {
        const w = watchOf(seed, skill);
        for (const [k, n] of w.kinds) kinds.set(k, (kinds.get(k) ?? 0) + n);
        most = Math.max(most, w.most);
        angledShots += w.angledShots;
      }
      expect(angledShots).toBeGreaterThan(50);
      // And the Mazerats' shots stayed put between their steps (2.5, v0.25).
      expect(
        cases.some(([seed, skill]) => watchOf(seed, skill).stayed > 0),
      ).toBe(true);
      for (const kind of ["x", "y", "head-on"]) {
        expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(5);
      }
      expect(most).toBeGreaterThan(1);
    },
    SLOW,
  );
});

describe("6.2 Invariants: no shot bounces at letters without bouncing (2.5, 2.6)", () => {
  it.each([
    [41, "A5"],
    [42, "F9"],
    [43, "P3"],
  ] as const)(
    "seed %d at %s, two minutes of moving and firing",
    (seed, skill) => {
      const w = play(seed, skill, 2 * MINUTE);
      expect(w.problems).toEqual([]);
      for (const kind of ["x", "y", "both"]) {
        expect(w.kinds.get(kind) ?? 0, kind).toBe(0);
      }
      // Guard: shots off the axes were fired, so they could have bounced.
      expect(w.angledShots).toBeGreaterThan(10);
    },
    SLOW,
  );
});

describe("6.2 Determinism with bouncing shots", () => {
  it.each([0, 7, 2 ** 32 - 1])(
    "seed %d at L9 and the same input log give the same game",
    (seed) => {
      const log = inputLog(seed + 5, MINUTE);
      let a = createGame(seed, "L9");
      let b = createGame(seed, "L9");
      for (const keys of log) {
        a = step(a, keys);
        b = step(b, keys);
      }
      expect(a).toEqual(b);
    },
    SLOW,
  );
});
