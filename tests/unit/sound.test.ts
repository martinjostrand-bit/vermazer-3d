import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGrid, type Point } from "../../src/core/grid";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
import {
  createSounds,
  frameSounds,
  MUTED,
  mutedFrom,
  type Sound,
  type SoundName,
  type SoundPlayer,
} from "../../src/sound";
import {
  installFakeAudio,
  type AudioMode,
  type FakeContext,
  type FakeNode,
} from "../fake-audio";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-8 (Sound), 3.2 (its layers, pitch draws, limits, mute and audio context) and 3D-12.1
// WP 18: the game's sounds, from `src/sound.ts`.
//
// - `frameSounds(before, states)`, a pure function: the sounds of one frame, in any order. `before`
//   is the game state before the frame's ticks and `states` the states after each of them, in order
//   (`advanceGame`'s `states`, tests/unit/mazerats-fired.test.ts). Each sound is
//   `{ name, offset }`, its name "vermazerShot", "mazeratShot", "mazeratHit", "nestExplosion",
//   "mazeratStep", or one of the beeps, "death" and "hit". `offset`, only for a sound that is placed
//   (3D-8, Positional), is the shortest wrapped offset in cells, x east and y south, from the
//   Vermazer's centre after the frame's last tick to the centre of the source's footprint: a
//   mazeratShot's is the shot's 2 x 2 cells where it appeared and a mazeratHit's the Mazerat's or
//   ghost's own where it was killed (3.2, When sounds play), a nestExplosion's the nest's 4 x 4, and
//   a mazeratStep's the Mazerat's after the frame. A mazeratStep is given for every frame with such
//   a Mazerat; its 150 ms are the player's.
// - `createSounds(context)` makes the player on an `AudioContext`, with sound on. Its
//   `play(sounds, heading)`, called for every frame, turns the listener to face `heading` (3D-3, in
//   degrees, clockwise from east on the map) and plays the sounds from the context's current time,
//   leaving out those over their limits (3.2) and a mazeratStep less than 150 ms after the last one
//   (3D-8). A sound without an offset is not placed, as in `?preview=sounds`. Its `mute(muted)`
//   silences every sound, or lets sound be heard again.
// - `MUTED` is the value the page stores for muted, and `mutedFrom(stored)` whether sound starts
//   muted with `stored` read from storage, null with nothing stored.
//
// The player is tested on the recording audio context of tests/fake-audio.ts, by what would be
// heard: how each source's frequency and gain run over time, and what is on its way to the output.
// Which map direction is which axis of the audio context is left open: a place is read ahead of and
// to the right of the listener.
//
// 6.3 rule 2, WP 19: vermazerShot's layers are those of 3D-8, a muffled laser gun. These tests
// expected those of 3.2, a square wave from 1,400 to 500 Hz and a sine wave from 700 to 250 Hz,
// 90 ms each.

const NEVER = Number.MAX_SAFE_INTEGER; // a nest's or Mazerat's wait that never runs out
const SIZE = 240; // the test field is SIZE x SIZE cells, without walls
const FIELD = createGrid(SIZE, SIZE, () => "open");
const FIRE: InputState = { ...NO_INPUT, fire: true };

// The Vermazer, facing east, and its centre (3D-3).
const V = { x: 100, y: 80 };
const CENTRE = { x: 102, y: 82 };

type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type Shot = GameState["shots"][number];

// A game at A1 in the open field with the Vermazer in play at V, and else only what `own` names.
function arena(own: Partial<GameState> = {}): GameState {
  return {
    ...createGame(1, own.skill ?? "A1"),
    maze: FIELD,
    vermazer: { ...V, heading: 0 },
    nests: [],
    ...own,
  };
}

// The Mazerat (4 x 2 cells) whose footprint's centre is at `offset` from CENTRE, going east, and not
// stepping by itself.
function mazeratAt(id: number, offset: Point): Mazerat {
  return {
    x: CENTRE.x + offset.x - 2,
    y: CENTRE.y + offset.y - 1,
    ...{ dx: 1, dy: 0, turn: 1, wait: NEVER, id },
  };
}

// The ghost (2 x 2 cells) whose footprint's centre is at `offset` from CENTRE, not stepping.
function ghostAt(id: number, offset: Point): Ghost {
  return {
    x: CENTRE.x + offset.x - 1,
    y: CENTRE.y + offset.y - 1,
    ...{ dx: 1, dy: 0, turn: 1, straight: false, wait: NEVER, id },
  };
}

// The nest (4 x 4 cells) whose footprint's centre is at `offset` from CENTRE, not spawning.
function nestAt(offset: Point, hits = 0): GameState["nests"][number] {
  return {
    x: CENTRE.x + offset.x - 2,
    y: CENTRE.y + offset.y - 2,
    ...{ hits, wait: NEVER },
  };
}

// A shot of the Vermazer standing on the cells from `at`, which hits what is there on the next tick.
function shotOn(at: Point): Shot {
  return { x: at.x, y: at.y, dx: 1, dy: 0, number: 1 };
}

// A Mazerat's new shot with its 2 x 2 cells' centre at `offset` from CENTRE.
function mazeratShotAt(offset: Point): Shot {
  const { x, y } = CENTRE;
  return { x: x + offset.x - 1, y: y + offset.y - 1, dx: 1, dy: 0 };
}

// The state one tick later in which the Mazerats with the identities `ids` fired the shots `shots`,
// and nothing else happened.
function fired(
  state: GameState,
  shots: readonly Shot[],
  ids: readonly number[] = shots.map((_, i) => i + 1),
): GameState {
  return {
    ...state,
    ticks: state.ticks + 1,
    mazeratsFired: ids,
    mazeratShots: [
      ...state.mazeratShots.map((s) => ({ ...s, age: (s.age ?? 0) + 1 })),
      ...shots,
    ],
  };
}

// The state one tick later with the Mazerats `mazerats`, and nothing else changed.
function tickWith(state: GameState, mazerats: readonly Mazerat[]): GameState {
  return { ...state, ticks: state.ticks + 1, mazeratsFired: [], mazerats };
}

// The sounds named `name` of a frame.
function named(sounds: readonly Sound[], name: SoundName): Sound[] {
  return sounds.filter((s) => s.name === name);
}

function names(sounds: readonly Sound[]): SoundName[] {
  return sounds.map((s) => s.name).sort();
}

