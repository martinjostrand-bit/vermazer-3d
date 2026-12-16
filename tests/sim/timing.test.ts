import { describe, expect, it } from "vitest";
import { cellAt, wrap, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";
import { firedDirection } from "../aim";

// Spec 2.2, 2.5, 4.3, 6.2 and 9.1 WP 08b: whole games at 60 ticks/s, run headless from a seed
// and scripted input in which keys are pressed and released at random, often for only a tick
// or two. Every tick is checked against the test's own model of the speed rules. (WP 05 moved
// the checks of the Vermazer's movement to tests/sim/movement.test.ts, 3D-3.)
//
// - Every shot in flight steps exactly one cell along its line on ticks 1, 3, 5, 6, 8, 10,
//   11, ... after it appears (3 steps every 5 ticks, 36 cells/s; spec 2.5 v0.25, WP 16c) and
//   stays put on the other ticks, until the position of a step is a wall or, for a diagonal
//   shot, the straight position it tests first is (horizontal heading up, vertical heading
//   down), which includes a corner gap (2.1, 2.5, 2.10).
// - A shot fires on a tick fire is held, fast (Space) is not held and at least 13 ticks have
//   passed since the last shot, unless a wall is where it would start; then it uses no time.
//   Spec 3D-3 and 3D-12 (WP 05): it fires along the heading after this tick's turn, and until
//   WP 11 it is the shot of 2.5 in the one of the 8 directions nearest the heading, just
//   outside the Vermazer's footprint at its grid position (2.10), after this tick's move.

type Axis = -1 | 0 | 1;

const VERMAZER = 4; // the Vermazer's footprint is VERMAZER x VERMAZER cells (2.10)
const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)
const FIRE_TICKS = 13;
const SEEDS = Array.from({ length: 20 }, (_, i) => i * 7919 + 5);
const TICKS = 60 * 60; // one minute at 60 ticks/s (4.3)
const AXES: Axis[] = [-1, 0, 1];

// Spec 2.5 (v0.25): whether a shot steps on the t-th tick after the tick it appeared on.
function stepsOn(t: number): boolean {
  return t > 0 && [0, 1, 3].includes(t % 5);
}

// Draws whole numbers in [0, n) from the seeded PRNG, so a script is the same on every run.
function drawer(seed: number): (n: number) => number {
  let rng: Rng = createRng(seed);
  return (n) => {
    const [value, next] = nextFloat(rng);
    rng = next;
    return Math.floor(value * n);
  };
}

function fits(maze: Grid, p: Point, size: number): boolean {
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      if (cellAt(maze, { x: p.x + dx, y: p.y + dy }) !== "open") return false;
    }
  }
  return true;
}

