import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import {
  createGame,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";
import { firedDirection } from "../aim";

// Spec 4.3, 6.2 and 9.1 WP 18: the determinism check over recorded games.
//
// - A game is fully described by its seed, its options (the skill level, 2.6) and its input
//   log (4.3). The recorded games are stored in `recorded-games.json` next to this file, each as
//   `{ seed, skill, inputs }`, the input log as run-length pairs [ticks held, input]. They were
//   generated once and are only read here. WP 05 (3D-3: the new `InputState`) re-recorded all of
//   them from the game's own PRNG seeded with seed * 7919 + 1: for each spell, one `nextFloat`
//   draw v each, in this order, the ticks 5 + floor(36v) (the last cut to end at 3,600), no
//   keys when v < 1/8, forward and strafe ([-1, 0, 1] at floor(3v)), the turn every tick
//   ([-3, -1.5, 0, 0, 0, 0, 1.5, 3] at floor(8v), in degrees), fast (Space) when v < 1/4 and
//   fire when v < 3/4; with no keys, the input is all zero and false. The seeds were picked so
//   that each of the events below is reached by at least two of the games.
// - Between them there is a game at a letter from A to C and, for each of the four letter
//   features of 2.6, a game with that feature on. Each log is at most 3,600 ticks.
// - Each game is replayed twice from `createGame(seed, skill)`, one `step(state, input)` per
//   tick, and the two `GameState`s are deep-equal after every tick (6.2).
// - All randomness is in the state and `step` is the only way to change it (4.3), so the first
//   replay freezes every state and input it steps: a change to one throws.
// - Together the games reach a Vermazer death, a nest hit, a ghost appearing, a bounce of the
//   Vermazer's shot, and a game that is won or over by the end of its log. A bounce is seen in
//   the shots themselves (2.5): a diagonal shot of the Vermazer's whose first straight step
//   (horizontal heading up, vertical heading down) is blocked stays where it is with that
//   step's direction reversed; one whose second step is blocked moves to the first step's
//   position with the other direction reversed. A shot fired on the tick does not count: until
//   WP 11 (3D-12) it is the shot of 2.5 in the one of the 8 directions nearest the heading,
//   just outside the footprint at the Vermazer's grid position (3D-3, 2.10).
//
// Determinism already holds, so the replays may pass before any code change (9.2 step 1).

type Run = readonly [ticks: number, input: InputState];

interface Recording {
  readonly seed: number;
  readonly skill: string;
  readonly inputs: readonly Run[];
}

const MOST_TICKS = 3600; // 9.1 WP 18: a recorded log is at most a minute at 60 ticks/s
const SLOW = 120_000;

// Spec 2.6: the letters that enable each feature.
const FEATURES = {
  ghosts: "DEFIJKLOPSTUVWXYZ",
  bouncing: "GHIJKLQRSTUVWXYZ",
  deadlyWalls: "MNOPQRSTUVWXYZ",
  nestsResist: "WXYZ",
} as const;
const NO_FEATURES = "ABC";

const RECORDINGS = JSON.parse(
  readFileSync(new URL("recorded-games.json", import.meta.url), "utf8"),
) as Recording[];

// The input log, one input per tick.
function ticksOf(recording: Recording): InputState[] {
  return recording.inputs.flatMap(([ticks, input]) =>
    new Array<InputState>(ticks).fill(input),
  );
}

// Freezes a value and everything in it, so that changing any of it throws (modules run in
// strict mode). Parts already frozen, such as a maze shared by every state of a game, are not
// walked again.
function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

const label = (r: Recording): string => `${r.skill} seed ${r.seed}`;

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// Spec 2.5: whether one of the Vermazer's shots bounced on the tick from `before` to `after`:
// a shot in `after` that a diagonal shot in `before` became by a bounce on its first or its
// second straight step. A shot fired on this tick does not count: until WP 11 (3D-12), one in
// the direction nearest the heading, just outside the footprint at the grid position (2.10).
function vermazerShotBounced(before: GameState, after: GameState): boolean {
  const { width, height } = after.maze;
  const [fireX, fireY] = firedDirection(after.vermazer.heading);
  const gridX = Math.round(after.vermazer.x);
  const gridY = Math.round(after.vermazer.y);
  const fresh = (s: GameState["shots"][number]): boolean =>
    s.dx === fireX &&
    s.dy === fireY &&
    s.x === mod(gridX + (s.dx < 0 ? -2 : s.dx > 0 ? 4 : 1), width) &&
    s.y === mod(gridY + (s.dy < 0 ? -2 : s.dy > 0 ? 4 : 1), height);
  return after.shots.some(
    (a) =>
      !fresh(a) &&
      before.shots.some((b) => {
        if (b.dx === 0 || b.dy === 0) return false;
        const horizontalFirst = b.dy < 0;
        const sameX = a.dx === b.dx;
        const sameY = a.dy === b.dy;
        // Blocked on the first step: where it was, that step's direction reversed.
        if (
          a.x === b.x &&
          a.y === b.y &&
          (horizontalFirst ? !sameX && sameY : sameX && !sameY)
        ) {
          return true;
        }
        // Blocked on the second: at the first step's position, the other reversed.
        const firstX = mod(b.x + (horizontalFirst ? b.dx : 0), width);
        const firstY = mod(b.y + (horizontalFirst ? 0 : b.dy), height);
        return (
          a.x === firstX &&
          a.y === firstY &&
          (horizontalFirst ? sameX && !sameY : !sameX && sameY)
        );
      }),
  );
}
const EACH = RECORDINGS.map((r) => [label(r), r] as const);

describe("6.2 Determinism: the recorded games", () => {
  it("are stored as a seed, a skill level and run-length input pairs of at most 3,600 ticks", () => {
    expect(RECORDINGS.length).toBeGreaterThan(0);
    const axis = [-1, 0, 1];
    for (const recording of RECORDINGS) {
      expect(Object.keys(recording).sort(), label(recording)).toEqual([
        "inputs",
        "seed",
        "skill",
      ]);
      expect(Number.isInteger(recording.seed), label(recording)).toBe(true);
      expect(recording.seed, label(recording)).toBeGreaterThanOrEqual(0);
      expect(recording.seed, label(recording)).toBeLessThan(2 ** 32);
      expect(recording.skill, label(recording)).toMatch(/^[A-Z][1-9]$/);
      let total = 0;
      for (const [ticks, input] of recording.inputs) {
        expect(Number.isInteger(ticks) && ticks > 0, label(recording)).toBe(
          true,
        );
        // Spec 3D-3: the input fields of WP 05.
        expect(Object.keys(input).sort(), label(recording)).toEqual([
          "fast",
          "fire",
          "forward",
          "strafe",
          "turn",
        ]);
        expect(axis).toContain(input.forward);
        expect(axis).toContain(input.strafe);
        expect(Number.isFinite(input.turn)).toBe(true);
        expect(typeof input.fast).toBe("boolean");
        expect(typeof input.fire).toBe("boolean");
        total += ticks;
      }
      expect(total, label(recording)).toBeGreaterThan(0);
      expect(total, label(recording)).toBeLessThanOrEqual(MOST_TICKS);
    }
  });

  it("include a game at A to C and, for each letter feature, a game with it on", () => {
    const letters = RECORDINGS.map((r) => r.skill[0]);
    expect(letters.some((l) => NO_FEATURES.includes(l))).toBe(true);
    for (const [feature, on] of Object.entries(FEATURES)) {
      expect(
        letters.some((l) => on.includes(l)),
        feature,
      ).toBe(true);
    }
  });

  it.each(EACH)(
    "%s, replayed twice, gives deep-equal states after every tick",
    (_, recording) => {
      // The first replay freezes everything it steps; the second runs as the page does.
      let frozen = deepFreeze(createGame(recording.seed, recording.skill));
      let plain = createGame(recording.seed, recording.skill);
      expect(plain).toEqual(frozen);
      // The two new games' mazes are deep-equal, so the second takes the first's frozen maze:
      // as long as neither replay replaces it, comparing the states need not walk its 61,440
      // cells every tick, and neither can change it in place.
      plain = { ...plain, maze: frozen.maze };
      ticksOf(recording).forEach((input, tick) => {
        frozen = deepFreeze(step(frozen, deepFreeze({ ...input })));
        plain = step(plain, input);
        if (!isDeepStrictEqual(plain, frozen)) {
          expect(plain, `after tick ${tick + 1}`).toEqual(frozen);
          expect.fail(`the states differ after tick ${tick + 1}`);
        }
      });
    },
    SLOW,
  );

  it(
    "together reach a death, a nest hit, a ghost, a bounce and an ended game",
    () => {
      const reached = {
        death: false,
        nestHit: false,
        ghostAppears: false,
        vermazerShotBounces: false,
        wonOrOver: false,
      };
      for (const recording of RECORDINGS) {
        let state: GameState = createGame(recording.seed, recording.skill);
        for (const input of ticksOf(recording)) {
          const before = state;
          state = step(state, input);
          if (state.lives < before.lives) reached.death = true;
          // A nest is hit when it takes a hit or is destroyed (its 20th hit, 2.3).
          const hit = before.nests.some((was) => {
            const now = state.nests.find((h) => h.x === was.x && h.y === was.y);
            return now === undefined || now.hits > was.hits;
          });
          if (hit) reached.nestHit = true;
          if (state.ghosts.length > before.ghosts.length) {
            reached.ghostAppears = true;
          }
          if (vermazerShotBounced(before, state)) {
            reached.vermazerShotBounces = true;
          }
        }
        if (state.cleared || state.gameOver) reached.wonOrOver = true;
      }
      expect(reached).toEqual({
        death: true,
        nestHit: true,
        ghostAppears: true,
        vermazerShotBounces: true,
        wonOrOver: true,
      });
    },
    SLOW,
  );
});