// The offsets of the sounds named `name`, each on the map from west to east, then north to south.
function offsets(sounds: readonly Sound[], name: SoundName): Point[] {
  return named(sounds, name)
    .map(({ offset }) => {
      if (offset === undefined) expect.fail(`${name} has no offset`);
      return { x: offset.x, y: offset.y };
    })
    .sort((a, b) => a.x - b.x || a.y - b.y);
}

// One tick of `state`, and the sounds of a frame with that tick alone.
function tick(state: GameState, input: InputState = NO_INPUT) {
  const after = step(state, input);
  return { after, sounds: frameSounds(state, [after]) };
}

// Offsets of whole cells just inside and just outside 60 cells, by Euclidean distance.
const WITHIN_60: Point[] = [
  { x: 60, y: 0 },
  { x: 0, y: -60 },
  { x: -36, y: 48 },
  { x: 42, y: 42 },
];
const BEYOND_60: Point[] = [
  { x: 61, y: 0 },
  { x: 0, y: -61 },
  { x: -37, y: 48 },
  { x: 43, y: 43 },
];

describe("3.2 When sounds play: a frame in which nothing happens is silent", () => {
  it("with no tick run, and with ticks run", () => {
    const state = arena({
      nests: [nestAt({ x: 50, y: 0 })],
      mazerats: [mazeratAt(1, { x: 10, y: 0 })],
      ghosts: [ghostAt(2, { x: 0, y: 30 })],
      mazeratShots: [mazeratShotAt({ x: -30, y: -30 })],
    });
    expect(frameSounds(state, [])).toEqual([]);
    const one = step(state, NO_INPUT);
    const two = step(one, NO_INPUT);
    expect(two.mazeratShots, "guard: a shot in flight").toHaveLength(1);
    expect(frameSounds(state, [one, two])).toEqual([]);
  });
});

describe("3.2 When sounds play: vermazerShot", () => {
  it("plays when the Vermazer fired, and is not placed (3D-8)", () => {
    const { after, sounds } = tick(arena(), FIRE);
    expect(after.shots, "guard: a shot was fired").toHaveLength(1);
    expect(names(sounds)).toEqual(["vermazerShot"]);
    expect(sounds[0].offset).toBeUndefined();
  });

  it("does not play on a tick with fire held that fires no shot", () => {
    const first = step(arena(), FIRE);
    expect(tick(first, FIRE).sounds).toEqual([]);
    expect(tick(arena(), { ...FIRE, fast: true }).sounds).toEqual([]);
  });

  it("plays for a shot fired on any of the frame's ticks", () => {
    const start = arena();
    const one = step(start, NO_INPUT);
    const two = step(one, FIRE);
    const three = step(two, FIRE);
    expect(names(frameSounds(start, [one, two, three]))).toEqual([
      "vermazerShot",
    ]);
  });
});

describe("3D-8 Heard area: mazeratShot", () => {
  it.each(WITHIN_60)(
    "plays for a shot that appears within 60 cells, at $x, $y, placed there",
    (offset) => {
      const before = arena();
      const sounds = frameSounds(before, [
        fired(before, [mazeratShotAt(offset)]),
      ]);
      expect(names(sounds)).toEqual(["mazeratShot"]);
      expect(offsets(sounds, "mazeratShot")).toEqual([offset]);
    },
  );

  it.each(BEYOND_60)(
    "does not play for a shot that appears farther, at $x, $y",
    (offset) => {
      const before = arena();
      const after = fired(before, [mazeratShotAt(offset)]);
      expect(frameSounds(before, [after])).toEqual([]);
    },
  );

  it("plays once for each shot, on whichever of the frame's ticks it appeared, also one gone again", () => {
    const start = arena();
    const one = fired(start, [
      mazeratShotAt({ x: 10, y: 5 }),
      mazeratShotAt({ x: -20, y: 0 }),
      mazeratShotAt({ x: 80, y: 0 }),
    ]);
    // The first of them met a wall.
    const flying = { ...one, mazeratShots: one.mazeratShots.slice(1) };
    const two = fired(flying, [mazeratShotAt({ x: 0, y: 30 })], [4]);
    const three = fired(two, []);
    const sounds = frameSounds(start, [one, two, three]);
    expect(names(sounds)).toEqual([
      "mazeratShot",
      "mazeratShot",
      "mazeratShot",
    ]);
    expect(offsets(sounds, "mazeratShot")).toEqual([
      { x: -20, y: 0 },
      { x: 0, y: 30 },
      { x: 10, y: 5 },
    ]);
  });

  it("does not play again for a shot that flies on", () => {
    const one = fired(arena(), [mazeratShotAt({ x: 10, y: 5 })]);
    const two = step(one, NO_INPUT);
    expect(two.mazeratShots, "guard: it flies on").toHaveLength(1);
    expect(frameSounds(one, [two])).toEqual([]);
  });
});

