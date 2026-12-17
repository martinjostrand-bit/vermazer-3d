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

// Spec 3D-12, interim behaviour: until WP 10 the page opens straight into a game at A1, and until
// WP 12 that game is a walk through the maze with no nests, so no Mazerats are spawned.
export function newWalk(seed: number): GameState {
  return { ...createGame(seed), nests: [] };
}

// Spec 4.3: the accumulator loop of `advance` (core/loop.ts) for the interim walk, which passes
// the state to each step with `cleared` set to false, so the empty level never ends (3D-12,
// until WP 12). `previous` is the state one tick before `state`, for the camera (3D-6), or
// undefined when no tick ran. `input` is every tick's input, or a function called once per
// tick, in order, for that tick's input, so that the page's mouse turn goes to the next tick
// only (3D-4).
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
    current = step(
      { ...current, cleared: false },
      typeof input === "function" ? input() : input,
    );
    time -= TICK_MS;
  }
  return { state: current, previous, carriedMs: time };
}
