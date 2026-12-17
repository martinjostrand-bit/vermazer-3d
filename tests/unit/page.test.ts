import { describe, expect, it } from "vitest";
import { TICK_MS } from "../../src/core/loop";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as page from "../../src/page";
import { playOn } from "../play-on";

// Spec 4.3, 3D-12 (Interim behaviour) and 3D-12.1 WP 08: the page's game, from pure functions
// in `src/page.ts`, which `main.ts` uses.
//
// - `pageOptions(search, randomSeed)` reads the page's options from its URL's query string
//   (`location.search`, such as "?seed=42"). Its `seed` is N for `?seed=N` with N a whole number
//   from 0 to 2^32 - 1; without it, or with any other value, it is `randomSeed`, the seed the
//   page drew from its own random source (4.3).
// - `newWalk(seed)` is the page's game for a seed until WP 10 and WP 12: the core's new game
//   for that seed at A1 (`createGame(seed)`, the page opening straight into a game at A1), with
//   no nests, so that no Mazerats are spawned (3D-12, until WP 12).
// - `newWalk(seed, skill)` is the page's game at a skill level, from WP 10 on (3D-5: Enter on
//   the splash starts a game at the skill level shown, and Space a campaign at A1): the core's
//   new game for that seed at that skill level (`createGame(seed, skill)`), with no nests, as
//   above; `newWalk(seed)` stays the game at A1.
// - `advanceWalk(state, input, carriedMs, elapsedMs)` is the fixed-tick loop of 4.3 for the
//   interim walk: like `advance` in `src/core/loop.ts`, it runs one tick for every whole
//   `TICK_MS` in the time carried over plus the frame's, and carries the rest over, returning
//   `{ state, carriedMs }`; but it passes the state to each `step` with `cleared` set to false,
//   so the empty level never ends (3D-12, until WP 12). Each tick is then the tick of
//   `playOn` (tests/play-on.ts). Whether the returned state says `cleared` is not checked.

const UINT32_MAX = 2 ** 32 - 1;
const FORWARD: InputState = { ...NO_INPUT, forward: 1, turn: 0.7 };

// The state without its `cleared` flag, which the walk does not read.
function played(state: GameState): GameState {
  return { ...state, cleared: false };
}

function playOnTicks(
  state: GameState,
  input: InputState,
  ticks: number,
): GameState {
  let current = state;
  for (let i = 0; i < ticks; i++) current = playOn(current, input);
  return current;
}

describe("4.3 ?seed=N: the page's seed from its URL", () => {
  it.each([
    ["?seed=0", 0],
    ["?seed=1", 1],
    ["?seed=42", 42],
    ["?seed=123456789", 123456789],
    [`?seed=${UINT32_MAX}`, UINT32_MAX],
    ["?other=x&seed=17", 17],
    ["?seed=17&other=x", 17],
  ])("reads %s as seed %s", (search, seed) => {
    expect(page.pageOptions(search, 999).seed).toBe(seed);
  });

  it.each([
    ["no query", ""],
    ["no seed", "?other=5"],
    ["an empty seed", "?seed="],
    ["a negative seed", "?seed=-1"],
    ["a seed of 2^32", `?seed=${2 ** 32}`],
    ["a seed far too large", "?seed=99999999999999999999"],
    ["a fraction", "?seed=1.5"],
    ["a word", "?seed=abc"],
    ["digits then letters", "?seed=12abc"],
    ["infinity", "?seed=Infinity"],
    ["not a number", "?seed=NaN"],
  ])("uses the page's own seed for %s", (_name, search) => {
    expect(page.pageOptions(search, 999).seed).toBe(999);
    expect(page.pageOptions(search, 0).seed).toBe(0);
    expect(page.pageOptions(search, UINT32_MAX).seed).toBe(UINT32_MAX);
  });
});

describe("3D-12 Interim walk: the page's game", () => {
  it.each([0, 1, 2024, UINT32_MAX])(
    "is the core's new game for seed %s at A1, with no nests",
    (seed) => {
      const walk = page.newWalk(seed);
      const game = createGame(seed);
      expect(walk.skill).toBe("A1");
      expect(walk.maze).toEqual(game.maze);
      expect(walk.vermazer).toEqual(game.vermazer);
      expect(walk.lives).toBe(game.lives);
      expect(walk.score).toBe(0);
      expect(walk.ticks).toBe(0);
      expect(walk.respawn).toBe(0);
      expect(walk.cleared).toBe(false);
      expect(walk.gameOver).toBe(false);
      expect(walk.nests).toEqual([]);
      expect(walk.mazerats).toEqual([]);
      expect(walk.ghosts).toEqual([]);
      expect(walk.shots).toEqual([]);
      expect(walk.mazeratShots).toEqual([]);
    },
  );

  it("is the core's new game for seed N with ?seed=N", () => {
    const walk = page.newWalk(page.pageOptions("?seed=31337", 5).seed);
    expect(walk.maze).toEqual(createGame(31337).maze);
    expect(walk.vermazer).toEqual(createGame(31337).vermazer);
  });

  it("is the core's new game for the page's own seed without ?seed", () => {
    const walk = page.newWalk(page.pageOptions("", 4242).seed);
    expect(walk.maze).toEqual(createGame(4242).maze);
  });

  it("differs between two seeds", () => {
    expect(page.newWalk(1).maze).not.toEqual(page.newWalk(2).maze);
  });
});