describe("3D-8 Heard area: mazeratHit", () => {
  it.each(WITHIN_60)(
    "plays for a Mazerat killed within 60 cells, at $x, $y, placed at its footprint's centre",
    (offset) => {
      const mazerat = mazeratAt(1, offset);
      const { after, sounds } = tick(
        arena({ mazerats: [mazerat], shots: [shotOn(mazerat)] }),
      );
      expect(after.mazerats, "guard: it was killed").toEqual([]);
      expect(names(sounds)).toEqual(["mazeratHit"]);
      expect(offsets(sounds, "mazeratHit")).toEqual([offset]);
    },
  );

  it.each(BEYOND_60)(
    "does not play for a Mazerat killed farther, at $x, $y",
    (offset) => {
      const mazerat = mazeratAt(1, offset);
      const { after, sounds } = tick(
        arena({ mazerats: [mazerat], shots: [shotOn(mazerat)] }),
      );
      expect(after.mazerats, "guard: it was killed").toEqual([]);
      expect(sounds).toEqual([]);
    },
  );

  it("measures from the Vermazer's exact centre, not from its grid position (3D-3)", () => {
    const mazerat = mazeratAt(1, { x: 60, y: 0 });
    const from = (x: number) =>
      tick(
        arena({
          vermazer: { ...V, x, heading: 0 },
          mazerats: [mazerat],
          shots: [shotOn(mazerat)],
        }),
      ).sounds;
    expect(from(V.x - 0.25)).toEqual([]);
    expect(offsets(from(V.x + 0.25), "mazeratHit")).toEqual([
      { x: 59.75, y: 0 },
    ]);
  });

  it("goes the short way round the maze (2.1)", () => {
    // The Vermazer's centre is at (4, 4), and the Mazerat's at (230, 235).
    const mazerat = { ...mazeratAt(1, { x: 0, y: 0 }), x: 228, y: 234 };
    const { sounds } = tick(
      arena({
        vermazer: { x: 2, y: 2, heading: 0 },
        mazerats: [mazerat],
        shots: [shotOn(mazerat)],
      }),
    );
    expect(offsets(sounds, "mazeratHit")).toEqual([{ x: -14, y: -9 }]);
  });

  it("plays for a Mazerat killed by a Mazerat's shot", () => {
    const mazerat = mazeratAt(1, { x: 20, y: 0 });
    const { after, sounds } = tick(
      arena({ mazerats: [mazerat], mazeratShots: [shotOn(mazerat)] }),
    );
    expect(after.mazerats, "guard: it was killed").toEqual([]);
    expect(names(sounds)).toEqual(["mazeratHit"]);
    expect(offsets(sounds, "mazeratHit")).toEqual([{ x: 20, y: 0 }]);
  });

  it("plays once for a Mazerat that leaves a ghost (2.4)", () => {
    const mazerat = mazeratAt(1, { x: 20, y: 0 });
    // Going east, its spear half is its right half.
    const { after, sounds } = tick(
      arena({
        skill: "F1",
        mazerats: [mazerat],
        shots: [shotOn({ x: mazerat.x + 2, y: mazerat.y })],
        nextId: 2,
      }),
    );
    expect(after.mazerats, "guard: it was killed").toEqual([]);
    expect(after.ghosts, "guard: it left a ghost").toHaveLength(1);
    expect(names(sounds)).toEqual(["mazeratHit"]);
    expect(offsets(sounds, "mazeratHit")).toEqual([{ x: 20, y: 0 }]);
  });

  it("plays for a ghost killed by a shot, and not for one out of the heard area", () => {
    const near = ghostAt(1, { x: 0, y: -60 });
    const far = ghostAt(2, { x: 61, y: 0 });
    const { after, sounds } = tick(
      arena({ ghosts: [near, far], shots: [shotOn(near), shotOn(far)] }),
    );
    expect(after.ghosts, "guard: both were killed").toEqual([]);
    expect(names(sounds)).toEqual(["mazeratHit"]);
    expect(offsets(sounds, "mazeratHit")).toEqual([{ x: 0, y: -60 }]);
  });

  it("plays once for each killed on any of the frame's ticks, each where it was killed", () => {
    const a = mazeratAt(1, { x: 20, y: 0 });
    const b = mazeratAt(2, { x: 0, y: 30 });
    const c = ghostAt(3, { x: -40, y: 0 });
    const start = arena({
      mazerats: [a, b],
      ghosts: [c],
      shots: [shotOn(a), shotOn(c)],
    });
    const one = step(start, NO_INPUT);
    expect(one.mazerats, "guard: the first is gone").toHaveLength(1);
    const two = step({ ...one, shots: [shotOn(b)] }, NO_INPUT);
    expect(two.mazerats, "guard: both are gone").toEqual([]);
    const sounds = frameSounds(start, [one, two]);
    expect(names(sounds)).toEqual(["mazeratHit", "mazeratHit", "mazeratHit"]);
    expect(offsets(sounds, "mazeratHit")).toEqual([
      { x: -40, y: 0 },
      { x: 0, y: 30 },
      { x: 20, y: 0 },
    ]);
  });
});

describe("3.2 When sounds play: nestExplosion and the hit beep", () => {
  // A nest a shot stands on, one hit from falling, or just built.
  const falling = (offset: Point) => nestAt(offset, 19);
  const hitting = (...nests: GameState["nests"]) =>
    arena({ nests, shots: nests.map(shotOn) });

  it.each([
    { x: 20, y: 0 },
    { x: 100, y: -90 },
  ])(
    "a nest destroyed at $x, $y plays nestExplosion, wherever it is, placed at its centre, and no beep",
    (offset) => {
      const { after, sounds } = tick(hitting(falling(offset)));
      expect(after.nests, "guard: it fell").toEqual([]);
      expect(names(sounds)).toEqual(["nestExplosion"]);
      expect(offsets(sounds, "nestExplosion")).toEqual([offset]);
    },
  );

  it("plays once for each nest destroyed in the frame", () => {
    const start = hitting(falling({ x: 20, y: 0 }), falling({ x: -90, y: 9 }));
    const one = step({ ...start, shots: start.shots.slice(1) }, NO_INPUT);
    const two = step({ ...one, shots: start.shots.slice(0, 1) }, NO_INPUT);
    expect(two.nests, "guard: both fell").toEqual([]);
    const sounds = frameSounds(start, [one, two]);
    expect(names(sounds)).toEqual(["nestExplosion", "nestExplosion"]);
    expect(offsets(sounds, "nestExplosion")).toEqual([
      { x: -90, y: 9 },
      { x: 20, y: 0 },
    ]);
  });

  it("a nest that took damage plays the hit beep, wherever it is, not placed (3D-8)", () => {
    const { after, sounds } = tick(hitting(nestAt({ x: 100, y: -90 }, 3)));
    expect(after.nests[0].hits, "guard: it was hit").toBe(4);
    expect(names(sounds)).toEqual(["hit"]);
    expect(sounds[0].offset).toBeUndefined();
  });

  it("plays one hit beep for several hits in a frame", () => {
    const start = hitting(nestAt({ x: 20, y: 0 }), nestAt({ x: 0, y: 40 }));
    const one = step(start, NO_INPUT);
    const two = step({ ...one, shots: start.shots }, NO_INPUT);
    expect(
      two.nests.map((n) => n.hits),
      "guard: both were hit twice",
    ).toEqual([2, 2]);
    expect(names(frameSounds(start, [one, two]))).toEqual(["hit"]);
  });

  it("plays no hit beep when a nest was destroyed on any of the frame's ticks", () => {
    const start = hitting(nestAt({ x: 20, y: 0 }), falling({ x: 0, y: 40 }));
    const one = step({ ...start, shots: start.shots.slice(0, 1) }, NO_INPUT);
    const two = step({ ...one, shots: start.shots.slice(1) }, NO_INPUT);
    expect(two.nests, "guard: one fell").toHaveLength(1);
    expect(names(frameSounds(start, [one, two]))).toEqual(["nestExplosion"]);
  });

  it("plays none for a hit that does no damage: a Mazerat's shot on a nest that resists it (2.6)", () => {
    const nest = nestAt({ x: 20, y: 0 });
    const { after, sounds } = tick(
      arena({ skill: "W1", nests: [nest], mazeratShots: [shotOn(nest)] }),
    );
    expect(after.mazeratShots, "guard: the shot hit").toEqual([]);
    expect(after.nests[0].hits, "guard: with no damage").toBe(0);
    expect(sounds).toEqual([]);
  });
});

