import { TICK_MS } from "./core/loop";
import {
  createGame,
  step,
  type GameState,
  type InputState,
} from "./core/state";

// Spec 4.3: `?seed=N`, a whole number from 0 to 2^32 - 1.
const MAX_SEED = 2 ** 32 - 1;

// Spec 4.3: the page's options from its URL's query string. Without a valid `?seed=N` the
// seed is `randomSeed`, drawn by the page.
export function pageOptions(
  search: string,
  randomSeed: number,
): { seed: number } {
  const value = new URLSearchParams(search).get("seed") ?? "";
  const seed = /^\d+$/.test(value) ? Number(value) : Infinity;
  return { seed: seed <= MAX_SEED ? seed : randomSeed };
}

// Spec 3D-5 and 3D-12, interim behaviour: the page's new game for `seed` at `skill` (A1 if not
// given), which until WP 12 is a walk through the maze with no nests, so no Mazerats are spawned.
export function newWalk(seed: number, skill?: string): GameState {
  return { ...createGame(seed, skill), nests: [] };
}

// Spec 4.3: the accumulator loop of `advance` (core/loop.ts) for the interim walk, which passes
// the state to each step with `cleared` set to false, so the empty level never ends (3D-12,
// until WP 12). As the core counts the empty level as cleared, the walk sets `gameOver` itself,
// as 2.2 does: at the end of the 120th tick after the death that left no lives, the tick
// stepped from a state with no lives and one tick of its wait left. `previous` is the state one
// tick before `state`, for the camera (3D-6), or undefined when no tick ran. `input` is every
// tick's input, or a function called once per tick, in order, for that tick's input, so that
// the page's mouse turn goes to the next tick only (3D-4).
export function advanceWalk(
  state: GameState,
  input: InputState | (() => InputState),
  carriedMs: number,
  elapsedMs: number,
): { state: GameState; previous?: GameState; carriedMs: number } {
  let current = state;
  let previous: GameState | undefined;
  let time = carriedMs + elapsedMs;
  while (time >= TICK_MS) {
    previous = current;
    const over = current.lives === 0 && current.respawn === 1;
    current = step(
      { ...current, cleared: false },
      typeof input === "function" ? input() : input,
    );
    if (over) current = { ...current, gameOver: true };
    time -= TICK_MS;
  }
  return { state: current, previous, carriedMs: time };
}
