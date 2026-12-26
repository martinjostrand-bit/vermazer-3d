import { TICK_MS } from "./core/loop";
import type { Ghost } from "./core/ghosts";
import type { Point } from "./core/grid";
import type { WallContact } from "./core/shots";
import { step, type GameState, type InputState } from "./core/state";

// Spec 4.3: `?seed=N`, a whole number from 0 to 2^32 - 1.
const MAX_SEED = 2 ** 32 - 1;

// Spec 4.3: the page's options from its URL's query string. Without a valid `?seed=N` the
// seed is `randomSeed`, drawn by the page. `won` is `?won=1`, for tests: every game starts with
// no nests, so it is won on its first tick.
export function pageOptions(
  search: string,
  randomSeed: number,
): { seed: number; won: boolean } {
  const options = new URLSearchParams(search);
  const value = options.get("seed") ?? "";
  const seed = /^\d+$/.test(value) ? Number(value) : Infinity;
  return {
    seed: seed <= MAX_SEED ? seed : randomSeed,
    won: options.get("won") === "1",
  };
}

// Spec 4.3: the accumulator loop of `advance` (core/loop.ts) for the page's game: one step for
// every whole tick in the time carried over plus the frame's, with the rest carried over, and no
// tick once the game is won or over (2.2, 2.7). `previous` is the state one tick before `state`,
// for the camera and the figures (3D-6), or undefined when no tick ran. `input` is every tick's
// input, or a function called once for each tick that runs, in order, for that tick's input, so
// that the page's mouse turn goes to the next tick only (3D-4). `bursts` are the ghosts that burst
// on the ticks run, as they were before, since the page reads each tick's bursts (3, A ghost's
// burst). `wallContacts` and `mazeratsKilled` are those of the ticks run, in order, for the same
// reason (3D-6, Plasma). `inPlay` is whether the Vermazer is in play after each tick run, in
// order, since X-ray counts its energy in ticks (3D-10). `died` is the state after the last tick
// run that the Vermazer died on, since a frame can also hold its respawn (3D-7, Direction).
// `states` are the states after each tick run, in order, since the faces read each tick's
// Mazerats that fired (3D-6, Blinking and mouth).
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
  wallContacts: WallContact[];
  mazeratsKilled: Point[];
  inPlay: boolean[];
  died?: GameState;
  states: GameState[];
} {
  let current = state;
  let previous: GameState | undefined;
  let time = carriedMs + elapsedMs;
  const bursts: Ghost[] = [];
  const wallContacts: WallContact[] = [];
  const mazeratsKilled: Point[] = [];
  const inPlay: boolean[] = [];
  const states: GameState[] = [];
  let died: GameState | undefined;
  while (time >= TICK_MS) {
    if (!current.cleared && !current.gameOver) {
      previous = current;
      current = step(current, typeof input === "function" ? input() : input);
      states.push(current);
      inPlay.push(current.respawn === 0);
      if (current.death !== previous.death) died = current;
      wallContacts.push(...current.wallContacts);
      mazeratsKilled.push(...current.mazeratsKilled);
      // A ghost does not move on the step it bursts on, so its place finds it.
      for (const { x, y } of current.bursts) {
        const ghost = previous.ghosts.find((g) => g.x === x && g.y === y);
        if (ghost) bursts.push(ghost);
      }
    }
    time -= TICK_MS;
  }
  return {
    state: current,
    previous,
    carriedMs: time,
    bursts,
    wallContacts,
    mazeratsKilled,
    inPlay,
    died,
    states,
  };
}

// Spec 3D-10, Energy: X-ray falls by 1/300 per tick while on and rises by 1/900 while off, and
// turns on only at a press with at least 0.1 left.
const XRAY_FALL = 1 / 300;
const XRAY_RISE = 1 / 900;
const XRAY_START = 0.1;

// Spec 3D-10, Energy and Where: the page's X-ray, its energy from 0 to 1, whether it is on, and
// whether its button was held on the last tick, so that a press can be told from a hold.
export interface Xray {
  readonly energy: number;
  readonly on: boolean;
  readonly held: boolean;
}

// Spec 3D-10: the X-ray when a game or campaign level starts.
export function newXray(): Xray {
  return { energy: 1, on: false, held: false };
}

// Spec 3D-10, Energy: the X-ray after one tick that runs, with its button `held` or not and the
// Vermazer in play or not on that tick. It stays on only while held, in play and not empty.
export function stepXray(xray: Xray, held: boolean, inPlay: boolean): Xray {
  const pressed = held && !xray.held && xray.energy >= XRAY_START;
  const on = held && inPlay && (xray.on || pressed);
  if (!on) {
    return { energy: Math.min(1, xray.energy + XRAY_RISE), on, held };
  }
  const energy = Math.max(0, xray.energy - XRAY_FALL);
  return { energy, on: energy > 0, held };
}