describe("3.2 When sounds play: the death beep", () => {
  // A Mazerat's shot on the Vermazer, which kills it.
  const killing = shotOn({ x: V.x + 1, y: V.y + 1 });

  it("plays once when the Vermazer died, not placed (3D-8), and not again while it is out of play", () => {
    const { after, sounds } = tick(arena({ mazeratShots: [killing] }));
    expect(after.respawn, "guard: it died").toBeGreaterThan(0);
    expect(names(sounds)).toEqual(["death"]);
    expect(sounds[0].offset).toBeUndefined();
    const start = arena({ mazeratShots: [killing] });
    const two = step(after, NO_INPUT);
    expect(names(frameSounds(start, [after, two]))).toEqual(["death"]);
    expect(frameSounds(after, [two])).toEqual([]);
  });

  it("plays also when the last life was lost", () => {
    const { after, sounds } = tick(
      arena({ lives: 1, mazeratShots: [killing] }),
    );
    expect(after.lives, "guard: no life is left").toBe(0);
    expect(names(sounds)).toEqual(["death"]);
  });

  it("plays for a death in a frame that holds the respawn too", () => {
    const start = arena({ mazeratShots: [killing] });
    const states: GameState[] = [];
    let state = start;
    while (states.length < 200 && (states.length === 0 || state.respawn > 0)) {
      state = step(state, NO_INPUT);
      states.push(state);
    }
    expect(state.respawn, "guard: it came back").toBe(0);
    expect(names(frameSounds(start, states))).toEqual(["death"]);
    expect(frameSounds(states.at(-2) ?? start, [state])).toEqual([]);
  });

  it("plays for a ghost's burst, which is no mazeratHit", () => {
    // At Z a ghost at the Vermazer's corner bursts on one step in 32 (2.4, 2.6).
    const ghost = { ...ghostAt(1, { x: -3, y: -3 }), wait: 0 };
    for (let seed = 1; seed <= 2000; seed++) {
      const start = arena({
        skill: "Z1",
        ghosts: [ghost],
        rng: createGame(seed).rng,
      });
      const { after, sounds } = tick(start);
      if (after.bursts.length === 0) continue;
      expect(after.respawn, "guard: it killed").toBeGreaterThan(0);
      expect(names(sounds)).toEqual(["death"]);
      return;
    }
    expect.fail("no seed up to 2000 makes the ghost burst");
  });

  it("takes the place of the hit beep, but not of the other sounds", () => {
    const hit = nestAt({ x: 20, y: 0 });
    const falling = nestAt({ x: 0, y: 40 }, 19);
    const mazerat = mazeratAt(1, { x: -20, y: 0 });
    const damaged = tick(
      arena({ nests: [hit], shots: [shotOn(hit)], mazeratShots: [killing] }),
    );
    expect(damaged.after.nests[0].hits, "guard: the nest was hit").toBe(1);
    expect(names(damaged.sounds)).toEqual(["death"]);
    const destroyed = tick(
      arena({
        nests: [falling],
        mazerats: [mazerat],
        shots: [shotOn(falling), shotOn(mazerat)],
        mazeratShots: [killing],
      }),
    );
    expect(names(destroyed.sounds)).toEqual([
      "death",
      "mazeratHit",
      "nestExplosion",
    ]);
  });
});

