import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { createRng, nextFloat } from "../../src/core/rng";
import {
  createGame,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";
import { aim, type Axis, type Dir } from "../aim";

// Spec 3D-11 (Modules), 3D-6 (Figures: Blinking and mouth), 4.3, 6.2, 3D-14 (Dec 25, 2026) and
// 3D-12.1 WP 15f: the game state keeps the identities of the Mazerats whose shot appeared on the
// latest tick (`state.mazeratsFired`) as view-only data (see tests/unit/mazerats-fired.test.ts):
// the rules never read it, so it never changes what the rules decide on a later tick, and replays
// are unchanged.
//
// - Whole games, the Vermazer standing still and firing in a new direction every half second,
//   with lives enough to play on: on every tick the game is also stepped from the same state with
//   its `mazeratsFired` replaced by other identities (and by none, after a tick that kept some),
//   and the states that gives equal the game's own. Guards check that Mazerats fired often.
// - Every tick of them, the field is what happened on that tick: as many identities as new
//   Mazerat shots (2.5: a new shot has not moved yet, its `age` 0 or not given), each once, each a
//   Mazerat of that tick, and each new shot just outside the footprint of a Mazerat listed, in its
//   direction (2.4).
// - The recorded games of tests/sim/replay.test.ts replay the same with the field changed before
//   every tick, and end as they did before WP 15f.

const MINUTE = 60 * 60;
const AXES: readonly Axis[] = [-1, 0, 1];
const SLOW = 120_000;

type Shot = GameState["mazeratShots"][number];

// Identities that no Mazerat had, put in place of the ones the game keeps.
const JUNK: readonly number[] = [123_456, 654_321];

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
// each, down when both are 0. Each tick the Vermazer turns to face it and fires (3D-3).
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

function withFired(
  state: GameState,
  mazeratsFired: readonly number[],
): GameState {
  return { ...state, mazeratsFired };
}

// The states compare without the maze, the same object all game long.
function sameState(a: GameState, b: GameState): boolean {
  return (
    a.maze === b.maze &&
    isDeepStrictEqual({ ...a, maze: null }, { ...b, maze: null })
  );
}

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// Spec 2.4: a shot's offset from its Mazerat's footprint on one axis.
function spawnOffset(d: number, size: number): number {
  if (d < 0) return -2;
  return d > 0 ? size : (size - 2) / 2;
}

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

interface Watch {
  readonly problems: string[];
  firings: number;
}

function newWatch(): Watch {
  return { problems: [], firings: 0 };
}

// Checks that the field `after` keeps is what happened on the tick that made it.
function checkFired(
  watch: Watch,
  after: GameState,
  report: (what: string) => void,
): void {
  const listed = [...(after.mazeratsFired ?? [])];
  const shots = newShots(after);
  watch.firings += shots.length;
  const ids = new Set(after.mazerats.map((m) => m.id));
  const ok =
    Array.isArray(after.mazeratsFired) &&
    listed.length === shots.length &&
    new Set(listed).size === listed.length &&
    listed.every((id) => ids.has(id)) &&
    shots.every((shot) =>
      firersOf(after, shot).some((id) => listed.includes(id)),
    );
  if (!ok) {
    report(
      `Mazerats fired ${JSON.stringify(after.mazeratsFired)} for the new shots ${JSON.stringify(shots)}`,
    );
  }
}

// Steps `state` with `keys`, checking that the same tick from the state with other identities
// kept gives the same, and that the field it keeps is what happened on the tick.
function checkedStep(
  watch: Watch,
  state: GameState,
  keys: InputState,
  tick: number,
): GameState {
  const report = (what: string): void => {
    if (watch.problems.length < 10) {
      watch.problems.push(`tick ${tick}: ${what}`);
    }
  };
  const next = step(state, keys);
  const kept = (state.mazeratsFired ?? []).length > 0;
  const others: (readonly number[])[] = kept ? [JUNK, []] : [JUNK];
  for (const fired of others) {
    const other = step(withFired(state, fired), keys);
    if (!sameState(other, next)) {
      report(
        `with ${JSON.stringify(fired)} kept instead of ${JSON.stringify(state.mazeratsFired)}, the tick gives another state`,
      );
    }
  }
  checkFired(watch, next, report);
  return next;
}

function play(seed: number, skill: string, ticks: number): Watch {
  const watch = newWatch();
  let state: GameState = { ...createGame(seed, skill), lives: 1000 };
  for (const [i, dir] of standAndFire(seed + 1, ticks).entries()) {
    if (state.cleared || state.gameOver) break;
    state = checkedStep(watch, state, aim(state, dir), i + 1);
  }
  return watch;
}

describe("3D-11 Modules / 6.2: the Mazerats whose shot appeared, in the game state, never change what the rules read", () => {
  it.each([
    [10, "Z9"],
    [22, "G3"],
    [18, "D5"],
    [3, "A9"],
  ] as const)(
    "seed %d at %s, a minute standing and firing all round: every tick is the same with other identities kept, and the field is that tick's",
    (seed, skill) => {
      const watch = play(seed, skill, MINUTE);
      expect(watch.problems).toEqual([]);
      // Guard: Mazerats fired, so ticks after their shots were stepped with the field kept.
      expect(watch.firings).toBeGreaterThan(10);
    },
    SLOW,
  );

  it("a new game keeps none", () => {
    for (const [seed, skill] of [
      [10, "Z9"],
      [22, "G3"],
      [5, "A9"],
    ] as const) {
      expect(createGame(seed, skill).mazeratsFired).toEqual([]);
    }
  });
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

// How each recorded game ended before WP 15f, which adds only view-only data: the rules' part of
// its last state (as in tests/sim/plasma.test.ts).
const ENDINGS: Record<
  string,
  {
    ticks: number;
    score: number;
    lives: number;
    rng: number;
    nests: number;
    mazerats: number;
    ghosts: number;
    shotsFired: number;
    enemiesKilled: number;
  }
> = {
  "A1 seed 22": {
    ticks: 3600,
    score: 10,
    lives: 5,
    rng: 3805838615,
    nests: 3,
    mazerats: 10,
    ghosts: 0,
    shotsFired: 120,
    enemiesKilled: 1,
  },
  "D5 seed 18": {
    ticks: 3600,
    score: 0,
    lives: 4,
    rng: 2862390560,
    nests: 5,
    mazerats: 59,
    ghosts: 1,
    shotsFired: 100,
    enemiesKilled: 17,
  },
  "G3 seed 16": {
    ticks: 1761,
    score: 10,
    lives: 0,
    rng: 4271910385,
    nests: 4,
    mazerats: 30,
    ghosts: 0,
    shotsFired: 41,
    enemiesKilled: 3,
  },
  "M2 seed 1": {
    ticks: 870,
    score: 0,
    lives: 0,
    rng: 4263747391,
    nests: 3,
    mazerats: 20,
    ghosts: 0,
    shotsFired: 13,
    enemiesKilled: 1,
  },
  "Z9 seed 9": {
    ticks: 350,
    score: 0,
    lives: 0,
    rng: 1733073922,
    nests: 10,
    mazerats: 20,
    ghosts: 0,
    shotsFired: 3,
    enemiesKilled: 0,
  },
};

describe("6.2 Determinism: the recorded games replay the same whatever Mazerats are kept as having fired", () => {
  it.each(RECORDINGS.map((r) => [`${r.skill} seed ${r.seed}`, r] as const))(
    "%s: every tick is the same as the plain replay, with other identities kept before each tick, and it ends as before WP 15f",
    (name, recording) => {
      let plain = createGame(recording.seed, recording.skill);
      let changed = plain;
      const watch = newWatch();
      ticksOf(recording).forEach((input, tick) => {
        if (plain.cleared || plain.gameOver) return;
        plain = step(plain, input);
        checkFired(watch, plain, (what) => {
          expect.fail(`tick ${tick + 1}: ${what}`);
        });
        changed = step(withFired(changed, tick % 2 === 0 ? JUNK : []), input);
        if (!sameState(changed, plain)) {
          expect.fail(`the replays differ after tick ${tick + 1}`);
        }
      });
      expect(ENDINGS[name], `the ending of ${name} is known`).toBeDefined();
      expect({
        ticks: plain.ticks,
        score: plain.score,
        lives: plain.lives,
        rng: plain.rng.state,
        nests: plain.nests.length,
        mazerats: plain.mazerats.length,
        ghosts: plain.ghosts.length,
        shotsFired: plain.shotsFired,
        enemiesKilled: plain.enemiesKilled,
      }).toEqual(ENDINGS[name]);
    },
    SLOW,
  );
});
