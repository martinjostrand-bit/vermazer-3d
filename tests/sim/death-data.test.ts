import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { Point } from "../../src/core/grid";
import { createRng, nextFloat } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
  type InputState,
} from "../../src/core/state";
import { aim, type Axis, type Dir } from "../aim";
import { playOn } from "../play-on";

// Spec 3D-7 (Death flash), 3D-11 (Modules), 3, design principle 5, 4.3, 6.2 and 3D-12.1 WP 16:
// the game state keeps the cause and the killer's footprint centre of the last death
// (`state.death`, see tests/unit/death-cause.test.ts) as view-only data: the rules never read it,
// so it never changes what they decide on a later tick, and replays are unchanged.
//
// - Whole games, with lives enough to play on: on every tick the game is also stepped from the
//   same state with its `death` replaced by another record, or by none, in turn, and the state
//   that gives equals the game's own, apart from `death` itself, which the tick keeps or replaces.
// - Every tick of them, `death` is replaced exactly on the ticks the Vermazer dies, and kept as
//   it was on every other tick; each record is one of the four causes, and fits the death:
//   - a shot's or Mazerat's centre is where its footprint overlaps the Vermazer's exact footprint
//     (centres closer than half the sum of the footprints' sizes on each axis), and a ghost's is
//     one diagonal step from that;
//   - on a tick a ghost bursts, the cause is "ghost" and the centre is that ghost's centre;
//   - a shot's centre is within one step of a shot in flight before the tick, and a Mazerat's is
//     the centre of a Mazerat before or after the tick;
//   - a wall's direction is (±1, 0) or (0, ±1), the sign of the move along the heading on that
//     axis.
// - The games: at Z9 (ghosts, bouncing shots, deadly walls) standing still and firing all round,
//   where Mazerats' shots, Mazerats and ghosts kill; and at M1 (deadly walls) with no nests,
//   walking and turning, where only walls kill. Guards check that deaths of the kinds expected
//   happen.
// - The recorded games of tests/sim/replay.test.ts replay the same with `death` changed before
//   every tick.

const MINUTE = 60 * 60;
const AXES: readonly Axis[] = [-1, 0, 1];
const SLOW = 120_000;

type Death = NonNullable<GameState["death"]>;
type Cause = Death["cause"];

// Records no death had, put in place of the one the game keeps.
const JUNK: readonly Death[] = [
  { cause: "ghost", centre: { x: 3, y: 5 } },
  { cause: "wall", direction: { x: 0, y: -1 } },
  { cause: "shot", centre: { x: 200.5, y: 100.25 } },
];

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The shortest signed offset from a to b on an axis of `size` cells.
function offset(a: number, b: number, size: number): number {
  const d = mod(b - a, size);
  return d > size / 2 ? d - size : d;
}

// Draws whole numbers below n from the game's own PRNG, seeded with `seed`.
function drawer(seed: number): (n: number) => number {
  let rng = createRng(seed);
  return (n) => {
    let v: number;
    [v, rng] = nextFloat(rng);
    return Math.floor(v * n);
  };
}

// Standing still and firing: every 30 ticks a new fire direction.
function standAndFire(
  seed: number,
): (state: GameState, t: number) => InputState {
  const draw = drawer(seed);
  let dir: Dir = [0, 1];
  return (state, t) => {
    if (t % 30 === 0) {
      const dx = AXES[draw(3)];
      const dy = AXES[draw(3)];
      dir = [dx, dx === 0 && dy === 0 ? 1 : dy];
    }
    return aim(state, dir);
  };
}

// Walking forward and turning: every 30 ticks a new turn of -90, -45, 0, 45 or 90 degrees, made
// on that tick.
function walkAndTurn(
  seed: number,
): (state: GameState, t: number) => InputState {
  const draw = drawer(seed);
  const turns = [-90, -45, 0, 45, 90];
  return (_, t) => ({
    ...NO_INPUT,
    forward: 1,
    turn: t % 30 === 0 ? turns[draw(turns.length)] : 0,
  });
}

function withDeath(state: GameState, death: Death | undefined): GameState {
  return { ...state, death };
}

// The states compare without the maze, the same object all game long, and without `death`.
function sameRules(a: GameState, b: GameState): boolean {
  return (
    a.maze === b.maze &&
    isDeepStrictEqual(
      { ...a, maze: null, death: null },
      { ...b, maze: null, death: null },
    )
  );
}