describe("3D-8 mazeratStep: the nearest Mazerat within 30 cells that moved", () => {
  // The state after a tick on which each Mazerat of `state` with an identity in `moves` moved by
  // that many cells.
  const moved = (state: GameState, moves: Record<number, Point>): GameState =>
    tickWith(
      state,
      state.mazerats.map((m) => {
        const by = moves[m.id] ?? { x: 0, y: 0 };
        return { ...m, x: m.x + by.x, y: m.y + by.y };
      }),
    );
  const EAST = { x: 1, y: 0 };

  it.each([
    { x: 30, y: 0 },
    { x: 18, y: -24 },
    { x: 21, y: 21 },
  ])("plays for one that moved to $x, $y, placed there", (to) => {
    const before = arena({
      mazerats: [mazeratAt(1, { x: to.x - 1, y: to.y })],
    });
    const sounds = frameSounds(before, [moved(before, { 1: EAST })]);
    expect(names(sounds)).toEqual(["mazeratStep"]);
    expect(offsets(sounds, "mazeratStep")).toEqual([to]);
  });

  it.each([
    { x: 31, y: 0 },
    { x: 19, y: -24 },
    { x: 22, y: 22 },
  ])("does not play for one that moved to $x, $y, farther than 30", (to) => {
    const before = arena({
      mazerats: [mazeratAt(1, { x: to.x - 1, y: to.y })],
    });
    expect(frameSounds(before, [moved(before, { 1: EAST })])).toEqual([]);
  });

  it("plays once, at the nearest that moved, not at a nearer one that stayed put", () => {
    const before = arena({
      mazerats: [
        mazeratAt(1, { x: 25, y: 0 }),
        mazeratAt(2, { x: 0, y: 5 }),
        mazeratAt(3, { x: -12, y: 0 }),
        mazeratAt(4, { x: 0, y: -15 }),
      ],
    });
    const after = moved(before, { 1: EAST, 3: EAST, 4: EAST });
    const sounds = frameSounds(before, [after]);
    expect(names(sounds)).toEqual(["mazeratStep"]);
    expect(offsets(sounds, "mazeratStep")).toEqual([{ x: -11, y: 0 }]);
  });

  it("measures the short way round the maze (2.1)", () => {
    const before = arena({
      vermazer: { x: 2, y: 2, heading: 0 },
      mazerats: [
        { ...mazeratAt(1, { x: 0, y: 0 }), x: 239, y: 220 },
        { ...mazeratAt(2, { x: 0, y: 0 }), x: 30, y: 3 },
      ],
    });
    const after = tickWith(before, [
      { ...before.mazerats[0], x: 0 },
      { ...before.mazerats[1], x: 29 },
    ]);
    // The Vermazer's centre is at (4, 4), and the Mazerats' at (2, 221) and (31, 4).
    const sounds = frameSounds(before, [after]);
    expect(offsets(sounds, "mazeratStep")).toEqual([{ x: -2, y: -23 }]);
  });

  it("does not play for one that only turned, nor for one that has just appeared", () => {
    const before = arena({ mazerats: [mazeratAt(1, { x: 10, y: 0 })] });
    const turned = { ...before.mazerats[0], dx: 0, dy: 1 } as const;
    const after = tickWith(before, [turned, mazeratAt(2, { x: 5, y: 9 })]);
    expect(frameSounds(before, [after])).toEqual([]);
  });

  it("does not take one for another when an earlier one in the list is gone", () => {
    const first = mazeratAt(1, { x: 20, y: 0 });
    const { after, sounds } = tick(
      arena({
        mazerats: [
          first,
          mazeratAt(2, { x: 0, y: 9 }),
          mazeratAt(3, { x: -9, y: 0 }),
        ],
        shots: [shotOn(first)],
      }),
    );
    expect(
      after.mazerats.map((m) => m.id),
      "guard",
    ).toEqual([2, 3]);
    expect(names(sounds)).toEqual(["mazeratHit"]);
  });

  it("does not play for a ghost's step", () => {
    const before = arena({ ghosts: [ghostAt(1, { x: 10, y: 0 })] });
    const after = {
      ...tickWith(before, []),
      ghosts: before.ghosts.map((g) => ({ ...g, x: g.x + 1 })),
    };
    expect(frameSounds(before, [after])).toEqual([]);
  });

  it("plays once for a frame of several ticks, also when the step was not on its last", () => {
    const start = arena({
      mazerats: [mazeratAt(1, { x: 10, y: 0 }), mazeratAt(2, { x: 8, y: 0 })],
    });
    const one = moved(start, { 1: EAST });
    const two = moved(one, { 2: { x: 0, y: 1 } });
    const three = moved(two, {});
    const sounds = frameSounds(start, [one, two, three]);
    expect(names(sounds)).toEqual(["mazeratStep"]);
    expect(offsets(sounds, "mazeratStep")).toEqual([{ x: 8, y: 1 }]);
    expect(offsets(frameSounds(start, [one]), "mazeratStep")).toEqual([
      { x: 11, y: 0 },
    ]);
  });
});

describe("3D-8 Positional: offsets are from the Vermazer's centre during the death and respawn view too", () => {
  const mazerat = mazeratAt(1, { x: 20, y: 5 });

  it("while it is out of play, from where it died", () => {
    const { after, sounds } = tick(
      arena({ respawn: 60, mazerats: [mazerat], shots: [shotOn(mazerat)] }),
    );
    expect(after.respawn, "guard: it is out of play").toBeGreaterThan(0);
    expect(after.vermazer, "guard: it stays there").toMatchObject(V);
    expect(offsets(sounds, "mazeratHit")).toEqual([{ x: 20, y: 5 }]);
  });

  it("from the respawn tick on, during the build-up, from where it came back", () => {
    // It comes back in a maze's room, as far as it can from where it died (2.2).
    const game = createGame(4);
    let state: GameState = { ...game, nests: [], respawn: 1 };
    state = step(state, NO_INPUT);
    const { x, y } = state.vermazer;
    expect(state.respawn, "guard: it came back").toBe(0);
    expect({ x, y }, "guard: elsewhere").not.toEqual({
      x: game.vermazer.x,
      y: game.vermazer.y,
    });
    const near = { ...mazerat, x: x + 8, y };
    const { sounds } = tick({
      ...state,
      mazerats: [near],
      shots: [shotOn(near)],
    });
    // Its centre is 8 cells east of the Vermazer's and 1 north.
    expect(offsets(sounds, "mazeratHit")).toEqual([{ x: 8, y: -1 }]);
  });
});

// ---------------------------------------------------------------------------------------------
// The player, on the recording audio context.

// A context and its player, at a time after the context's start, so that the context's own time
// counts, not one from 0. The browser's clock is stopped.
function player(mode: AudioMode = "works"): {
  context: FakeContext;
  sounds: SoundPlayer;
} {
  installFakeAudio(mode);
  const context = new AudioContext();
  void context.resume();
  vi.advanceTimersByTime(12_500);
  return {
    context: context as unknown as FakeContext,
    sounds: createSounds(context),
  };
}

// The sources that `play` started.
function started(context: FakeContext, play: () => void): FakeNode[] {
  const before = context.sources.length;
  play();
  return context.sources.slice(before);
}

// The one way from a source to the output.
function wayOf(context: FakeContext, source: FakeNode): FakeNode[] {
  const ways = context.paths(source);
  expect(ways, "ways to the output").toHaveLength(1);
  return ways[0];
}

// The gain of `source` at the output `ms` after the time `from`, without its panner's.
function gainAt(
  context: FakeContext,
  source: FakeNode,
  from: number,
  ms: number,
): number {
  return wayOf(context, source).reduce(
    (gain, node) => gain * (node.gain?.at(from + ms / 1000) ?? 1),
    1,
  );
}

// Whether `source` is playing and can be heard now.
function audible(context: FakeContext, source: FakeNode): boolean {
  const time = context.currentTime;
  return (
    context.state === "running" &&
    (source.stopsAt ?? Infinity) > time &&
    context
      .paths(source)
      .some((way) => way.every((n) => (n.gain?.at(time) ?? 1) > 0))
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, "AudioContext");
  Reflect.deleteProperty(globalThis, "__audio");
});

// Spec 3.2, How the four sounds are made, and 3D-8, vermazerShot and mazeratStep: each sound's
// layers, frequencies in Hz and times in ms. mazeratStep is made as the four sounds of 3.2 are
// (3D-14, Dec 26, 2026).
interface Layer {
  /** An oscillator's wave, or "noise". */
  readonly wave: "square" | "sine" | "sawtooth" | "triangle" | "noise";
  readonly from: number;
  readonly to: number;
  readonly ms: number;
  readonly volume: number;
  readonly lowpass?: number;
  readonly q?: number;
  readonly delay?: number;
}

