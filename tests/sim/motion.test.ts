import { describe, expect, it } from "vitest";
import type { Point } from "../../src/core/grid";
import {
  createGame,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";
import * as view from "../../src/render/view";

// Spec 3D-6 (Motion), 3 (Motion) and 3D-12.1 WP 12: the figures' drawn positions
// (`figuresView(previous, current, alpha)`, see tests/unit/motion.test.ts) in whole games, frame
// by frame: Mazerats, ghosts and the Vermazer's shots move smoothly on the screen.
//
// A game at F9 (ghosts on, 10 nests, up to 150 enemies, 2.6) with lives enough to play on, the
// Vermazer turning and firing all the time, is stepped tick by tick. For each tick, the state
// before it and the state after it give the drawn positions at alpha 0, 0.5 and 1. Figures are
// followed from tick to tick by their identities: Mazerats and ghosts by `id`, the Vermazer's
// shots by `number`. Then, as 3 (Motion) and 3D-6 (Motion) say:
//
// - No jumps: a figure in two ticks in a row is drawn at alpha 1 after the first where it is
//   drawn at alpha 0 after the second (so it arrives as its next step begins).
// - Even speed: within a frame, at alpha 0.5 it is halfway between alpha 0 and alpha 1, the short
//   way; and a Mazerat or ghost that has not stepped again moves the same distance in each tick
//   of a slide, or stands once it has arrived.
// - From the last step: on the tick a Mazerat or ghost steps, it is drawn at alpha 0 at the
//   cell it stepped from.
// - In place: a new Mazerat or ghost, and a new shot, is drawn where it is at alpha 0.
// - The Vermazer's shots are drawn at alpha 1 where they are.

const SEED = 21;
const TICKS = 1500;
const ALPHAS = [0, 0.5, 1] as const;
const CLOSE = 1e-9;
const INPUT: InputState = {
  forward: 0,
  strafe: 0,
  turn: 7,
  fast: false,
  fire: true,
};

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The offset from a to b on an axis that wraps after `size`, the short way round.
function offset(a: number, b: number, size: number): number {
  const d = mod(b - a, size);
  return d > size / 2 ? d - size : d;
}

function apart(a: Point, b: Point, w: number, h: number): number {
  return Math.max(Math.abs(offset(a.x, b.x, w)), Math.abs(offset(a.y, b.y, h)));
}

type Kind = "mazerats" | "ghosts" | "shots";

interface Frame {
  readonly state: GameState;
  /** The drawn positions at alpha 0, 0.5 and 1, by kind and identity. */
  readonly drawn: Record<Kind, Map<number, Point[]>>;
}

function identities(state: GameState, kind: Kind): number[] {
  if (kind === "mazerats") return state.mazerats.map((m) => m.id);
  if (kind === "ghosts") return state.ghosts.map((g) => g.id);
  return state.shots.map((s) => s.number ?? -1);
}

function frame(previous: GameState, state: GameState): Frame {
  const views = ALPHAS.map((alpha) => view.figuresView(previous, state, alpha));
  const drawn = {} as Record<Kind, Map<number, Point[]>>;
  for (const kind of ["mazerats", "ghosts", "shots"] as const) {
    const ids = identities(state, kind);
    const map = new Map<number, Point[]>();
    ids.forEach((id, i) => {
      map.set(
        id,
        views.map((v) => {
          const p = v[kind][i];
          return { x: p.x, y: p.y };
        }),
      );
    });
    drawn[kind] = map;
  }
  return { state, drawn };
}

function positionOf(state: GameState, kind: Kind, id: number): Point {
  const all =
    kind === "mazerats"
      ? state.mazerats.map((m) => ({ id: m.id, x: m.x, y: m.y }))
      : kind === "ghosts"
        ? state.ghosts.map((g) => ({ id: g.id, x: g.x, y: g.y }))
        : state.shots.map((s) => ({ id: s.number ?? -1, x: s.x, y: s.y }));
  const found = all.find((f) => f.id === id);
  if (found === undefined) throw new Error(`no ${kind} ${id}`);
  return found;
}

describe("3D-6 Motion: figures move smoothly in a whole game", () => {
  it("Mazerats, ghosts and the Vermazer's shots never jump, slide evenly from their last step, and new ones appear in place", () => {
    let state: GameState = { ...createGame(SEED, "F9"), lives: 1000 };
    const { width: w, height: h } = state.maze;
    const problems: string[] = [];
    const counts = { mazeratSteps: 0, ghostSteps: 0, shots: 0, newOnes: 0 };
    // The per-tick move of each Mazerat and ghost on the last tick, while it has not stepped.
    const lastMove = new Map<string, number>();
    let last: Frame | undefined;
    for (let tick = 1; tick <= TICKS && problems.length < 10; tick++) {
      const previous = state;
      state = step(state, INPUT);
      if (state.cleared || state.gameOver) break;
      const now = frame(previous, state);
      for (const kind of ["mazerats", "ghosts", "shots"] as const) {
        for (const [id, [at0, at5, at1]] of now.drawn[kind]) {
          const what = `tick ${tick}, ${kind} ${id}`;
          const mid = {
            x: at0.x + offset(at0.x, at1.x, w) / 2,
            y: at0.y + offset(at0.y, at1.y, h) / 2,
          };
          if (apart(at5, mid, w, h) > CLOSE) {
            problems.push(`${what}: not halfway at alpha 0.5`);
          }
          const before = last?.drawn[kind].get(id);
          const here = positionOf(state, kind, id);
          if (kind === "shots" && apart(at1, here, w, h) > CLOSE) {
            problems.push(`${what}: not where it is at alpha 1`);
          }
          if (before === undefined) {
            // A new figure appears in place.
            counts.newOnes++;
            if (apart(at0, here, w, h) > CLOSE) {
              problems.push(`${what}: a new one not drawn in place`);
            }
            continue;
          }
          if (apart(before[2], at0, w, h) > CLOSE) {
            problems.push(
              `${what}: jumped from (${before[2].x}, ${before[2].y}) to (${at0.x}, ${at0.y})`,
            );
          }
          if (kind === "shots") {
            counts.shots++;
            continue;
          }
          const was = positionOf(previous, kind, id);
          const key = `${kind} ${id}`;
          const moved = apart(at0, at1, w, h);
          if (apart(was, here, w, h) > 0) {
            // It stepped on this tick: drawn from the cell it stepped from.
            if (kind === "mazerats") counts.mazeratSteps++;
            else counts.ghostSteps++;
            if (apart(at0, was, w, h) > CLOSE) {
              problems.push(`${what}: not drawn from where it stepped`);
            }
            lastMove.set(key, moved);
          } else {
            const earlier = lastMove.get(key);
            if (
              earlier !== undefined &&
              Math.abs(moved - earlier) > CLOSE &&
              moved > CLOSE
            ) {
              problems.push(
                `${what}: moved ${moved} on this tick and ${earlier} on the one before`,
              );
            }
            lastMove.set(key, moved);
          }
        }
      }
      last = now;
    }
    expect(problems).toEqual([]);
    // Guard: the game had enough of each.
    expect(counts.mazeratSteps).toBeGreaterThan(500);
    expect(counts.ghostSteps).toBeGreaterThan(20);
    expect(counts.shots).toBeGreaterThan(100);
    expect(counts.newOnes).toBeGreaterThan(50);
  }, 60_000);
});
