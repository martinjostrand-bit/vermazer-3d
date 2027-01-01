import { describe, expect, it } from "vitest";
import { createGrid } from "../../src/core/grid";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";
import { aim, headingOf } from "../aim";

// Spec 3D-11 (Modules), 3D-12.1 WP 04 and WP 15f and 3D-14: the view-only data that only the 2D
// view used leaves `core/`: the direction of the last shot the Vermazer fired (where the 2D
// Vermazer's pupils looked, `state.aim`). The game state does not have that field, in a new game
// or after any tick.
//
// The view-only data that the 3D view uses stays (3D-11): the identities of Mazerats and ghosts
// (`state.nextId`, each Mazerat's `id`), the bursts (`state.bursts`), the Vermazer shot count
// (`state.shotsFired`), the slides (`state.motion`) and, from WP 15f, the identities of the
// Mazerats whose shot appeared on the latest tick (`state.mazeratsFired`, for their mouths, see
// tests/unit/mazerats-fired.test.ts). The tests check that these are there, so that the removal
// takes only the 2D-only field.
//
// 6.3 rule 2, WP 15f: WP 04 also removed which Mazerats fired on a tick (`state.fired`), and these
// tests checked that the game state had no field for it; WP 15f brings it back for the 3D view as
// `state.mazeratsFired`.
//
// With nothing left of the last firing direction, two games that differ only in which way the
// Vermazer's last shot went are the same game once that shot is gone.

type Axis = -1 | 0 | 1;
type Dir = readonly [dx: Axis, dy: Axis];

const EIGHT: [name: string, d: Dir][] = [
  ["up", [0, -1]],
  ["up-right", [1, -1]],
  ["right", [1, 0]],
  ["down-right", [1, 1]],
  ["down", [0, 1]],
  ["down-left", [-1, 1]],
  ["left", [-1, 0]],
  ["up-left", [-1, -1]],
];

const FIRE_TICKS = 13; // ticks from one shot to the next, at least (2.5)

// The 2D-only field (3D-11, Modules).
const LAST_SHOT_DIRECTION = "aim";

// The view-only data the 3D view uses, which stays (3D-11, Modules).
const KEPT = [
  "nextId",
  "bursts",
  "shotsFired",
  "motion",
  "mazeratsFired",
] as const;

// Spec 3D-3: turns the Vermazer in `state` to face d and fires, so that the shot goes d.
function fire(state: GameState, d: Dir): InputState {
  return aim(state, d);
}

function steps(state: GameState, input: InputState, ticks: number) {
  let current = state;
  for (let t = 0; t < ticks; t++) current = step(current, input);
  return current;
}

// A new game, without nests, in a field 64 x 48 whose only walls are column 0 and row 0. The
// maze wraps (2.1), so every shot the Vermazer fires, straight or diagonal, reaches a wall and
// disappears within 150 ticks (at least 36 cells/s, 2.5). At A1 diagonal shots do not bounce
// (2.6).
function boxed(): GameState {
  return {
    ...createGame(1),
    maze: createGrid(64, 48, ({ x, y }) =>
      x === 0 || y === 0 ? "wall" : "open",
    ),
    nests: [],
  };
}

function expectNoTwoDFields(state: GameState, what: string): void {
  for (const field of KEPT) {
    expect(state, `${what}: keeps ${field}`).toHaveProperty(field);
  }
  expect(state, what).not.toHaveProperty(LAST_SHOT_DIRECTION);
}

describe("3D-11 Modules: the game state no longer keeps the 2D-only view data", () => {
  it.each([
    [0, "A1"],
    [1, "A1"],
    [42, "M5"],
    [2026, "Z9"],
    [2 ** 32 - 1, "C3"],
  ])(
    "a new game (seed %d, %s) has no last firing direction, and keeps the view-only data of the 3D view",
    (seed, skill) => {
      expectNoTwoDFields(createGame(seed, skill), "new game");
    },
  );

  it("a game in which the Vermazer fires in each of the 8 directions never keeps the last firing direction", () => {
    let state = boxed();
    for (const [name, d] of EIGHT) {
      const before = state.shotsFired;
      state = step(state, fire(state, d));
      // Guard: a shot was fired, and it is still numbered (3D-11: the shot count stays).
      expect(state.shotsFired, `firing ${name}`).toBe(before + 1);
      expect(
        state.shots.map((s) => s.number),
        `firing ${name}`,
      ).toContain(before + 1);
      expectNoTwoDFields(state, `after firing ${name}`);
      for (let t = 1; t < FIRE_TICKS; t++) {
        state = step(state, NO_INPUT);
        expectNoTwoDFields(state, `${t} ticks after firing ${name}`);
      }
    }
  });

  it("once its shot is gone, the game is the same whichever way the Vermazer fired it", () => {
    const after = EIGHT.map(([name, d]) => {
      const start = boxed();
      const fired = step(start, fire(start, d));
      // Guard: a shot was fired...
      expect(fired.shots, `firing ${name}`).toHaveLength(1);
      const gone = steps(fired, NO_INPUT, 200);
      // ...and it hit a wall and is gone.
      expect(gone.shots, `firing ${name}`).toEqual([]);
      // The Vermazer turned to fire (3D-3), and its heading is its own, not view-only data:
      // the rest of the game is compared.
      expect(gone.vermazer.heading, `firing ${name}`).toBe(headingOf(d));
      return [
        name,
        { ...gone, vermazer: { ...gone.vermazer, heading: 0 } },
      ] as const;
    });
    const [, first] = after[0];
    for (const [name, state] of after.slice(1)) {
      expect(state, `fired ${name} and fired ${EIGHT[0][0]}`).toEqual(first);
    }
  });

  it("a game in which Mazerats fire keeps which Mazerats' shots appeared by their identities, and never the last firing direction", () => {
    // A whole game at A9, the Vermazer standing still with lives enough to play on, until
    // Mazerats' shots have appeared on 20 ticks.
    let state: GameState = { ...createGame(3, "A9"), lives: 1000 };
    expectNoTwoDFields(state, "tick 0");
    let firingTicks = 0;
    for (let tick = 1; tick <= 20_000 && firingTicks < 20; tick++) {
      const before = state;
      state = step(state, NO_INPUT);
      // A Mazerat's shot appeared on this tick at least when there are more in flight.
      if (state.mazeratShots.length > before.mazeratShots.length) firingTicks++;
      expectNoTwoDFields(state, `tick ${tick}`);
      for (const m of state.mazerats) {
        expect(m, `tick ${tick}: a Mazerat's identity`).toHaveProperty("id");
      }
      const ids = state.mazerats.map((m) => m.id);
      for (const id of state.mazeratsFired) {
        expect(ids, `tick ${tick}: a Mazerat that fired`).toContain(id);
      }
    }
    // Guard: Mazerats fired on many ticks, so each of those ticks was checked.
    expect(firingTicks).toBeGreaterThanOrEqual(20);
  }, 60_000);
});
