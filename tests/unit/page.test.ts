import { describe, expect, it } from "vitest";
import { createGrid } from "../../src/core/grid";
import { TICK_MS } from "../../src/core/loop";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as page from "../../src/page";

// Spec 4.3, 3D-12 (Interim behaviour) and 3D-12.1 WP 08 and WP 12: the page's game, from pure
// functions in `src/page.ts`, which `main.ts` uses.
//
// - `pageOptions(search, randomSeed)` reads the page's options from its URL's query string
//   (`location.search`, such as "?seed=42"). Its `seed` is N for `?seed=N` with N a whole number
//   from 0 to 2^32 - 1; without it, or with any other value, it is `randomSeed`, the seed the
//   page drew from its own random source (4.3). Its `won` is true for `?won=1` and false without it
//   or with any other value (4.3; 3D-12.1 WP 17).
// - `advanceGame(state, input, carriedMs, elapsedMs)` is the page's fixed-tick loop of 4.3,
//   which ends the interim walk (3D-12, until WP 12; 3D-12.1 WP 12: games start with nests and
//   Mazerats). Like `advance` in `src/core/loop.ts`, it runs one `step` for every whole
//   `TICK_MS` in the time carried over plus the frame's, on the game as it is (so a level with
//   no nest, Mazerat or ghost left is cleared and the game won, 2.7), and carries the rest over;
//   no tick runs once the game is won or over (2.2, 2.7). It returns
//   `{ state, previous, carriedMs }`: `previous` is the state one tick before `state`, for the
//   camera and the figures (3D-6), or undefined when no tick ran. `input` is every tick's input,
//   or a function called once per tick that runs, in order, for that tick's input, so that the
//   page's mouse turn goes to the next tick only (3D-4).
//
// 6.3 rule 2, WP 12: this replaces the tests of `newWalk` and `advanceWalk`, the interim walk
// with no nests whose empty level never ended (WP 08 and WP 10), which WP 12 ends.

const UINT32_MAX = 2 ** 32 - 1;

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

describe("4.3 ?won=1: the page's option from its URL", () => {
  it.each(["?won=1", "?seed=7&won=1", "?won=1&seed=7"])(
    "is on for %s",
    (search) => {
      expect(page.pageOptions(search, 999)).toHaveProperty("won", true);
    },
  );

  it.each(["", "?seed=1", "?won=", "?won=0", "?won=2", "?won=11", "?won=true"])(
    "is off for %j",
    (search) => {
      expect(page.pageOptions(search, 999)).toHaveProperty("won", false);
    },
  );

  it("leaves the seed as it is", () => {
    expect(page.pageOptions("?won=1&seed=7", 999).seed).toBe(7);
    expect(page.pageOptions("?won=1", 999).seed).toBe(999);
  });
});

const FORWARD: InputState = { ...NO_INPUT, forward: 1, turn: 0.7 };
const BACK: InputState = { ...NO_INPUT, forward: -1 };

function steps(state: GameState, input: InputState, ticks: number): GameState {
  let current = state;
  for (let i = 0; i < ticks; i++) current = step(current, input);
  return current;
}

describe("3D-12 Interim behaviour ends: the page's game loop (4.3)", () => {
  it("runs no tick and carries the time while less than one tick has passed", () => {
    const game = createGame(7);
    const result = page.advanceGame(game, FORWARD, 0, 0.6 * TICK_MS);
    expect(result.state).toEqual(game);
    expect(result.previous).toBeUndefined();
    expect(result.carriedMs).toBeCloseTo(0.6 * TICK_MS, 6);
  });

  it("runs one tick once the carried and elapsed time make a whole tick", () => {
    const game = createGame(7);
    const result = page.advanceGame(
      game,
      FORWARD,
      0.6 * TICK_MS,
      0.6 * TICK_MS,
    );
    expect(result.state).toEqual(steps(game, FORWARD, 1));
    expect(result.previous).toEqual(game);
    expect(result.carriedMs).toBeCloseTo(0.2 * TICK_MS, 6);
  });

  it("runs one step per whole tick in a long frame, gives the state one tick before, and carries the rest", () => {
    const game = createGame(7, "C5");
    const result = page.advanceGame(game, FORWARD, 0, 3.5 * TICK_MS);
    expect(result.state.ticks).toBe(3);
    expect(result.state).toEqual(steps(game, FORWARD, 3));
    expect(result.previous).toEqual(steps(game, FORWARD, 2));
    expect(result.carriedMs).toBeCloseTo(0.5 * TICK_MS, 6);
  });

  it("asks for each tick's input once, in order, when given a function", () => {
    const game = createGame(8);
    const turns = [10, 20, 30, 40];
    let asked = 0;
    const result = page.advanceGame(
      game,
      () => ({ ...NO_INPUT, turn: turns[asked++] }),
      0,
      4.2 * TICK_MS,
    );
    expect(asked).toBe(4);
    let expected = game;
    for (const turn of turns) expected = step(expected, { ...NO_INPUT, turn });
    expect(result.state).toEqual(expected);
    expect(result.state.vermazer.heading).toBe(
      (game.vermazer.heading + 100) % 360,
    );
  });

  it("does not change the state it is given", () => {
    const game = createGame(7);
    const before = structuredClone(game);
    page.advanceGame(game, FORWARD, 0, 5.5 * TICK_MS);
    expect(game).toEqual(before);
  });
});

