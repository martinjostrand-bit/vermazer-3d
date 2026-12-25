import { describe, expect, it } from "vitest";
import { createGrid, type Grid } from "../../src/core/grid";
import { TICK_MS } from "../../src/core/loop";
import {
  createGame,
  NO_INPUT,
  step as coreStep,
  type GameState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as page from "../../src/page";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-11 (Modules), 3D-6 (Figures: Blinking and mouth), 2.4 (How a Mazerat moves and fires;
// Its shot), 4.3, 3D-14 (Dec 25, 2026) and 3D-12.1 WP 15f: the game state keeps, as view-only data,
// the identities of the Mazerats whose shot appeared on the latest tick, so that the page can open
// their mouths (3, Mazerat). The rules never read it (see tests/sim/mazerats-fired.test.ts).
//
// - `state.mazeratsFired`: the identity (`id`, 3D-11) of each Mazerat whose shot appeared on the
//   latest tick, each once, in any order; empty in a new game and on every tick on which no
//   Mazerat's shot appeared. A Mazerat that fires has a shot appear just outside its footprint in
//   its firing direction (2.4: over its middle two columns when fired up or down, over its two
//   rows when fired left or right, touching the matching corner when fired diagonally), from its
//   position after its step, so the tests find which Mazerat fired by the place of each new shot
//   (2.5: a new shot has not moved yet, its `age` 0 or not given). A firing whose start would
//   cover a wall makes no shot (2.4), so no mouth opens.
// - `advanceGame` (src/page.ts, see tests/unit/page.test.ts) also returns `states`: the state after
//   each tick it ran, in order (its last is `state`; none when no tick ran), since the page reads
//   which Mazerats' shots appeared after each tick it runs for a frame (3D-6), and the tick each
//   shot appeared on times its mouth.

type Mazerat = GameState["mazerats"][number];
type Shot = GameState["mazeratShots"][number];

const SIZE = 240;
const OPEN: Grid = createGrid(SIZE, SIZE, () => "open");
const NEVER = 1_000_000; // a wait that does not run out in these tests

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function mazerat(
  id: number,
  x: number,
  y: number,
  dx: -1 | 0 | 1,
  dy: -1 | 0 | 1,
  wait: number,
): Mazerat {
  return { x, y, dx, dy, turn: 1, wait, id };
}

// A game in the open field with the Vermazer at (110, 100) in play and only `mazerats`, drawing
// from the PRNG of the new game of `seed`.
function arena(mazerats: readonly Mazerat[], seed = 1): GameState {
  const game = createGame(1, "A1");
  return {
    ...game,
    rng: createGame(seed, "A1").rng,
    maze: OPEN,
    vermazer: { x: 110, y: 100, heading: 0 },
    nests: [],
    mazerats,
    ghosts: [],
    shots: [],
    mazeratShots: [],
    respawn: 0,
  };
}

// Spec 2.4: a shot's offset from its Mazerat's footprint on one axis.
function spawnOffset(d: number, size: number): number {
  if (d < 0) return -2;
  return d > 0 ? size : (size - 2) / 2;
}

// Spec 2.5: the Mazerats' shots that appeared on the tick that made `state`.
function newShots(state: GameState): Shot[] {
  return state.mazeratShots.filter((s) => (s.age ?? 0) === 0);
}

// The identities of the Mazerats of `state` from which `shot` could have been fired.
function firersOf(state: GameState, shot: Shot): number[] {
  return state.mazerats
    .filter(
      (m) =>
        mod(m.x + spawnOffset(shot.dx, 4) - shot.x, state.maze.width) === 0 &&
        mod(m.y + spawnOffset(shot.dy, 2) - shot.y, state.maze.height) === 0,
    )
    .map((m) => m.id);
}

// The identities of the Mazerats that fired on the tick that made `state`, by their shots.
function whoFired(state: GameState): number[] {
  return newShots(state)
    .flatMap((shot) => firersOf(state, shot))
    .sort((a, b) => a - b);
}

function firedIds(state: GameState): number[] {
  return [...state.mazeratsFired].sort((a, b) => a - b);
}

// Mazerat A (identity 7) going right toward the Vermazer on its row, and B (identity 9) going left
// toward it, both stepping on the first tick; C (identity 3) far away, first in the list, never
// stepping in these tests. With the Vermazer straight ahead of them, each may fire on its step.
const A = mazerat(7, 100, 100, 1, 0, 0);
const B = mazerat(9, 120, 100, -1, 0, 0);
const C = mazerat(3, 20, 200, 0, -1, NEVER);

// The first seed from 1 on whose PRNG makes exactly the Mazerats `firing` of `mazerats` fire on
// the first tick, by their shots.
function seedWhere(
  mazerats: readonly Mazerat[],
  firing: readonly number[],
): number {
  const want = [...firing].sort((a, b) => a - b);
  for (let seed = 1; seed <= 2_000; seed++) {
    const after = step(arena(mazerats, seed), NO_INPUT);
    if (JSON.stringify(whoFired(after)) === JSON.stringify(want)) return seed;
  }
  expect.fail(`no seed up to 2000 makes ${JSON.stringify(want)} fire`);
}

describe("3D-11 Modules: the Mazerats whose shot appeared on the latest tick, in a new game", () => {
  it.each([
    [1, "A1"],
    [42, "M5"],
    [2026, "Z9"],
    [7, "D3"],
  ])("a new game (seed %d, %s) has none", (seed, skill) => {
    expect(createGame(seed, skill).mazeratsFired).toEqual([]);
  });

  it("a campaign level's new game has none (2.11)", () => {
    expect(createGame(3, "B1", 12_345).mazeratsFired).toEqual([]);
  });
});

describe("3D-11 Modules: the Mazerats whose shot appeared, set on their tick and empty on the next", () => {
  it("a Mazerat whose shot appears on a tick is listed by its identity on that tick", () => {
    const after = step(arena([C, A], seedWhere([C, A], [7])), NO_INPUT);
    // Guard: one new shot, fired by A.
    expect(whoFired(after)).toEqual([7]);
    expect(firedIds(after)).toEqual([7]);
  });

  it("the next tick, with no new shot, lists none", () => {
    let state = step(arena([C, A], seedWhere([C, A], [7])), NO_INPUT);
    // A waits 9 ticks or more after its step (2.4), and C never steps.
    for (let tick = 2; tick <= 9; tick++) {
      state = step(state, NO_INPUT);
      expect(whoFired(state), `guard: tick ${tick}`).toEqual([]);
      expect(firedIds(state), `tick ${tick}`).toEqual([]);
    }
  });

  it("a Mazerat that steps without firing is not listed", () => {
    const after = step(arena([C, A], seedWhere([C, A], [])), NO_INPUT);
    expect(after.mazeratShots, "guard: no shot appeared").toEqual([]);
    expect(firedIds(after)).toEqual([]);
  });

  it("two Mazerats whose shots appear on the same tick are both listed, each once", () => {
    const after = step(
      arena([C, A, B], seedWhere([C, A, B], [7, 9])),
      NO_INPUT,
    );
    expect(newShots(after), "guard: two new shots").toHaveLength(2);
    expect(firedIds(after)).toEqual([7, 9]);
  });

  it.each([[[7]], [[9]]])(
    "of two Mazerats stepping, only %j fires, and only it is listed",
    (firing) => {
      const after = step(
        arena([C, A, B], seedWhere([C, A, B], firing)),
        NO_INPUT,
      );
      expect(firedIds(after)).toEqual(firing);
    },
  );

  it("lists identities, not places in the list: the Mazerats' order does not change them", () => {
    const seed = seedWhere([C, A, B], [7, 9]);
    const after = step(arena([C, A, B], seed), NO_INPUT);
    expect(firedIds(after)).toEqual([7, 9]);
    // The same Mazerats in another order draw in another order, so the seed is found again.
    const turned = step(
      arena([B, A, C], seedWhere([B, A, C], [7, 9])),
      NO_INPUT,
    );
    expect(firedIds(turned)).toEqual([7, 9]);
  });

  it("a shot already in flight is not a new one: only the tick its shot appeared lists its Mazerat", () => {
    let state = step(arena([C, A], seedWhere([C, A], [7])), NO_INPUT);
    expect(firedIds(state)).toEqual([7]);
    let flying = 0;
    for (let tick = 2; tick <= 8; tick++) {
      state = step(state, NO_INPUT);
      flying += state.mazeratShots.length;
      expect(firedIds(state), `tick ${tick}`).toEqual([]);
    }
    expect(flying, "guard: the shot was in flight").toBeGreaterThan(0);
  });
});

describe("3D-11 Modules: the Mazerats whose shot appeared, in whole games", () => {
  it("on every tick of a game at A9, the Mazerats listed are those whose shots appeared, by identity", () => {
    let state: GameState = { ...createGame(3, "A9"), lives: 1000 };
    let firingTicks = 0;
    const problems: string[] = [];
    for (let tick = 1; tick <= 20_000 && firingTicks < 30; tick++) {
      state = step(state, NO_INPUT);
      const shots = newShots(state);
      const listed = firedIds(state);
      if (shots.length > 0) firingTicks++;
      const ids = new Set(state.mazerats.map((m) => m.id));
      const ok =
        listed.length === shots.length &&
        new Set(listed).size === listed.length &&
        listed.every((id) => ids.has(id)) &&
        shots.every((shot) =>
          firersOf(state, shot).some((id) => listed.includes(id)),
        );
      if (!ok && problems.length < 10) {
        problems.push(
          `tick ${tick}: listed ${JSON.stringify(listed)} for new shots ${JSON.stringify(shots)}`,
        );
      }
    }
    expect(problems).toEqual([]);
    // Guard: Mazerats fired on many ticks.
    expect(firingTicks).toBeGreaterThanOrEqual(30);
  }, 60_000);
});

describe("3D-6 Figures: Blinking and mouth, the page reads which Mazerats' shots appeared after each tick it runs (4.3)", () => {
  // A game kept from being won by a nest far off that never spawns, in which A fires on its first
  // tick.
  function busy(): GameState {
    const seed = seedWhere([C, A], [7]);
    const game = arena([C, A], seed);
    return {
      ...game,
      nests: [{ ...createGame(1, "A1").nests[0], x: 200, y: 20, wait: NEVER }],
    };
  }

  it("a frame of four ticks gives the state after each, in order, the first listing the Mazerat that fired", () => {
    const start = busy();
    const result = page.advanceGame(start, NO_INPUT, 0, 4.5 * TICK_MS);
    expect(result.state.ticks, "guard: four ticks ran").toBe(start.ticks + 4);
    expect(result.states).toHaveLength(4);
    let expected = start;
    result.states.forEach((state, i) => {
      expected = coreStep(expected, NO_INPUT);
      expect(state, `the state after tick ${i + 1}`).toEqual(expected);
    });
    expect(result.states[3]).toEqual(result.state);
    expect(firedIds(result.states[0])).toEqual([7]);
    expect(result.states.slice(1).map(firedIds)).toEqual([[], [], []]);
    // The frame's last state lists none, so the page reads each tick's.
    expect(firedIds(result.state)).toEqual([]);
  });

  it("a frame that runs no tick gives no states", () => {
    expect(page.advanceGame(busy(), NO_INPUT, 0, 0.5 * TICK_MS).states).toEqual(
      [],
    );
  });

  it("frames of one tick each give that tick's state", () => {
    const first = page.advanceGame(busy(), NO_INPUT, 0, TICK_MS);
    expect(first.states).toHaveLength(1);
    expect(firedIds(first.states[0])).toEqual([7]);
    const second = page.advanceGame(
      first.state,
      NO_INPUT,
      first.carriedMs,
      TICK_MS,
    );
    expect(second.states).toHaveLength(1);
    expect(second.states[0]).toEqual(second.state);
    expect(firedIds(second.states[0])).toEqual([]);
  });
});