const LAYERS: readonly [SoundName, readonly Layer[]][] = [
  [
    "vermazerShot",
    [
      {
        ...{ wave: "sawtooth", from: 1600, to: 120, ms: 180, volume: 0.35 },
        lowpass: 800,
      },
      { wave: "sine", from: 500, to: 70, ms: 180, volume: 0.25 },
    ],
  ],
  [
    "mazeratShot",
    [
      {
        ...{ wave: "sawtooth", from: 520, to: 220, ms: 130, volume: 0.22 },
        lowpass: 1800,
      },
    ],
  ],
  [
    "mazeratHit",
    [
      { wave: "triangle", from: 1800, to: 1200, ms: 30, volume: 0.2 },
      { wave: "noise", from: 2500, to: 600, ms: 140, volume: 0.6, q: 1.5 },
      { wave: "square", from: 320, to: 60, ms: 160, volume: 0.2, delay: 20 },
    ],
  ],
  [
    "nestExplosion",
    [
      { wave: "noise", from: 1800, to: 120, ms: 650, volume: 0.7, q: 0.9 },
      { wave: "sine", from: 110, to: 38, ms: 600, volume: 0.35 },
      {
        ...{ wave: "square", from: 240, to: 55, ms: 380, volume: 0.12 },
        ...{ lowpass: 1200, delay: 30 },
      },
    ],
  ],
  [
    "mazeratStep",
    [{ wave: "triangle", from: 180, to: 120, ms: 40, volume: 0.1 }],
  ],
];

// The frequency of `source` at a time, in Hz: an oscillator's own, or that of the noise's band.
function pitchAt(
  context: FakeContext,
  source: FakeNode,
  time: number,
): number | undefined {
  const pitch =
    source.kind === "oscillator"
      ? source.frequency
      : wayOf(context, source).find((n) => n.kind === "filter")?.frequency;
  return pitch?.at(time);
}

function waveOf(source: FakeNode): string | undefined {
  return source.kind === "noise" ? "noise" : source.type;
}

// Expects `actual` within one part in a thousand of `expected`.
function expectNear(
  actual: number | undefined,
  expected: number,
  what: string,
): void {
  expect(actual, what).toBeDefined();
  expect((actual ?? 0) / expected, what).toBeCloseTo(1, 3);
}

describe.each(LAYERS)("3.2 How the sounds are made: %s", (name, layers) => {
  it("has its layers, with their waves, filters, frequency ramps, gains through the 0.6 master and stop times, all at one pitch factor", () => {
    const { context, sounds } = player();
    const now = context.currentTime;
    const sources = started(context, () => sounds.play([{ name }], 0));
    expect(sources.map(waveOf).sort()).toEqual(
      layers.map((l) => l.wave).sort(),
    );
    const factors: number[] = [];
    for (const layer of layers) {
      const { wave, from, to, ms, volume, lowpass, q, delay = 0 } = layer;
      const source = sources.find((s) => waveOf(s) === wave);
      if (source === undefined) expect.fail(`${wave} is missing`);
      const start = now + delay / 1000;
      const end = start + ms / 1000;
      expect(source.startsAt, `${wave}: start`).toBeCloseTo(start, 4);
      expect(source.stopsAt, `${wave}: stop`).toBeCloseTo(end + 0.02, 4);

      // The frequency falls exponentially over the layer's length.
      const r = (pitchAt(context, source, start) ?? 0) / from;
      factors.push(r);
      expectNear(pitchAt(context, source, end), to * r, `${wave}: end`);
      expectNear(
        pitchAt(context, source, (start + end) / 2),
        Math.sqrt(from * to) * r,
        `${wave}: halfway`,
      );

      const filters = wayOf(context, source).filter((n) => n.kind === "filter");
      expect(
        filters.map((f) => f.type),
        `${wave}: filters`,
      ).toEqual(
        wave === "noise"
          ? ["bandpass"]
          : lowpass === undefined
            ? []
            : ["lowpass"],
      );
      if (lowpass !== undefined) {
        for (const at of [start, end]) {
          expectNear(filters[0].frequency?.at(at), lowpass * r, "low-pass");
        }
      }
      if (q !== undefined) expectNear(filters[0].Q?.at(start), q, "Q");

      // The gain rises in 4 ms, or for noise starts whole, and then falls exponentially.
      const gain = (ms: number) => gainAt(context, source, start, ms);
      const attack = wave === "noise" ? 0 : 4;
      if (attack > 0) expectNear(gain(0), 0.6 * 0.0001, `${wave}: gain at 0`);
      expectNear(gain(attack), 0.6 * volume, `${wave}: volume`);
      expectNear(
        gain((attack + ms) / 2),
        0.6 * Math.sqrt(volume * 0.0001),
        `${wave}: gain halfway down`,
      );
      expectNear(gain(ms), 0.6 * 0.0001, `${wave}: gain at the end`);

      if (wave === "noise") {
        const { buffer } = source;
        expect(buffer?.duration, "noise: length").toBeCloseTo(ms / 1000, 2);
        const samples = [...(buffer?.getChannelData(0) ?? [])];
        const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
        expect(Math.max(...samples)).toBeLessThanOrEqual(1);
        expect(Math.max(...samples)).toBeGreaterThan(0.5);
        expect(Math.min(...samples)).toBeGreaterThanOrEqual(-1);
        expect(Math.min(...samples)).toBeLessThan(-0.5);
        expect(Math.abs(mean)).toBeLessThan(0.15);
      }
    }
    for (const r of factors) {
      expect(r).toBeCloseTo(factors[0], 6);
      expect(r).toBeGreaterThanOrEqual(0.95 - 1e-9);
      expect(r).toBeLessThanOrEqual(1.05 + 1e-9);
    }
  });

  it("draws its pitch factor from 0.95 to 1.05 anew each time it plays", () => {
    const { context, sounds } = player();
    const { wave, from } = layers[0];
    const factors: number[] = [];
    for (let i = 0; i < 300; i++) {
      const sources = started(context, () => sounds.play([{ name }], 0));
      const source = sources.find((s) => waveOf(s) === wave);
      if (source === undefined) expect.fail(`${wave} is missing`);
      factors.push(
        (pitchAt(context, source, source.startsAt ?? 0) ?? 0) / from,
      );
      vi.advanceTimersByTime(1000);
    }
    expect(Math.min(...factors)).toBeGreaterThanOrEqual(0.95 - 1e-9);
    expect(Math.max(...factors)).toBeLessThanOrEqual(1.05 + 1e-9);
    // With 300 draws, both ends of the range are met.
    expect(Math.min(...factors)).toBeLessThan(0.97);
    expect(Math.max(...factors)).toBeGreaterThan(1.03);
    expect(new Set(factors).size).toBeGreaterThan(100);
  });
});