describe("3D-12 Interim behaviour ends: games have nests and Mazerats", () => {
  it.each([
    [1, "A1", 3],
    [2024, "C5", 5],
    [7, "Z9", 10],
  ])(
    "a new game for seed %s at %s keeps its %s nests, and its nests spawn Mazerats",
    (seed, skill, nests) => {
      const game = createGame(seed, skill);
      expect(game.nests).toHaveLength(nests);
      // Five seconds of frames, one tick each.
      let result: { state: GameState; carriedMs: number } = {
        state: game,
        carriedMs: 0,
      };
      for (let frame = 0; frame < 300; frame++) {
        result = page.advanceGame(
          result.state,
          NO_INPUT,
          result.carriedMs,
          TICK_MS,
        );
      }
      expect(result.state.ticks).toBeGreaterThanOrEqual(299);
      expect(result.state.cleared).toBe(false);
      expect(result.state.nests).toHaveLength(nests);
      expect(result.state.mazerats.length).toBeGreaterThan(0);
    },
  );

  it("a level with nothing left is cleared and won on its first tick, and no tick runs after it (2.7)", () => {
    // The Vermazer alone in an open field: the level has no nest, Mazerat or ghost.
    const empty: GameState = {
      ...createGame(3),
      maze: createGrid(64, 48, () => "open"),
      nests: [],
    };
    const first = page.advanceGame(empty, FORWARD, 0, 1.5 * TICK_MS);
    expect(first.state.ticks).toBe(1);
    expect(first.state.cleared).toBe(true);
    expect(first.state.gameOver).toBe(false);
    const later = page.advanceGame(
      first.state,
      FORWARD,
      first.carriedMs,
      10 * TICK_MS,
    );
    expect(later.state).toEqual(first.state);
    expect(later.previous).toBeUndefined();
  });

  it("a won game stays won within one long frame: the ticks after the clearing tick do not run", () => {
    const empty: GameState = {
      ...createGame(3),
      maze: createGrid(64, 48, () => "open"),
      nests: [],
    };
    const result = page.advanceGame(empty, FORWARD, 0, 20 * TICK_MS);
    expect(result.state).toEqual(step(empty, FORWARD));
    expect(result.state.cleared).toBe(true);
    expect(result.state.ticks).toBe(1);
  });
});

// Spec 2.2: the game is over at the end of the 120th tick after the death that leaves no lives;
// no tick runs after it. At Z9 (2 lives, deadly walls, 2.6), backing into walls from the start
// of seed 1 loses both lives.
describe("2.2 Lives: the page's game is over at the end of the 120th tick after the last death", () => {
  function tickByTick(
    game: GameState,
    input: InputState,
    ticks: number,
  ): { state: GameState; deaths: number[] } {
    let result: { state: GameState; carriedMs: number } = {
      state: game,
      carriedMs: 0,
    };
    const deaths: number[] = [];
    for (let i = 0; i < ticks && !result.state.gameOver; i++) {
      const lives = result.state.lives;
      result = page.advanceGame(result.state, input, result.carriedMs, TICK_MS);
      if (result.state.lives < lives) deaths.push(result.state.ticks);
    }
    return { state: result.state, deaths };
  }

  it("at Z9, backing into walls at seed 1, is over 120 ticks after its second death", () => {
    const { state, deaths } = tickByTick(createGame(1, "Z9"), BACK, 1200);
    expect(deaths).toHaveLength(2);
    expect(state.gameOver).toBe(true);
    expect(state.cleared).toBe(false);
    expect(state.lives).toBe(0);
    expect(state.ticks).toBe(deaths[1] + 120);
  });

  it("runs no tick after the end, also within one long frame, and stays over", () => {
    const { deaths } = tickByTick(createGame(1, "Z9"), BACK, 1200);
    const over = page.advanceGame(createGame(1, "Z9"), BACK, 0, 1200 * TICK_MS);
    expect(over.state.gameOver).toBe(true);
    expect(over.state.ticks).toBe(deaths[1] + 120);
    const later = page.advanceGame(
      over.state,
      BACK,
      over.carriedMs,
      30 * TICK_MS,
    );
    expect(later.state).toEqual(over.state);
    expect(later.previous).toBeUndefined();
  });
});
