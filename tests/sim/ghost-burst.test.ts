import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { Point } from "../../src/core/grid";
import { createRng, nextFloat } from "../../src/core/rng";
import {
  createGame,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";
import { aim, type Axis, type Dir } from "../aim";
// Namespace imports, so that a missing export fails these tests one by one.

// Spec 3D-6 (Effects: Ghost burst), 3D-11 (Modules), 4.3, 6.2 and Vermaze 82's 9.1 WP 29: the
// game state keeps the positions of the ghosts that burst on the latest tick (`state.bursts`, see
// tests/unit/ghost-burst.test.ts) as view-only data: the rules never read it, so it never
// changes what they decide on a later tick, and replays are unchanged.
//
// - Whole games at Z9 (ghosts, burst chance 1/32), the Vermazer standing still and firing in a
//   new direction every half second, with lives enough to play on: on every tick the game is
//   also stepped from the same state with its `bursts` replaced by other positions (and by
//   none, after a burst), and the states that gives equal the game's own. These games were
//   chosen because a ghost bursts in them; a guard checks that one does.
// - Every tick of them, `bursts` holds at most one position, only on a tick the Vermazer died,
//   and that position is one where a ghost was before the tick (a ghost does not move on the
//   step it bursts on, 2.4).
// - The recorded games of tests/sim/replay.test.ts replay the same with `bursts` changed before
//   every tick.
// - With the view running, bursts drawn by `drawGame` (with its seventh argument, the bursts
//   `ghostBursts` finds) change nothing in the game.

const MINUTE = 60 * 60;
const AXES: readonly Axis[] = [-1, 0, 1];
const SLOW = 120_000;
// Positions no ghost burst at, put in place of the ones the game keeps.
const JUNK: readonly Point[] = [
  { x: 3, y: 5 },
  { x: 200, y: 100 },
];

// Draws whole numbers below n from the game's own PRNG, seeded with `seed`.
function drawer(seed: number): (n: number) => number {
  let rng = createRng(seed);
  return (n) => {
    let v: number;
    [v, rng] = nextFloat(rng);
    return Math.floor(v * n);
  };
}

// Standing still and firing: every 30 ticks a new fire direction, (dx, dy) drawn from [-1, 0, 1]
// each, down when both are 0. Each tick the Vermazer turns to face it and fires (3D-3, 3D-12).
function standAndFire(seed: number, ticks: number): Dir[] {
  const draw = drawer(seed);
  const log: Dir[] = [];
  let dir: Dir = [0, 1];
  for (let t = 0; t < ticks; t++) {
    if (t % 30 === 0) {
      const dx = AXES[draw(3)];
      const dy = AXES[draw(3)];
      dir = [dx, dx === 0 && dy === 0 ? 1 : dy];
    }
    log.push(dir);
  }
  return log;
}

function withBursts(state: GameState, bursts: readonly Point[]): GameState {
  return { ...state, bursts };
}

// The states compare without the maze, the same object all game long.
function sameState(a: GameState, b: GameState): boolean {
  return (
    a.maze === b.maze &&
    isDeepStrictEqual({ ...a, maze: null }, { ...b, maze: null })
  );
}

interface Watch {
  readonly problems: string[];
  bursts: number;
}

// Steps `state` with `keys`, checking that the same tick from the state with other bursts kept
// gives the same, and that the bursts it keeps are as 3 says.
function checkedStep(
  watch: Watch,
  state: GameState,
  keys: InputState,
  tick: number,
): GameState {
  const report = (what: string): void => {
    if (watch.problems.length < 10)
      watch.problems.push(`tick ${tick}: ${what}`);
  };
  const next = step(state, keys);
  const others = state.bursts.length > 0 ? [JUNK, []] : [JUNK];
  for (const bursts of others) {
    const other = step(withBursts(state, bursts), keys);
    if (!sameState(other, next)) {
      report(
        `with bursts ${JSON.stringify(bursts)} kept instead of ${JSON.stringify(state.bursts)}, the tick gives another state`,
      );
    }
  }
  const bursts = next.bursts;
  if (bursts.length > 0) {
    watch.bursts += bursts.length;
    if (bursts.length > 1) report(`${bursts.length} ghosts burst on one tick`);
    if (!(state.respawn === 0 && next.respawn > 0)) {
      report("a ghost burst without killing the Vermazer");
    }
    for (const p of bursts) {
      if (!state.ghosts.some((g) => g.x === p.x && g.y === p.y)) {
        report(`a burst at (${p.x}, ${p.y}), where no ghost was`);
      }
    }
  }
  return next;
}

function play(seed: number, skill: string, ticks: number): Watch {
  const watch: Watch = { problems: [], bursts: 0 };
  let state: GameState = { ...createGame(seed, skill), lives: 1000 };
  for (const [i, dir] of standAndFire(seed + 1, ticks).entries()) {
    if (state.cleared || state.gameOver) break;
    state = checkedStep(watch, state, aim(state, dir), i + 1);
  }
  return watch;
}

describe("3D-6 Rendering and world: Ghost burst / 6.2: the burst positions in the game state never change what the rules read", () => {
  // Spec 3D-3 (WP 11): free-aim shots changed these games; seeds 1 and 30 gave way to 10 and 31.
  it.each([
    [10, "Z9"],
    [31, "Z9"],
  ] as const)(
    "seed %d at %s, two minutes standing and firing all round: every tick is the same with other burst positions kept, and a ghost bursts",
    (seed, skill) => {
      const watch = play(seed, skill, 2 * MINUTE);
      expect(watch.problems).toEqual([]);
      // Guard: a ghost burst, so the tick after it was stepped with its position kept.
      expect(watch.bursts).toBeGreaterThan(0);
    },
    SLOW,
  );

  it(
    "a new game keeps none, and a game with no ghosts never keeps any",
    () => {
      const watch: Watch = { problems: [], bursts: 0 };
      let state: GameState = { ...createGame(5, "A9"), lives: 1000 };
      expect(state.bursts).toEqual([]);
      for (const [i, dir] of standAndFire(6, MINUTE).entries()) {
        if (state.cleared || state.gameOver) break;
        state = checkedStep(watch, state, aim(state, dir), i + 1);
        expect(state.bursts).toEqual([]);
      }
      expect(watch.problems).toEqual([]);
    },
    SLOW,
  );
});

// --- The recorded games ---------------------------------------------------------------------

type Run = readonly [ticks: number, input: InputState];

interface Recording {
  readonly seed: number;
  readonly skill: string;
  readonly inputs: readonly Run[];
}

const RECORDINGS = JSON.parse(
  readFileSync(new URL("recorded-games.json", import.meta.url), "utf8"),
) as Recording[];

function ticksOf(recording: Recording): InputState[] {
  return recording.inputs.flatMap(([ticks, input]) =>
    new Array<InputState>(ticks).fill(input),
  );
}

describe("6.2 Determinism: the recorded games replay the same whatever burst positions are kept", () => {
  it.each(RECORDINGS.map((r) => [`${r.skill} seed ${r.seed}`, r] as const))(
    "%s: every tick is the same as the plain replay, with other burst positions kept before each tick",
    (_, recording) => {
      let plain = createGame(recording.seed, recording.skill);
      let changed = plain;
      ticksOf(recording).forEach((input, tick) => {
        if (plain.cleared || plain.gameOver) return;
        plain = step(plain, input);
        changed = step(withBursts(changed, tick % 2 === 0 ? JUNK : []), input);
        if (!sameState(changed, plain)) {
          expect.fail(`the replays differ after tick ${tick + 1}`);
        }
      });
      expect(plain.ticks).toBeGreaterThan(0);
    },
    SLOW,
  );
});

// --- Drawing ----------------------------------------------------------------------------------