describe("3.2 When sounds play: the beeps of version 1.0", () => {
  it.each([
    ["death", 160, 600],
    ["hit", 440, 80],
  ] as const)(
    "%s is a square wave from %d Hz to half of it over %d ms, straight to the output, not placed",
    (name, pitch, ms) => {
      const { context, sounds } = player();
      const now = context.currentTime;
      const sources = started(context, () => sounds.play([{ name }], 0));
      expect(sources.map(waveOf)).toEqual(["square"]);
      const [source] = sources;
      const end = now + ms / 1000;
      expect(source.startsAt).toBeCloseTo(now, 4);
      expect(source.stopsAt).toBeGreaterThanOrEqual(end - 1e-6);
      expect(source.stopsAt).toBeLessThanOrEqual(end + 0.1);
      expectNear(pitchAt(context, source, now), pitch, "pitch");
      expectNear(pitchAt(context, source, end), pitch / 2, "last pitch");
      expectNear(gainAt(context, source, now, 0), 0.1, "gain");
      expectNear(gainAt(context, source, now, ms / 2), 0.01, "gain halfway");
      expectNear(gainAt(context, source, now, ms), 0.001, "last gain");
      const kinds = wayOf(context, source).map((n) => n.kind);
      expect(new Set(kinds)).toEqual(new Set(["gain"]));
    },
  );
});

describe("3.2 At most 4 mazeratShot, 6 mazeratHit and 2 nestExplosion sounds play at once", () => {
  // Each sound's last source stops 20 ms after its last layer's end.
  describe.each([
    ["mazeratShot", 4, 1, 150],
    ["mazeratHit", 6, 3, 200],
    ["nestExplosion", 2, 3, 670],
  ] as const)("%s", (name, limit, layers, lasts) => {
    const many = (count: number): Sound[] =>
      Array.from({ length: count }, () => ({ name, offset: { x: 5, y: 0 } }));

    it(`skips those over ${limit} in a frame, and more while they play`, () => {
      const { context, sounds } = player();
      expect(
        started(context, () => sounds.play(many(limit + 2), 0)),
      ).toHaveLength(limit * layers);
      vi.advanceTimersByTime(lasts - 10);
      expect(started(context, () => sounds.play(many(1), 0))).toEqual([]);
      vi.advanceTimersByTime(20);
      expect(
        started(context, () => sounds.play(many(limit + 1), 0)),
      ).toHaveLength(limit * layers);
    });

    it("counts each sound for as long as it plays itself", () => {
      const { context, sounds } = player();
      sounds.play(many(1), 0);
      vi.advanceTimersByTime(lasts / 2);
      sounds.play(many(limit - 1), 0);
      expect(started(context, () => sounds.play(many(1), 0))).toEqual([]);
      // Only the first has stopped.
      vi.advanceTimersByTime(lasts / 2 + 10);
      expect(started(context, () => sounds.play(many(2), 0))).toHaveLength(
        layers,
      );
    });

    it("does not count other sounds", () => {
      const { context, sounds } = player();
      sounds.play(many(limit), 0);
      for (const other of ["mazeratShot", "mazeratHit", "nestExplosion"]) {
        if (other === name) continue;
        const sources = started(context, () =>
          sounds.play([{ name: other as SoundName }], 0),
        );
        expect(sources.length, other).toBeGreaterThan(0);
      }
    });
  });
});

describe("3D-8 mazeratStep: at most one plays per 150 ms", () => {
  const STEP: Sound = { name: "mazeratStep", offset: { x: 5, y: 0 } };

  it("skips one less than 150 ms after the last that played, and plays one later", () => {
    const { context, sounds } = player();
    // The times of the frames, in ms, and whether their step plays.
    let time = 0;
    for (const [at, plays] of [
      [0, true],
      [17, false],
      [100, false],
      [145, false],
      // 155 ms after the one that played, not after the ones skipped.
      [155, true],
      [300, false],
      [310, true],
      [1000, true],
    ] as const) {
      vi.advanceTimersByTime(at - time);
      time = at;
      expect(
        started(context, () => sounds.play([STEP], 0)),
        `at ${at} ms`,
      ).toHaveLength(plays ? 1 : 0);
    }
  });

  it("holds back no other sound", () => {
    const { context, sounds } = player();
    sounds.play([STEP], 0);
    const sources = started(context, () =>
      sounds.play([STEP, { name: "vermazerShot" }, { name: "death" }], 0),
    );
    expect(sources.map(waveOf).sort()).toEqual(["sawtooth", "sine", "square"]);
  });
});