interface Watch {
  readonly problems: string[];
  readonly causes: Map<Cause, number>;
}

function newWatch(): Watch {
  return { problems: [], causes: new Map() };
}

// Checks one tick from `state` with `input`, by `tick` (`play` for whole games, or `playOn`
// for games with no nests, which would otherwise end at once), and returns the next state.
function checkedStep(
  watch: Watch,
  state: GameState,
  input: InputState,
  tick: number,
  by: (state: GameState, input: InputState) => GameState,
): GameState {
  const report = (what: string): void => {
    if (watch.problems.length < 10)
      watch.problems.push(`tick ${tick}: ${what}`);
  };
  const next = by(state, input);
  // Each tick with one other record, or none, in turn.
  const others = [...JUNK, undefined];
  let replaced = others[tick % others.length];
  if (isDeepStrictEqual(replaced, state.death)) {
    replaced = others[(tick + 1) % others.length];
  }
  const other = by(withDeath(state, replaced), input);
  if (!sameRules(other, next)) {
    report(
      `with death ${JSON.stringify(replaced)} kept instead of ${JSON.stringify(state.death)}, the tick gives another state`,
    );
  }
  const died = state.respawn === 0 && next.respawn > 0;
  if (!died) {
    if (!isDeepStrictEqual(next.death, state.death)) {
      report(
        `no death, but the record went from ${JSON.stringify(state.death)} to ${JSON.stringify(next.death)}`,
      );
    }
    return next;
  }
  const kept = next.death;
  if (kept === undefined) {
    report("the Vermazer died, and no death is kept");
    return next;
  }
  const death: Death = kept;
  watch.causes.set(death.cause, (watch.causes.get(death.cause) ?? 0) + 1);
  const { width, height } = next.maze;
  const v = { x: next.vermazer.x + 2, y: next.vermazer.y + 2 };
  const near = (c: Point, rx: number, ry: number): boolean =>
    Math.abs(offset(v.x, c.x, width)) < rx + 1e-9 &&
    Math.abs(offset(v.y, c.y, height)) < ry + 1e-9;
  const centreOf = (p: Point, w: number, h: number): Point => ({
    x: p.x + w / 2,
    y: p.y + h / 2,
  });
  const same = (a: Point, b: Point, within = 1e-9): boolean =>
    Math.abs(offset(a.x, b.x, width)) <= within &&
    Math.abs(offset(a.y, b.y, height)) <= within;
  if (next.bursts.length > 0 && death.cause !== "ghost") {
    report(`a ghost burst, and the cause is ${death.cause}`);
  }
  switch (death.cause) {
    case "shot": {
      // A 2 x 2 shot overlapping the 4 x 4 Vermazer.
      if (!near(death.centre, 3, 3)) {
        report(
          `a shot centred at ${JSON.stringify(death.centre)} is not on the Vermazer`,
        );
      }
      const flying = [...state.shots, ...state.mazeratShots].map((s) =>
        centreOf(s, 2, 2),
      );
      if (!flying.some((c) => same(c, death.centre, 1.5))) {
        report(
          `a shot centred at ${JSON.stringify(death.centre)}, where no shot was`,
        );
      }
      break;
    }
    case "mazerat": {
      // A 4 x 2 Mazerat overlapping the 4 x 4 Vermazer.
      if (!near(death.centre, 4, 3)) {
        report(
          `a Mazerat centred at ${JSON.stringify(death.centre)} is not on the Vermazer`,
        );
      }
      const centres = [...state.mazerats, ...next.mazerats].map((s) =>
        centreOf(s, 4, 2),
      );
      if (!centres.some((c) => same(c, death.centre))) {
        report(
          `a Mazerat centred at ${JSON.stringify(death.centre)}, where no Mazerat was`,
        );
      }
      break;
    }
    case "ghost": {
      // A 2 x 2 ghost one diagonal step from overlapping the 4 x 4 Vermazer.
      if (!near(death.centre, 4, 4)) {
        report(
          `a ghost centred at ${JSON.stringify(death.centre)} is not next to the Vermazer`,
        );
      }
      const burst = next.bursts.map((p) => centreOf(p, 2, 2));
      if (!burst.some((c) => same(c, death.centre))) {
        report(
          `a ghost centred at ${JSON.stringify(death.centre)}, but the bursts were ${JSON.stringify(next.bursts)}`,
        );
      }
      break;
    }
    case "wall": {
      const { x, y } = death.direction;
      const unit =
        (Math.abs(x) === 1 && y === 0) || (x === 0 && Math.abs(y) === 1);
      if (!unit) {
        report(`a wall's direction ${JSON.stringify(death.direction)}`);
        break;
      }
      // Forward only, so the move goes along the heading after the tick's turn.
      const a = (next.vermazer.heading * Math.PI) / 180;
      const along = x !== 0 ? Math.sign(Math.cos(a)) : Math.sign(Math.sin(a));
      if ((x !== 0 ? x : y) !== along) {
        report(
          `a wall's direction ${JSON.stringify(death.direction)} at heading ${next.vermazer.heading}`,
        );
      }
      break;
    }
    default:
      report(`an unknown cause ${JSON.stringify(death)}`);
  }
  return next;
}

