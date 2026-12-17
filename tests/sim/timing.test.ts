import { describe, expect, it } from "vitest";
import { cellAt, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 2.2, 2.5, 4.3, 6.2 and 9.1 WP 08b: whole games at 60 ticks/s, run headless from a seed
// and scripted input in which keys are pressed and released at random, often for only a tick
// or two. Every tick is checked against the test's own model of the speed rules. (WP 05 moved
// the checks of the Vermazer's movement to tests/sim/movement.test.ts, 3D-3.)
//
// - Spec 3D-3 (Firing, WP 11): every shot in flight moves 0.6 cells along its direction on
//   every tick after the tick it appears (36 cells/s), one axis at a time, x first, then y. The
//   games are at A1, where shots do not bounce: when its footprint at an axis's new place would
//   overlap a wall, the shot disappears where it stood.
// - A shot fires on a tick fire is held, fast (Space) is not held and at least 13 ticks have
//   passed since the last shot, unless its start overlaps a wall; then it uses no time. It
//   fires along the heading after this tick's turn and move (3D-3), its centre t (cos, sin) on
//   from the Vermazer's centre, t = 3 / max(|cos|, |sin|).
//
// The shots are told apart by their numbers (WP 10): a shot fired on a tick has a number above
// the state's `shotsFired` before it. Positions are real, so they are compared to within EPS,
// and a move that comes within EPS of a wall may go either way.

type Axis = -1 | 0 | 1;
type Shot = GameState["shots"][number];

const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)
const SPEED = 0.6; // cells per tick (3D-3)
const EPS = 1e-9;
const FIRE_TICKS = 13;
const SEEDS = Array.from({ length: 20 }, (_, i) => i * 7919 + 5);
const TICKS = 60 * 60; // one minute at 60 ticks/s (4.3)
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

type Flight =
  | { readonly kind: "moves"; readonly to: Point }
  | { readonly kind: "stops"; readonly onY: boolean }
  | { readonly kind: "either" };

// Spec 3D-3: one tick of a shot at p going (dx, dy) with no bounces, walls only.
function fly(maze: Grid, p: Point, dx: number, dy: number): Flight {
  let at = p;
  for (const axis of ["x", "y"] as const) {
    const next =
      axis === "x"
        ? { x: at.x + SPEED * dx, y: at.y }
        : { x: at.x, y: at.y + SPEED * dy };
    const depth = wallDepth(maze, next);
    if (Math.abs(depth) < EPS) return { kind: "either" };
    if (depth > 0) return { kind: "stops", onY: axis === "y" };
    at = next;
  }
  return { kind: "moves", to: at };
}

// Plays `ticks` ticks, holding new keys every 1 to `hold` ticks: forward and strafe any of -1,
// 0 and 1, a turn of up to 90 degrees either way one time in three, fast (Space) one time in
// three, and fire two times in three.
function play(
  start: GameState,
  seed: number,
  ticks: number,
  hold: number,
  onTick: (
    before: GameState,
    after: GameState,
    input: InputState,
    tick: number,
  ) => void,
): GameState {
  const draw = drawer(seed);
  let state = start;
  let tick = 1;
  while (tick <= ticks) {
    const input: InputState = {
      ...NO_INPUT,
      forward: AXES[draw(3)],
      strafe: AXES[draw(3)],
      turn: draw(3) === 0 ? (draw(721) - 360) / 4 : 0,
      fast: draw(3) === 0,
      fire: draw(3) > 0,
    };
    for (let i = 1 + draw(hold); i > 0 && tick <= ticks; i--, tick++) {
      const before = state;
      state = step(state, input);
      onTick(before, state, input, tick);
    }
  }
  return state;
}