describe.each([
  ["a listener with parameters", "works"],
  ["a listener with only the older methods, as Firefox's", "legacy"],
] as const)("3D-8 Positional: with %s", (_, mode) => {
  const PLACED: SoundName[] = [
    "mazeratShot",
    "mazeratHit",
    "nestExplosion",
    "mazeratStep",
  ];

  // The panners on the way from the sources to the output, one each.
  function pannersOf(
    context: FakeContext,
    sources: readonly FakeNode[],
  ): FakeNode[] {
    expect(sources.length).toBeGreaterThan(0);
    return sources.map((source) => {
      const panners = wayOf(context, source).filter((n) => n.kind === "panner");
      expect(panners, "a source's panners").toHaveLength(1);
      return panners[0];
    });
  }

  // Where `panner` is now for the listener: cells ahead of it, to its right and above it.
  function heardAt(context: FakeContext, panner: FakeNode): number[] {
    const time = context.currentTime;
    const { position, forward, up } = context.listener.at(time);
    const place = [panner.positionX, panner.positionY, panner.positionZ];
    const from = place.map((p, i) => (p?.at(time) ?? 0) - position[i]);
    const dot = (a: number[], b: number[]) =>
      a.reduce((sum, value, i) => sum + value * b[i], 0);
    const [fx, fy, fz] = forward;
    const [ux, uy, uz] = up;
    const right = [fy * uz - fz * uy, fz * ux - fx * uz, fx * uy - fy * ux];
    expect(dot(forward, forward), "the listener's forward").toBeCloseTo(1, 6);
    expect(dot(up, up), "the listener's up").toBeCloseTo(1, 6);
    expect(dot(forward, up), "forward is level").toBeCloseTo(0, 6);
    return [forward, right, up].map((axis) => dot(from, axis));
  }

  // The same, by 3D-3, for `offset` on the map and a listener facing `heading`.
  function expected({ x, y }: Point, heading: number): number[] {
    const a = (heading * Math.PI) / 180;
    return [
      x * Math.cos(a) + y * Math.sin(a),
      -x * Math.sin(a) + y * Math.cos(a),
      0,
    ];
  }

  function expectPlace(actual: number[], wanted: number[], what: string): void {
    actual.forEach((value, i) => {
      expect(value, `${what}: ${["ahead", "right", "up"][i]}`).toBeCloseTo(
        wanted[i],
        5,
      );
    });
  }

  it.each(PLACED)(
    "%s goes through a panner with equal-power panning and inverse distance, from 8 to 60 cells",
    (name) => {
      const { context, sounds } = player(mode);
      const sources = started(context, () =>
        sounds.play([{ name, offset: { x: 10, y: -4 } }], 0),
      );
      for (const panner of pannersOf(context, sources)) {
        expect(panner).toMatchObject({
          panningModel: "equalpower",
          distanceModel: "inverse",
          refDistance: 8,
          maxDistance: 60,
        });
        expectPlace(heardAt(context, panner), [10, -4, 0], name);
      }
    },
  );

  it("vermazerShot and the beeps go through none", () => {
    const { context, sounds } = player(mode);
    const sources = started(context, () =>
      sounds.play(
        [{ name: "vermazerShot" }, { name: "death" }, { name: "hit" }],
        90,
      ),
    );
    expect(sources).toHaveLength(4);
    for (const source of sources) {
      const kinds = wayOf(context, source).map((n) => n.kind);
      expect(kinds).not.toContain("panner");
    }
  });

  it.each([
    ["south of a Vermazer facing east is to its right", 0, [0, 10], [0, 10]],
    ["north of a Vermazer facing east is to its left", 0, [0, -10], [0, -10]],
    ["south of a Vermazer facing south is ahead", 90, [0, 10], [10, 0]],
    ["east of a Vermazer facing south is to its left", 90, [10, 0], [0, -10]],
    ["east of a Vermazer facing west is behind it", 180, [10, 0], [-10, 0]],
    ["east of a Vermazer facing north is to its right", 270, [10, 0], [0, 10]],
  ] as const)("%s", (_, heading, [x, y], [ahead, right]) => {
    const { context, sounds } = player(mode);
    const sources = started(context, () =>
      sounds.play([{ name: "mazeratShot", offset: { x, y } }], heading),
    );
    const [panner] = pannersOf(context, sources);
    expectPlace(heardAt(context, panner), [ahead, right, 0], "the shot");
  });

  it("places each sound at its own offset, at any heading", () => {
    const { context, sounds } = player(mode);
    const places = [
      { x: 7.25, y: 30 },
      { x: -50, y: 12.5 },
      { x: 3, y: -4 },
    ];
    for (const heading of [33, 225, 359.5]) {
      const sources = started(context, () =>
        sounds.play(
          places.map((offset) => ({ name: "mazeratShot", offset })),
          heading,
        ),
      );
      const heard = pannersOf(context, sources).map((p) => heardAt(context, p));
      for (const [i, place] of places.entries()) {
        expectPlace(heard[i], expected(place, heading), `shot ${i}`);
      }
      vi.advanceTimersByTime(1000);
    }
  });

  it("the listener turns with the Vermazer while a sound plays, also in a frame with no new sound", () => {
    const { context, sounds } = player(mode);
    const offset = { x: 10, y: 0 };
    const sources = started(context, () =>
      sounds.play([{ name: "nestExplosion", offset }], 0),
    );
    const [panner] = pannersOf(context, sources);
    expectPlace(heardAt(context, panner), [10, 0, 0], "at heading 0");
    for (const heading of [30, 90, 200]) {
      vi.advanceTimersByTime(100);
      sounds.play([], heading);
      expectPlace(
        heardAt(context, panner),
        expected(offset, heading),
        `at heading ${heading}`,
      );
    }
  });
});

describe("3.2 Mute", () => {
  const ALL: Sound[] = [
    { name: "vermazerShot" },
    { name: "mazeratShot", offset: { x: 5, y: 0 } },
    { name: "mazeratHit", offset: { x: 5, y: 0 } },
    { name: "nestExplosion", offset: { x: 5, y: 0 } },
    { name: "mazeratStep", offset: { x: 5, y: 0 } },
    { name: "death" },
    { name: "hit" },
  ];

  it("sound starts on", () => {
    const { context, sounds } = player();
    for (const sound of ALL) {
      const sources = started(context, () => sounds.play([sound], 0));
      expect(sources.length, sound.name).toBeGreaterThan(0);
      for (const source of sources) {
        expect(audible(context, source), sound.name).toBe(true);
      }
    }
  });

  it.each(ALL)("silences $name, new and playing, until unmuted", (sound) => {
    const { context, sounds } = player();
    const anyAudible = () => context.sources.some((s) => audible(context, s));
    sounds.play([sound], 0);
    expect(anyAudible(), "before").toBe(true);
    sounds.mute(true);
    expect(anyAudible(), "playing when muted").toBe(false);
    vi.advanceTimersByTime(1000);
    sounds.play([sound], 0);
    expect(anyAudible(), "played while muted").toBe(false);
    vi.advanceTimersByTime(1000);
    sounds.mute(false);
    sounds.play([sound], 0);
    expect(anyAudible(), "after").toBe(true);
  });

  it("starts muted only from the exact value the game stores for muted", () => {
    expect(mutedFrom(MUTED)).toBe(true);
    for (const stored of [
      null,
      "",
      `${MUTED} `,
      ` ${MUTED}`,
      `${MUTED}${MUTED}`,
      ...["true", "false", "1", "0", "on", "off", "yes", "muted", "null"],
      ...[MUTED.toUpperCase(), "unmuted"],
    ]) {
      if (stored !== MUTED) expect(mutedFrom(stored), `${stored}`).toBe(false);
    }
  });
});