function same(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

// Spec 3D-3: the Vermazer's grid position, (round(x), round(y)) with wrap-around.
function gridAt(state: GameState): Point {
  return wrap(state.maze, {
    x: Math.round(state.vermazer.x),
    y: Math.round(state.vermazer.y),
  });
}

// Spec 2.10: where a Vermazer's shot appears, wrapped into the grid.
function spawnFor(maze: Grid, vermazer: Point, dx: number, dy: number): Point {
  return wrap(maze, {
    x:
      dx < 0
        ? vermazer.x - SHOT
        : dx > 0
          ? vermazer.x + VERMAZER
          : vermazer.x + 1,
    y:
      dy < 0
        ? vermazer.y - SHOT
        : dy > 0
          ? vermazer.y + VERMAZER
          : vermazer.y + 1,
  });
}

// Spec 2.1, 2.5 and 2.10: whether a shot at `p` flying (dx, dy) is stopped at its next step:
// by a wall, or for a diagonal shot by a wall at the straight position it tests first
// (horizontal heading up, vertical heading down), which includes a corner gap.
function shotBlocked(maze: Grid, p: Point, dx: number, dy: number): boolean {
  const next = { x: p.x + dx, y: p.y + dy };
  const first = dy < 0 ? { x: next.x, y: p.y } : { x: p.x, y: next.y };
  return (
    !fits(maze, next, SHOT) ||
    (dx !== 0 && dy !== 0 && !fits(maze, first, SHOT))
  );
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

describe("2.5 Bullets: shot speed and fire rate over whole games (2.2, 4.3)", () => {
  it.each(SEEDS)(
    "in a generated maze, moving and firing at random (seed %d)",
    (seed) => {
      // Without nests or Mazerats (WP 09), so that only walls stop the shots.
      const game: GameState = { ...createGame(seed), nests: [], mazerats: [] };
      const maze = game.maze;
      const problems: string[] = [];
      let lastShot: number | undefined;
      let fired = 0;
      let stopped = 0;
      let refusedForSpace = 0;
      let refusedForWait = 0;
      let stayed = 0;
      // The ticks since each shot in flight appeared, by its place and direction.
      let ages = new Map<string, number[]>();

      play(game, seed, TICKS, 20, (before, after, input, tick) => {
        // Every shot in flight steps one cell along its line when the 2.5 cycle says, or stops
        // at a wall then; on the other ticks it stays where it is.
        const left = new Map<string, number>();
        const key = (s: { x: number; y: number; dx: number; dy: number }) =>
          `${s.x},${s.y},${s.dx},${s.dy}`;
        const aged = new Map<string, number[]>();
        const age = (k: string, n: number) =>
          aged.set(k, [...(aged.get(k) ?? []), n]);
        for (const s of after.shots)
          left.set(key(s), (left.get(key(s)) ?? 0) + 1);
        for (const s of before.shots) {
          const was = ages.get(key(s))?.shift();
          if (was === undefined) {
            problems.push(`tick ${tick}: lost track of the shot at ${key(s)}`);
            continue;
          }
          const now = was + 1;
          if (stepsOn(now) && shotBlocked(maze, s, s.dx, s.dy)) {
            stopped++;
            continue;
          }
          const next = stepsOn(now)
            ? {
                ...wrap(maze, { x: s.x + s.dx, y: s.y + s.dy }),
                dx: s.dx,
                dy: s.dy,
              }
            : { x: s.x, y: s.y, dx: s.dx, dy: s.dy };
          if (!stepsOn(now)) stayed++;
          const count = left.get(key(next)) ?? 0;
          if (count === 0) {
            problems.push(
              `tick ${tick}: the shot at ${s.x},${s.y} going ${s.dx},${s.dy}, ${now} ticks after it appeared, did not ${stepsOn(now) ? "step one cell on" : "stay put"}`,
            );
          } else {
            left.set(key(next), count - 1);
            age(key(next), now);
          }
        }

        // What is left is new: at most one shot, fired by the rules.
        const added = after.shots.filter((s) => {
          const count = left.get(key(s)) ?? 0;
          if (count === 0) return false;
          left.set(key(s), count - 1);
          return true;
        });
        const held = input.fire;
        const due = lastShot === undefined || tick - lastShot >= FIRE_TICKS;
        const [fireX, fireY] = firedDirection(after.vermazer.heading);
        const spawns = [spawnFor(maze, gridAt(after), fireX, fireY)];
        if (added.length > 1) {
          problems.push(`tick ${tick}: ${added.length} new shots`);
        }
        for (const s of added) {
          const what = `tick ${tick}: a new shot at ${s.x},${s.y} going ${s.dx},${s.dy}`;
          if (!held) problems.push(`${what} with fire not held`);
          else if (input.fast) problems.push(`${what} with fast held`);
          else if (!due) {
            problems.push(
              `${what} only ${tick - (lastShot ?? 0)} ticks after the last`,
            );
          } else if (s.dx !== fireX || s.dy !== fireY) {
            problems.push(
              `${what}, the heading ${after.vermazer.heading} gives ${fireX},${fireY}`,
            );
          } else if (!spawns.some((p) => same(p, s))) {
            problems.push(`${what}, not just outside the Vermazer`);
          }
        }
        for (const s of added) age(key(s), 0);
        ages = aged;
        if (added.length > 0) {
          lastShot = tick;
          fired++;
        } else if (held && !input.fast && due) {
          // Not fired: only right if a wall is where the shot would start.
          const room = spawns.map((p) => fits(maze, p, SHOT));
          if (room.every(Boolean)) {
            problems.push(
              `tick ${tick}: no shot fired going ${fireX},${fireY}, ${lastShot === undefined ? "none before" : `${tick - lastShot} ticks after the last`}`,
            );
          }
        } else if (held && input.fast && due) {
          refusedForSpace++;
        } else if (held && !due) {
          refusedForWait++;
        }
      });

      expect(problems.slice(0, 20)).toEqual([]);
      // Guards: plenty of shots, stopped by walls, held back by Space and by the wait, and
      // staying put between steps.
      expect(fired).toBeGreaterThan(50);
      expect(stopped).toBeGreaterThan(50);
      expect(stayed).toBeGreaterThan(50);
      expect(refusedForSpace).toBeGreaterThan(20);
      expect(refusedForWait).toBeGreaterThan(500);
    },
  );
});