describe("2.5 Bullets / 3D-3 Firing: shot speed and fire rate over whole games (2.2, 4.3)", () => {
  it.each(SEEDS)(
    "in a generated maze, moving and firing at random (seed %d)",
    (seed) => {
      // At A1, without nests or Mazerats (WP 09), so that only walls stop the shots.
      const game: GameState = { ...createGame(seed), nests: [], mazerats: [] };
      const maze = game.maze;
      const problems: string[] = [];
      let lastShot: number | undefined;
      let fired = 0;
      let moved = 0;
      let stopped = 0;
      let stoppedOnY = 0;
      let refusedForSpace = 0;
      let refusedForWait = 0;

      play(game, seed, TICKS, 20, (before, after, input, tick) => {
        const what = (s: Shot): string =>
          `tick ${tick}: shot ${s.number} at ${s.x},${s.y} going ${s.dx},${s.dy}`;
        // Every shot in flight moves 0.6 cells along its direction, or stops at a wall.
        for (const s of before.shots) {
          const now = after.shots.filter((a) => a.number === s.number);
          if (now.length > 1) problems.push(`${what(s)}: more than one`);
          const flight = fly(maze, s, s.dx, s.dy);
          if (flight.kind === "either") continue;
          if (flight.kind === "stops") {
            stopped++;
            if (flight.onY) stoppedOnY++;
            if (now.length > 0) problems.push(`${what(s)}: not stopped`);
            continue;
          }
          moved++;
          if (now.length === 0) problems.push(`${what(s)}: stopped`);
          else if (!near(maze, now[0], flight.to)) {
            problems.push(`${what(s)}: went to ${now[0].x},${now[0].y}`);
          } else if (now[0].dx !== s.dx || now[0].dy !== s.dy) {
            problems.push(`${what(s)}: turned`);
          }
        }

        // The new shots: at most one, fired by the rules.
        const added = after.shots.filter(
          (s) => (s.number ?? 0) > before.shotsFired,
        );
        const held = input.fire;
        const due = lastShot === undefined || tick - lastShot >= FIRE_TICKS;
        const heading = after.vermazer.heading;
        const start = startOf(after.vermazer, heading);
        const startDepth = wallDepth(maze, start);
        if (added.length > 1) {
          problems.push(`tick ${tick}: ${added.length} new shots`);
        }
        for (const s of added) {
          if (!held) problems.push(`${what(s)}: fire not held`);
          else if (input.fast) problems.push(`${what(s)}: fast held`);
          else if (!due) {
            problems.push(
              `${what(s)}: only ${tick - (lastShot ?? 0)} ticks after the last`,
            );
          } else if (
            Math.abs(s.dx - Math.cos(rad(heading))) > EPS ||
            Math.abs(s.dy - Math.sin(rad(heading))) > EPS
          ) {
            problems.push(`${what(s)}: not along the heading ${heading}`);
          } else if (!near(maze, s, start)) {
            problems.push(`${what(s)}: not where a shot starts`);
          } else if (startDepth > EPS) {
            problems.push(`${what(s)}: its start overlaps a wall`);
          }
        }
        if (added.length > 0) {
          lastShot = tick;
          fired++;
        } else if (held && !input.fast && due) {
          // Not fired: only right if its start overlaps a wall.
          if (startDepth < -EPS) {
            problems.push(
              `tick ${tick}: no shot fired along ${heading}, ${lastShot === undefined ? "none before" : `${tick - lastShot} ticks after the last`}`,
            );
          }
        } else if (held && input.fast && due) {
          refusedForSpace++;
        } else if (held && !due) {
          refusedForWait++;
        }
      });

      expect(problems.slice(0, 20)).toEqual([]);
      // Guards: plenty of shots, flying and stopped by walls on either axis, and held back by
      // Space and by the wait.
      expect(fired).toBeGreaterThan(50);
      expect(moved).toBeGreaterThan(1000);
      expect(stopped).toBeGreaterThan(30);
      expect(stoppedOnY).toBeGreaterThan(5);
      expect(refusedForSpace).toBeGreaterThan(20);
      expect(refusedForWait).toBeGreaterThan(500);
    },
  );
});
