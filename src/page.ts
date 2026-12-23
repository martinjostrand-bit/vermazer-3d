import { TICK_MS } from "./core/loop";
import type { Ghost } from "./core/ghosts";
import { step, type GameState, type InputState } from "./core/state";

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

// Spec 4.3: the accumulator loop of `advance` (core/loop.ts) for the page's game: one step for
// every whole tick in the time carried over plus the frame's, with the rest carried over, and no
// tick once the game is won or over (2.2, 2.7). `previous` is the state one tick before `state`,
// for the camera and the figures (3D-6), or undefined when no tick ran. `input` is every tick's
// input, or a function called once for each tick that runs, in order, for that tick's input, so
// that the page's mouse turn goes to the next tick only (3D-4). `bursts` are the ghosts that burst
// on the ticks run, as they were before, since the page reads each tick's bursts (3, A ghost's
// burst).
export function advanceGame(
  state: GameState,
  input: InputState | (() => InputState),
  carriedMs: number,
  elapsedMs: number,
): {
  state: GameState;
  previous?: GameState;
  carriedMs: number;
  bursts: Ghost[];
} {
  let current = state;
  let previous: GameState | undefined;
  let time = carriedMs + elapsedMs;
  const bursts: Ghost[] = [];
  while (time >= TICK_MS) {
    if (!current.cleared && !current.gameOver) {
      previous = current;
      current = step(current, typeof input === "function" ? input() : input);
      // A ghost does not move on the step it bursts on, so its place finds it.
      for (const { x, y } of current.bursts) {
        const ghost = previous.ghosts.find((g) => g.x === x && g.y === y);
        if (ghost) bursts.push(ghost);
      }
    }
    time -= TICK_MS;
  }
  return { state: current, previous, carriedMs: time, bursts };
}