function play(
  state: GameState,
  inputs: (state: GameState, t: number) => InputState,
  ticks: number,
  by: (state: GameState, input: InputState) => GameState,
): Watch {
  const watch = newWatch();
  let current = state;
  for (let t = 0; t < ticks; t++) {
    // A game played on with `playOn` is never won; it may still be over.
    if (current.gameOver || (by === step && current.cleared)) break;
    current = checkedStep(watch, current, inputs(current, t), t + 1, by);
  }
  return watch;
}

describe("3D-7 Death flash / 6.2: the last death in the game state never changes what the rules read", () => {
  it.each([
    [10, "Z9"],
    [31, "Z9"],
  ] as const)(
    "seed %d at %s, two minutes standing and firing all round: every tick is the same with another death kept, and each death is kept as it happened",
    (seed, skill) => {
      const watch = play(
        { ...createGame(seed, skill), lives: 1000 },
        standAndFire(seed + 1),
        2 * MINUTE,
        step,
      );
      expect(watch.problems).toEqual([]);
      // Guards: the Vermazer died, a ghost burst, and it never walked into a wall.
      const deaths = [...watch.causes.values()].reduce((a, b) => a + b, 0);
      expect(deaths, "guard: deaths").toBeGreaterThan(0);
      expect(watch.causes.get("ghost") ?? 0, "guard: a burst").toBeGreaterThan(
        0,
      );
      expect(watch.causes.get("wall") ?? 0).toBe(0);
    },
    SLOW,
  );

  it(
    "seed 4 at M1 with no nests, a minute walking and turning: every death is a wall's, kept as it happened",
    () => {
      const watch = play(
        { ...createGame(4, "M1"), nests: [], lives: 1000 },
        walkAndTurn(5),
        MINUTE,
        playOn,
      );
      expect(watch.problems).toEqual([]);
      expect(
        watch.causes.get("wall") ?? 0,
        "guard: wall deaths",
      ).toBeGreaterThan(2);
      expect([...watch.causes.keys()]).toEqual(["wall"]);
    },
    SLOW,
  );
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

describe("6.2 Determinism: the recorded games replay the same whatever last death is kept", () => {
  it(
    "every tick of every recorded game is the same as the plain replay, with another death kept before each tick, and each death is kept",
    () => {
      let deaths = 0;
      for (const recording of RECORDINGS) {
        const label = `${recording.skill} seed ${recording.seed}`;
        let plain = createGame(recording.seed, recording.skill);
        let changed = plain;
        ticksOf(recording).forEach((input, tick) => {
          if (plain.cleared || plain.gameOver) return;
          const before = plain;
          plain = step(plain, input);
          if (before.respawn === 0 && plain.respawn > 0) {
            deaths++;
            if (plain.death === undefined) {
              expect.fail(
                `${label}: the death on tick ${tick + 1} is not kept`,
              );
            }
          }
          changed = step(withDeath(changed, JUNK[tick % JUNK.length]), input);
          if (!sameRules(changed, plain)) {
            expect.fail(`${label}: the replays differ after tick ${tick + 1}`);
          }
        });
        expect(plain.ticks, label).toBeGreaterThan(0);
      }
      // Guard: together they reach a death (tests/sim/replay.test.ts).
      expect(deaths).toBeGreaterThan(0);
    },
    SLOW,
  );
});
