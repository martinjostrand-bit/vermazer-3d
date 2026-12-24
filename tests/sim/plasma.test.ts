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

// Spec 3D-6 (Effects: Plasma), 3D-11 (Modules), 4.3, 6.2 and 3D-12.1 WP 15c: the game state keeps
// the wall contacts of the Vermazer's shots (`state.wallContacts`) and the Mazerats killed by any
// shot (`state.mazeratsKilled`) on the latest tick as view-only data (see
// tests/unit/plasma-state.test.ts): the rules never read them, so they never change what the
// rules decide on a later tick, and replays are unchanged.
//
// - Whole games, the Vermazer standing still and firing in a new direction every half second,
//   with lives enough to play on: on every tick the game is also stepped from the same state
//   with its view-only plasma data replaced by other values (and by none, after a tick that kept
//   some), and the states that gives equal the game's own. Guards check that shots met walls,
//   bounced, and killed Mazerats in these games.
// - Every tick of them, the data is what happened on that tick: no more contacts than the
//   Vermazer had shots; each contact faces out along a face ((±1, 0) or (0, ±1)) or a corner
//   ((±1, ±1)), with a whole-number coordinate on each axis it faces; every shot that bounced
//   (the same shot, by its number, going against its direction of the tick before) has a contact
//   facing the way it now goes on that axis; and the Mazerats killed are exactly the face halves
//   of the Mazerats gone on that tick that left no ghost there.
// - The recorded games of tests/sim/replay.test.ts replay the same with the plasma data changed
//   before every tick, and end as they did before WP 15c.

const MINUTE = 60 * 60;
const AXES: readonly Axis[] = [-1, 0, 1];
const SLOW = 120_000;

type Contacts = GameState["wallContacts"];
type Kills = GameState["mazeratsKilled"];

