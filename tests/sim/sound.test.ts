import { describe, expect, it } from "vitest";
import { createRng, nextFloat } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
} from "../../src/core/state";
import { frameSounds, type Sound } from "../../src/sound";

// Spec 3D-8 (Heard area, mazeratStep), 3.2 (When sounds play) and 3D-12.1 WP 18: the sounds of every
// frame of whole games (`frameSounds`, see tests/unit/sound.test.ts), against what happened in them
// by the game's own counts: a vermazerShot when `shotsFired` rose, a mazeratShot for each new shot of
// a Mazerat near enough, a mazeratHit for each Mazerat or ghost gone near enough, but for one that
// burst, and for no more than `enemiesKilled` rose by, a nestExplosion for each nest gone, a death beep when a life was lost,
// and a mazeratStep just when a Mazerat near enough moved.
//
// The Vermazer stands still, firing for 10 s and then not for 10 s, and turning a random way every
// half second, with lives enough to play on. Frames hold 1, 2 or 3 ticks in turn. A frame in which
// the Vermazer came back somewhere else is checked by its counts only.

const FRAMES = 6_000;

// The shortest offset from the Vermazer's centre to the centre of a footprint of w x h cells.
function offset(
  state: GameState,
  at: { x: number; y: number },
  w: number,
  h: number,
): [x: number, y: number] {
  const short = (d: number, size: number) => d - size * Math.round(d / size);
  const { vermazer, maze } = state;
  return [
    short(at.x + w / 2 - vermazer.x - 2, maze.width),
    short(at.y + h / 2 - vermazer.y - 2, maze.height),
  ];
}

function far([x, y]: [x: number, y: number]): number {
  return Math.hypot(x, y);
}

// The offsets in a fixed order, to 6 decimal places.
function listed(offsets: [x: number, y: number][]): string[] {
  return offsets.map((o) => o.map((n) => n.toFixed(6)).join(",")).sort();
}

function placesOf(sounds: Sound[], name: Sound["name"]): string[] {
  return listed(
    sounds
      .filter((s) => s.name === name)
      .map((s) => [s.offset?.x ?? NaN, s.offset?.y ?? NaN]),
  );
}

describe("3D-8 Sound: the sounds of every frame of whole games", () => {
  it.each([
    [4, "A9"],
    [23, "A9"],
    [25, "F5"],
    [4, "M9"],
  ])(
    "are what happened in it (seed %d, %s)",
    (seed, skill) => {
      let rng = createRng(seed);
      const random = () => {
        let value: number;
        [value, rng] = nextFloat(rng);
        return value;
      };
      let state: GameState = { ...createGame(seed, skill), lives: 1000 };
      const seen = { shots: 0, hits: 0, deaths: 0, steps: 0 };
      const problems: string[] = [];
      let ticks = 0;
      for (let frame = 0; frame < FRAMES && !state.cleared; frame++) {
        const before = state;
        const states: GameState[] = [];
        for (let i = 0; i <= frame % 3; i++) {
          const turn = ticks % 30 === 0 ? 360 * random() : 0;
          const fire = Math.floor(ticks / 600) % 2 === 0;
          ticks++;
          state = step(state, { ...NO_INPUT, fire, turn });
          states.push(state);
        }
        const sounds = frameSounds(before, states);
        const count = (name: Sound["name"]) =>
          sounds.filter((s) => s.name === name).length;
        const check = (what: string, actual: unknown, wanted: unknown) => {
          const same = JSON.stringify(actual) === JSON.stringify(wanted);
          if (!same && problems.length < 10) {
            problems.push(
              `frame ${frame}, ${what}: ${JSON.stringify(actual)}, expected ${JSON.stringify(wanted)}`,
            );
          }
        };

        const died = state.lives < before.lives;
        const fallen = before.nests.length - state.nests.length;
        const killed = state.enemiesKilled - before.enemiesKilled;
        const damaged = state.nests.some(
          (n) =>
            n.hits >
            (before.nests.find((b) => b.x === n.x && b.y === n.y)?.hits ?? 0),
        );
        check(
          "vermazerShot",
          count("vermazerShot"),
          state.shotsFired > before.shotsFired ? 1 : 0,
        );
        check("death", count("death"), died ? 1 : 0);
        check("nestExplosion", count("nestExplosion"), fallen);
        check("hit", count("hit"), damaged && !died && fallen === 0 ? 1 : 0);
        if (count("mazeratHit") > killed) {
          check("mazeratHit count", count("mazeratHit"), killed);
        }
        if (died) seen.deaths++;
        if (
          before.vermazer.x !== state.vermazer.x ||
          before.vermazer.y !== state.vermazer.y
        ) {
          continue;
        }

        // Those gone on each tick, where they were before it: all killed by shots, as a ghost that
        // bursts kills the Vermazer.
        const gone = states.flatMap((after, i) => {
          const was = i === 0 ? before : states[i - 1];
          const left = [...after.mazerats, ...after.ghosts].map((e) => e.id);
          return [
            ...was.mazerats.map((m) => ({ ...m, w: 4 })),
            ...was.ghosts.map((g) => ({ ...g, w: 2 })),
          ].filter((e) => !left.includes(e.id));
        });
        if (!died) check("guard: enemies killed", gone.length, killed);
        const hits = gone
          .map((e) => offset(state, e, e.w, 2))
          .filter((o) => far(o) <= 60);
        if (!died) {
          check("mazeratHit", placesOf(sounds, "mazeratHit"), listed(hits));
          seen.hits += hits.length;
        }
        const appeared = states
          .flatMap((s) => s.mazeratShots.filter((m) => (m.age ?? 0) === 0))
          .map((m) => offset(state, m, 2, 2))
          .filter((o) => far(o) <= 60);
        check("mazeratShot", placesOf(sounds, "mazeratShot"), listed(appeared));
        seen.shots += appeared.length;

        // Whether a Mazerat that both appeared and moved in the frame counts is left open.
        const newMoved = state.mazerats.some(
          (m) =>
            !before.mazerats.some((b) => b.id === m.id) &&
            states.some((s) =>
              s.mazerats.some(
                (b) => b.id === m.id && (b.x !== m.x || b.y !== m.y),
              ),
            ),
        );
        if (newMoved) continue;
        const moved = state.mazerats
          .filter((m) => {
            const was = before.mazerats.find((b) => b.id === m.id);
            return was !== undefined && (was.x !== m.x || was.y !== m.y);
          })
          .map((m) => offset(state, m, 4, 2))
          .filter((o) => far(o) <= 30)
          .sort((a, b) => far(a) - far(b));
        const tie =
          moved.length > 1 && Math.abs(far(moved[0]) - far(moved[1])) < 1e-9;
        if (tie) check("mazeratStep", count("mazeratStep"), 1);
        else {
          check(
            "mazeratStep",
            placesOf(sounds, "mazeratStep"),
            listed(moved.slice(0, 1)),
          );
        }
        seen.steps += Math.min(1, moved.length);
      }
      expect(problems).toEqual([]);
      // Guard: the games had enough of each.
      expect(seen.shots).toBeGreaterThan(10);
      expect(seen.hits).toBeGreaterThan(0);
      expect(seen.deaths).toBeGreaterThan(0);
      expect(seen.steps).toBeGreaterThan(100);
    },
    120_000,
  );
});