describe("3D-5 Splash screen: the game at the skill level shown", () => {
  it.each([
    [7, "C5"],
    [2024, "M1"],
    [2024, "Z9"],
    [UINT32_MAX, "K6"],
  ])(
    "is the core's new game for seed %s at %s, with no nests",
    (seed, skill) => {
      const walk = page.newWalk(seed, skill);
      const game = createGame(seed, skill);
      expect(walk.skill).toBe(skill);
      expect(walk.maze).toEqual(game.maze);
      expect(walk.vermazer).toEqual(game.vermazer);
      expect(walk.lives).toBe(game.lives);
      expect(walk.score).toBe(0);
      expect(walk.ticks).toBe(0);
      expect(walk.respawn).toBe(0);
      expect(walk.cleared).toBe(false);
      expect(walk.gameOver).toBe(false);
      expect(walk.nests).toEqual([]);
      expect(walk.mazerats).toEqual([]);
      expect(walk.ghosts).toEqual([]);
    },
  );

  it("has the digit's lives (2.6): 2 at Z9, 4 at K6, 5 at C5", () => {
    expect(page.newWalk(3, "Z9").lives).toBe(2);
    expect(page.newWalk(3, "K6").lives).toBe(4);
    expect(page.newWalk(3, "C5").lives).toBe(5);
  });

  it("at M-Z has deadly walls: backing into the wall at seed 1's start kills (3D-3)", () => {
    // Seed 1's Vermazer starts 3 cells south of the wall north of it, facing south.
    const back: InputState = { ...NO_INPUT, forward: -1 };
    const atZ9 = playOnTicks(page.newWalk(1, "Z9"), back, 30);
    expect(atZ9.lives).toBe(1);
    expect(atZ9.respawn).toBeGreaterThan(0);
    const atA1 = playOnTicks(page.newWalk(1, "A1"), back, 30);
    expect(atA1.lives).toBe(5);
    expect(atA1.respawn).toBe(0);
  });
});

describe("3D-12 Interim walk: the fixed-tick loop (4.3)", () => {
  it("runs no tick and carries the time while less than one tick has passed", () => {
    const walk = page.newWalk(7);
    const result = page.advanceWalk(walk, FORWARD, 0, 0.6 * TICK_MS);
    expect(result.state).toEqual(walk);
    expect(result.carriedMs).toBeCloseTo(0.6 * TICK_MS, 6);
  });

  it("runs one tick once the carried and elapsed time make a whole tick", () => {
    const walk = page.newWalk(7);
    const result = page.advanceWalk(
      walk,
      FORWARD,
      0.6 * TICK_MS,
      0.6 * TICK_MS,
    );
    expect(played(result.state)).toEqual(played(playOnTicks(walk, FORWARD, 1)));
    expect(result.carriedMs).toBeCloseTo(0.2 * TICK_MS, 6);
  });

  it("runs one step per whole tick in a long frame and carries the rest", () => {
    const walk = page.newWalk(7);
    const result = page.advanceWalk(walk, FORWARD, 0, 3.5 * TICK_MS);
    expect(result.state.ticks).toBe(3);
    expect(played(result.state)).toEqual(played(playOnTicks(walk, FORWARD, 3)));
    expect(result.carriedMs).toBeCloseTo(0.5 * TICK_MS, 6);
  });

  it("runs every tick of a frame a quarter of a second long", () => {
    const walk = page.newWalk(8);
    const result = page.advanceWalk(walk, FORWARD, 0, 15.5 * TICK_MS);
    expect(result.state.ticks).toBe(15);
    expect(played(result.state)).toEqual(
      played(playOnTicks(walk, FORWARD, 15)),
    );
  });

  it("goes on from a state that the last tick marked cleared", () => {
    const walk = page.newWalk(9);
    const first = page.advanceWalk(walk, FORWARD, 0, 1.5 * TICK_MS);
    const marked: GameState = { ...first.state, cleared: true };
    const next = page.advanceWalk(
      marked,
      FORWARD,
      first.carriedMs,
      2 * TICK_MS,
    );
    expect(next.state.ticks).toBe(3);
    expect(played(next.state)).toEqual(played(playOnTicks(walk, FORWARD, 3)));
  });

  it("does not change the state it is given", () => {
    const walk = page.newWalk(7);
    const before = structuredClone(walk);
    page.advanceWalk(walk, FORWARD, 0, 5.5 * TICK_MS);
    expect(walk).toEqual(before);
  });
});

describe("3D-12 Interim walk: never ends by clearing", () => {
  it("keeps running tick after tick for two minutes of frames, with no nest or enemy", () => {
    let result = { state: page.newWalk(11), carriedMs: 0 };
    let ticks = 0;
    for (let frame = 0; frame < 120 * 60; frame++) {
      const heading = result.state.vermazer.heading;
      result = page.advanceWalk(
        result.state,
        FORWARD,
        result.carriedMs,
        TICK_MS,
      );
      ticks = result.state.ticks;
      if (frame % 600 === 0) {
        // Every frame of a whole tick turns the Vermazer by the input's turn.
        expect(result.state.vermazer.heading).not.toBe(heading);
      }
    }
    expect(ticks).toBeGreaterThanOrEqual(120 * 60 - 1);
    const { state } = result;
    expect(state.gameOver).toBe(false);
    expect(state.nests).toEqual([]);
    expect(state.mazerats).toEqual([]);
    expect(state.ghosts).toEqual([]);
  });

  it("still turns the Vermazer on the tick after the first, which left the level empty", () => {
    const walk = page.newWalk(12);
    const one = page.advanceWalk(walk, NO_INPUT, 0, TICK_MS * 1.5);
    const turned = page.advanceWalk(
      one.state,
      { ...NO_INPUT, turn: 90 },
      one.carriedMs,
      TICK_MS,
    );
    expect(turned.state.ticks).toBe(2);
    expect(turned.state.vermazer.heading).toBe(
      (walk.vermazer.heading + 90) % 360,
    );
  });
});