// Contacts and kills that did not happen, put in place of the ones the game keeps.
const JUNK_CONTACTS: Contacts = [
  { x: 3, y: 5.5, dx: 1, dy: 0 },
  { x: 200, y: 100, dx: -1, dy: -1 },
];
const JUNK_KILLS: Kills = [
  { x: 7, y: 9 },
  { x: 150, y: 60 },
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

function withPlasma(
  state: GameState,
  wallContacts: Contacts,
  mazeratsKilled: Kills,
): GameState {
  return { ...state, wallContacts, mazeratsKilled };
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

// Whether n is a whole number, give or take rounding, modulo `size`.
function whole(n: number, size: number): boolean {
  const r = mod(n, size);
  return Math.abs(r - Math.round(r)) < 1e-9;
}

// Spec 2.4: the top-left corner of a Mazerat's face half, wrapped into the maze.
function faceHalf(state: GameState, m: GameState["mazerats"][number]): Point {
  return {
    x: mod(m.x + (m.dx < 0 ? 2 : 0), state.maze.width),
    y: mod(m.y, state.maze.height),
  };
}

const key = (p: Point): string => `${p.x},${p.y}`;

interface Watch {
  readonly problems: string[];
  contacts: number;
  bounces: number;
  kills: number;
}

function newWatch(): Watch {
  return { problems: [], contacts: 0, bounces: 0, kills: 0 };
}

// Checks that the plasma data `after` keeps is what happened on the tick from `before`.
function checkPlasma(
  watch: Watch,
  before: GameState,
  after: GameState,
  report: (what: string) => void,
): void {
  const { width, height } = after.maze;
  const contacts = after.wallContacts;
  watch.contacts += contacts.length;
  if (contacts.length > before.shots.length) {
    report(
      `${contacts.length} wall contacts from ${before.shots.length} shots`,
    );
  }
  for (const c of contacts) {
    const ok =
      [-1, 0, 1].includes(c.dx) &&
      [-1, 0, 1].includes(c.dy) &&
      (c.dx !== 0 || c.dy !== 0) &&
      (c.dx === 0 || whole(c.x, width)) &&
      (c.dy === 0 || whole(c.y, height));
    if (!ok) report(`a wall contact off any face: ${JSON.stringify(c)}`);
  }
  for (const now of after.shots) {
    const was = before.shots.find((s) => s.number === now.number);
    if (was === undefined) continue;
    const onX = now.dx * was.dx < 0;
    const onY = now.dy * was.dy < 0;
    if (!onX && !onY) continue;
    watch.bounces++;
    const facing = {
      dx: onX ? Math.sign(now.dx) : 0,
      dy: onY ? Math.sign(now.dy) : 0,
    };
    if (!contacts.some((c) => c.dx === facing.dx && c.dy === facing.dy)) {
      report(
        `shot ${now.number} bounced, facing ${JSON.stringify(facing)}, with no contact so: ${JSON.stringify(contacts)}`,
      );
    }
  }
  // Spec 2.4: a Mazerat leaves the map only when a shot hits it; a hit that leaves a ghost puts
  // one on its face half.
  const ids = new Set(after.mazerats.map((m) => m.id));
  const ghostIds = new Set(before.ghosts.map((g) => g.id));
  const newGhosts = new Set(
    after.ghosts.filter((g) => !ghostIds.has(g.id)).map(key),
  );
  const expected = before.mazerats
    .filter((m) => !ids.has(m.id))
    .map((m) => faceHalf(after, m))
    .filter((p) => !newGhosts.has(key(p)))
    .map(key);
  const kills = after.mazeratsKilled.map((p) =>
    key({ x: mod(p.x, width), y: mod(p.y, height) }),
  );
  watch.kills += kills.length;
  if (!isDeepStrictEqual([...kills].sort(), [...expected].sort())) {
    report(
      `Mazerats killed ${JSON.stringify(kills)}, expected ${JSON.stringify(expected)}`,
    );
  }
}

// Steps `state` with `keys`, checking that the same tick from the state with other plasma data
// kept gives the same, and that the data it keeps is what happened on the tick.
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
  const kept = state.wallContacts.length > 0 || state.mazeratsKilled.length > 0;
  const others: [Contacts, Kills][] = kept
    ? [
        [JUNK_CONTACTS, JUNK_KILLS],
        [[], []],
      ]
    : [[JUNK_CONTACTS, JUNK_KILLS]];
  for (const [contacts, kills] of others) {
    const other = step(withPlasma(state, contacts, kills), keys);
    if (!sameState(other, next)) {
      report(
        `with plasma data ${JSON.stringify([contacts, kills])} kept instead of ${JSON.stringify([state.wallContacts, state.mazeratsKilled])}, the tick gives another state`,
      );
    }
  }
  checkPlasma(watch, state, next, report);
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

describe("3D-6 Effects: Plasma / 6.2: the wall contacts and Mazerats killed in the game state never change what the rules read", () => {
  it.each([
    [10, "Z9"],
    [22, "G3"],
    [18, "D5"],
  ] as const)(
    "seed %d at %s, a minute standing and firing all round: every tick is the same with other plasma data kept, and the data is that tick's",
    (seed, skill) => {
      const watch = play(seed, skill, MINUTE);
      expect(watch.problems).toEqual([]);
      // Guard: shots met walls and Mazerats were killed, so ticks after them were stepped with
      // their data kept.
      expect(watch.contacts).toBeGreaterThan(0);
      expect(watch.kills).toBeGreaterThan(0);
    },
    SLOW,
  );

  it(
    "with bouncing shots on (G3), shots bounce, and each bounce has its contact",
    () => {
      const watch = play(22, "G3", MINUTE);
      expect(watch.problems).toEqual([]);
      expect(watch.bounces).toBeGreaterThan(0);
    },
    SLOW,
  );

  it("a new game keeps none", () => {
    for (const [seed, skill] of [
      [10, "Z9"],
      [22, "G3"],
      [5, "A9"],
    ] as const) {
      const game = createGame(seed, skill);
      expect(game.wallContacts).toEqual([]);
      expect(game.mazeratsKilled).toEqual([]);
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

// How each recorded game ended before WP 15c, which added only view-only data: the rules' part of
// its last state.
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

describe("6.2 Determinism: the recorded games replay the same whatever plasma data is kept", () => {
  it.each(RECORDINGS.map((r) => [`${r.skill} seed ${r.seed}`, r] as const))(
    "%s: every tick is the same as the plain replay, with other plasma data kept before each tick, and it ends as before WP 15c",
    (name, recording) => {
      let plain = createGame(recording.seed, recording.skill);
      let changed = plain;
      const watch = newWatch();
      ticksOf(recording).forEach((input, tick) => {
        if (plain.cleared || plain.gameOver) return;
        const before = plain;
        plain = step(plain, input);
        checkPlasma(watch, before, plain, (what) => {
          expect.fail(`tick ${tick + 1}: ${what}`);
        });
        changed = step(
          tick % 2 === 0
            ? withPlasma(changed, JUNK_CONTACTS, JUNK_KILLS)
            : withPlasma(changed, [], []),
          input,
        );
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
