import { describe, expect, it } from "vitest";
import { cellAt, type Grid } from "../../src/core/grid";
import { TICK_MS } from "../../src/core/loop";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import type { GameState, InputState } from "../../src/core/state";
import { advanceWalk, newWalk } from "../../src/page";
import { cameraView } from "../../src/render/view";

// Spec 3D-12 (Interim behaviour, until WP 12), 3D-11 (6.2 invariants), 3D-6 (Camera) and 4.3:
// the page's interim walk, run headless as the page runs it, frame by frame through
// `advanceWalk` from `newWalk(seed)` (see tests/unit/page.test.ts for both), with scripted
// input and frames of uneven length. On every frame:
//
// - the walk never ends: it is never over, and every whole tick of frame time runs a tick;
// - no nest, Mazerat or ghost ever appears;
// - the 3D-11 invariants: the Vermazer's exact footprint (4 x 4 cells from its real top-left
//   corner) never overlaps a wall cell, sharing only an edge being no overlap; its heading
//   stays in [0, 360); its position and grid position stay within the maze;
// - on a frame that ran one tick, the camera (`cameraView(before, after, alpha)`) is 2 cells
//   above the floor and within one tick's move of the Vermazer's centre after the tick, the
//   short way round, at any fraction of a tick: it never swings the long way across the maze.
//
// The same seed and input give the same walk (4.3).

const W = 256;
const H = 240;
const SIZE = 4;
const SEEDS = Array.from({ length: 8 }, (_, i) => i * 104729 + 3);
const FRAMES = 60 * 60; // about a minute at 60 frames per second
const FAST_SPEED = 1 / 2; // the most a tick moves the Vermazer on an axis (3D-3)
const SLOW = 120_000;

function drawer(seed: number): (n: number) => number {
  let rng: Rng = createRng(seed);
  return (n) => {
    const [value, next] = nextFloat(rng);
    rng = next;
    return Math.floor(value * n);
  };
}

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

// Spec 3D-3: whether the exact footprint at (x, y) shares an area with a wall cell.
function overlapsWall(maze: Grid, x: number, y: number): boolean {
  for (let cx = Math.floor(x); cx < Math.ceil(x + SIZE); cx++) {
    for (let cy = Math.floor(y); cy < Math.ceil(y + SIZE); cy++) {
      if (cellAt(maze, { x: cx, y: cy }) === "wall") return true;
    }
  }
  return false;
}

// A scripted input, held for a while: mostly forward, with strafes, turns and fast.
function script(draw: (n: number) => number): () => InputState {
  let input: InputState | undefined;
  let left = 0;
  return () => {
    if (left === 0 || input === undefined) {
      const axis = (): -1 | 0 | 1 => ([1, 1, 0, -1] as const)[draw(4)];
      input = {
        forward: axis(),
        strafe: ([0, 0, 1, -1] as const)[draw(4)],
        turn: (draw(41) - 20) / 4,
        fast: draw(3) === 0,
        fire: draw(2) === 0,
      };
      left = 1 + draw(90);
    }
    left--;
    return input;
  };
}

function frameLength(draw: (n: number) => number): number {
  // From 0 to a little over two ticks, now and then a long frame of 100 ms.
  return draw(20) === 0 ? 100 : (draw(1000) / 1000) * 2.2 * TICK_MS;
}

function walk(seed: number): { final: GameState; problems: string[] } {
  const draw = drawer(seed);
  const next = script(draw);
  const problems: string[] = [];
  let state = newWalk(seed);
  let carriedMs = 0;
  for (let frame = 0; frame < FRAMES && problems.length < 10; frame++) {
    const before = state;
    const elapsed = frameLength(draw);
    // The accumulator of 4.3: one tick for every whole tick in the time carried and elapsed.
    let expectedTicks = 0;
    for (let t = carriedMs + elapsed; t >= TICK_MS; t -= TICK_MS)
      expectedTicks++;
    const result = advanceWalk(before, next(), carriedMs, elapsed);
    state = result.state;
    carriedMs = result.carriedMs;
    const at = `seed ${seed}, frame ${frame}, tick ${state.ticks}`;
    const ran = state.ticks - before.ticks;
    if (!(carriedMs >= 0 && carriedMs < TICK_MS)) {
      problems.push(`${at}: carried ${carriedMs} ms`);
    }
    if (ran !== expectedTicks) {
      problems.push(`${at}: ran ${ran} ticks, expected ${expectedTicks}`);
    }
    if (state.gameOver) problems.push(`${at}: the walk is over`);
    if (state.nests.length + state.mazerats.length + state.ghosts.length > 0) {
      problems.push(`${at}: a nest or enemy appeared`);
    }
    const { x, y, heading } = state.vermazer;
    if (!(x >= 0 && x < W && y >= 0 && y < H)) {
      problems.push(`${at}: position (${x}, ${y}) outside the maze`);
    }
    const gx = mod(Math.round(x), W);
    const gy = mod(Math.round(y), H);
    if (!(gx >= 0 && gx < W && gy >= 0 && gy < H)) {
      problems.push(`${at}: grid position outside the maze`);
    }
    if (!(heading >= 0 && heading < 360)) {
      problems.push(`${at}: heading ${heading}`);
    }
    if (overlapsWall(state.maze, x, y)) {
      problems.push(`${at}: footprint (${x}, ${y}) overlaps a wall`);
    }
    if (ran === 1) {
      for (const alpha of [0, 0.5, 0.99]) {
        const camera = cameraView(before, state, alpha);
        const off =
          Math.max(apart(camera.x, x + 2, W), apart(camera.y, y + 2, H)) -
          FAST_SPEED;
        if (camera.height !== 2 || !(off <= 1e-9)) {
          problems.push(
            `${at}: camera (${camera.x}, ${camera.y}, ${camera.height}) at ${alpha} of a tick, Vermazer at (${x}, ${y})`,
          );
        }
      }
    }
  }
  return { final: state, problems };
}

describe("3D-12 Interim walk: runs on, within the 3D-11 invariants", () => {
  it.each(SEEDS)(
    "seed %s: a minute of frames keeps ticking, empty, with the Vermazer clear of walls",
    (seed) => {
      const { final, problems } = walk(seed);
      expect(problems).toEqual([]);
      expect(final.ticks).toBeGreaterThan(FRAMES / 2);
    },
    SLOW,
  );
});

describe("4.3 Determinism of the interim walk", () => {
  it(
    "plays the same walk from the same seed and input",
    () => {
      const first = walk(SEEDS[0]).final;
      const second = walk(SEEDS[0]).final;
      expect(second).toEqual(first);
    },
    SLOW,
  );
});
