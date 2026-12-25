import { describe, expect, it } from "vitest";
import { createGame, type GameState } from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as faces from "../../src/render/faces";

// Spec 3D-6 (Figures: Blinking and mouth; Ghost), 3 (Mazerat; Vermazer: the tick counting of 3;
// design principles 5 and 6), 3D-11 (Modules), 3D-14 (Dec 25, 2026) and 3D-12.1 WP 15f: whether a
// Mazerat's or ghost's eyes are shut and its mouth open on a tick, from functions in
// `src/render/faces.ts`. Both are timed in ticks that run (3, design principle 6), and drawn only:
// the game state never holds them.
//
// - `faceAt(ticks, shots, intervals)` is the pure function of 3D-6: the face, `{ eyesShut,
//   mouthOpen }`, of a figure `ticks` ticks after the tick it appeared on (0 in the frames after
//   that tick), given the ticks after it appeared on which its shots appeared (`shots`), and its
//   drawn intervals (`intervals`): the first the ticks from its appearance to its first blink, each
//   next the ticks from the end of a blink to the start of the next. With the tick counting of 3:
//   a blink that begins k ticks after tick a is shown from tick a + k, for 7 ticks, so in the
//   frames after ticks a + k to a + k + 6, and ends on tick a + k + 7; the next begins its interval
//   after that. A shot that appeared on tick s opens the mouth for 9 ticks from that tick, so in the
//   frames after ticks s to s + 8, restarting the 9 if the mouth is already open.
// - The faces of a game, the page's state for them, matched by identity (3D-11: each Mazerat's and
//   ghost's `id`, one counter for both, never used twice in a game):
//   - `newFaces(seed)`: the faces when a game or campaign level starts, holding nothing of any
//     figure, with the generator for blinks seeded with `seed` (3D-6: a generator in `render/` used
//     for blinks only, seeded once per game; the seed is not specified, so the page may draw it
//     from any source). The same seed gives the same draws.
//   - `stepFaces(faces, state)`: the faces after the tick that made `state`, called by the page for
//     each tick it runs, in order, with the state after it. Ticks are the game's (`state.ticks`), so
//     giving it a state again with no tick run since, as on a paused frame, changes nothing. A
//     Mazerat or ghost appears on the first tick after which the state holds its identity (3D-6),
//     and its intervals are drawn uniformly from 120 to 300 inclusive by the faces' own generator,
//     never the game's PRNG. The identities in `state.mazeratsFired` (the Mazerats whose shot
//     appeared on that tick, view-only data in `core/`, see tests/unit/mazerats-fired.test.ts) mark
//     a shot of theirs on that tick. A figure that is gone from the state loses its face.
//   - `faceOf(faces, id)`: the face, `{ eyesShut, mouthOpen }`, of the figure with identity `id`
//     after the last tick stepped; eyes open and mouth shut for an identity the faces do not hold.
//
// The figures' places, directions and waits do not matter to their faces, so these tests make the
// states by hand: a game's state with chosen `ticks`, Mazerats, ghosts and `mazeratsFired`.

type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type Face = ReturnType<typeof faces.faceAt>;

const BLINK = 7;
const MOUTH = 9;
const SHORTEST = 120;
const LONGEST = 300;

const GAME = createGame(1, "A1");

function mazerat(id: number): Mazerat {
  return { x: 40 + (id % 50), y: 30, dx: 1, dy: 0, turn: 1, wait: 5, id };
}

function ghost(id: number): Ghost {
  return {
    x: 60 + (id % 50),
    y: 90,
    dx: -1,
    dy: 0,
    turn: 1,
    straight: false,
    wait: 3,
    id,
  };
}

interface Tick {
  readonly mazerats?: readonly number[];
  readonly ghosts?: readonly number[];
  readonly fired?: readonly number[];
}

// The state after tick `ticks` with the Mazerats and ghosts of those identities, and the
// Mazerats whose shot appeared on it; `from` gives the rest of the game's state.
function stateAt(ticks: number, tick: Tick, from: GameState = GAME): GameState {
  return {
    ...from,
    ticks,
    mazerats: (tick.mazerats ?? []).map(mazerat),
    ghosts: (tick.ghosts ?? []).map(ghost),
    mazeratsFired: [...(tick.fired ?? [])],
  } as GameState;
}

// What a watched figure's face was after each tick from `first` on: its eyes shut, its mouth
// open, as 1 or 0, by tick - first.
interface Seen {
  readonly first: number;
  readonly shut: Uint8Array;
  readonly mouth: Uint8Array;
}

function faceAtTick(seen: Seen | undefined, t: number): Face {
  if (seen === undefined) return { eyesShut: false, mouthOpen: false };
  return {
    eyesShut: seen.shut[t - seen.first] === 1,
    mouthOpen: seen.mouth[t - seen.first] === 1,
  };
}

// Steps `start` through the ticks `first` to `last`, `tick(t)` giving each tick's figures, and
// returns the faces and each watched identity's face after each tick. `from` gives the rest of
// the game's state.
function play(
  start: ReturnType<typeof faces.newFaces>,
  first: number,
  last: number,
  tick: (t: number) => Tick,
  watch: readonly number[],
  from: GameState = GAME,
): { faces: ReturnType<typeof faces.newFaces>; seen: Map<number, Seen> } {
  let now = start;
  const length = last - first + 1;
  const seen = new Map<number, Seen>(
    watch.map((id) => [
      id,
      { first, shut: new Uint8Array(length), mouth: new Uint8Array(length) },
    ]),
  );
  for (let t = first; t <= last; t++) {
    now = faces.stepFaces(now, stateAt(t, tick(t), from));
    for (const [id, record] of seen) {
      const face = faces.faceOf(now, id);
      record.shut[t - first] = face.eyesShut ? 1 : 0;
      record.mouth[t - first] = face.mouthOpen ? 1 : 0;
    }
  }
  return { faces: now, seen };
}

// The blinks in `seen`: each [first tick, last tick] its eyes were shut.
function blinksOf(seen: Seen | undefined): [number, number][] {
  if (seen === undefined) return [];
  const blinks: [number, number][] = [];
  let start: number | undefined;
  seen.shut.forEach((shut, i) => {
    const t = seen.first + i;
    if (shut === 1 && start === undefined) start = t;
    if (shut === 0 && start !== undefined) {
      blinks.push([start, t - 1]);
      start = undefined;
    }
  });
  if (start !== undefined) {
    blinks.push([start, seen.first + seen.shut.length - 1]);
  }
  return blinks;
}

// The ticks on which the mouth in `seen` is open.
function mouthOpenOn(seen: Seen | undefined): number[] {
  if (seen === undefined) return [];
  const open: number[] = [];
  seen.mouth.forEach((m, i) => {
    if (m === 1) open.push(seen.first + i);
  });
  return open;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

describe("3D-6 Figures: Blinking and mouth, the face from the ticks since it appeared (faceAt)", () => {
  const INTERVALS = [150, 200, 130, 250];

  it.each([
    [0, false],
    [1, false],
    [149, false],
    [150, true],
    [153, true],
    [156, true],
    [157, false],
    [356, false],
    [357, true],
    [363, true],
    [364, false],
    [493, false],
    [494, true],
    [500, true],
    [501, false],
  ])(
    "with intervals 150, 200, 130, ..., %s ticks after it appeared its eyes are shut: %s",
    (ticks, shut) => {
      expect(faces.faceAt(ticks, [], INTERVALS).eyesShut).toBe(shut);
    },
  );

  it("each blink lasts 7 ticks, and the next begins its interval after the tick it ended on", () => {
    const shut = range(0, 1200).filter(
      (t) => faces.faceAt(t, [], INTERVALS).eyesShut,
    );
    // 150 to 156; then 157 + 200 = 357 to 363; then 364 + 130 = 494 to 500; then 501 + 250 = 751.
    expect(shut).toEqual([
      ...range(150, 156),
      ...range(357, 363),
      ...range(494, 500),
      ...range(751, 757),
    ]);
  });

  it("with the shortest and longest intervals, 120 and 300", () => {
    const intervals = [SHORTEST, LONGEST, SHORTEST, LONGEST];
    const shut = range(0, 900).filter(
      (t) => faces.faceAt(t, [], intervals).eyesShut,
    );
    // 120 to 126; 127 + 300 = 427 to 433; 434 + 120 = 554 to 560; 561 + 300 = 861 to 867.
    expect(shut).toEqual([
      ...range(120, 126),
      ...range(427, 433),
      ...range(554, 560),
      ...range(861, 867),
    ]);
  });

  it("its mouth stays shut with no shots", () => {
    for (const t of range(0, 1000)) {
      expect(faces.faceAt(t, [], INTERVALS).mouthOpen, `tick ${t}`).toBe(false);
    }
  });

  it("a shot that appeared 40 ticks after it opens its mouth for 9 ticks from that tick", () => {
    const open = range(0, 200).filter(
      (t) => faces.faceAt(t, [40], INTERVALS).mouthOpen,
    );
    expect(open).toEqual(range(40, 48));
  });

  it("a shot on the tick it appeared opens its mouth from that tick", () => {
    const open = range(0, 50).filter(
      (t) => faces.faceAt(t, [0], INTERVALS).mouthOpen,
    );
    expect(open).toEqual(range(0, 8));
  });

  it("a shot while its mouth is open restarts the 9 ticks", () => {
    const open = range(0, 200).filter(
      (t) => faces.faceAt(t, [40, 45], INTERVALS).mouthOpen,
    );
    expect(open).toEqual(range(40, 53));
    const last = range(0, 200).filter(
      (t) => faces.faceAt(t, [40, 48], INTERVALS).mouthOpen,
    );
    expect(last).toEqual(range(40, 56));
  });

  it("a shot the tick after the mouth shut opens it again, with one tick shut between", () => {
    const open = range(0, 200).filter(
      (t) => faces.faceAt(t, [40, 50], INTERVALS).mouthOpen,
    );
    expect(open).toEqual([...range(40, 48), ...range(50, 58)]);
  });

  it("a shot that has not yet appeared does not open it", () => {
    expect(faces.faceAt(39, [40], INTERVALS).mouthOpen).toBe(false);
    expect(faces.faceAt(5, [40, 90], INTERVALS).mouthOpen).toBe(false);
  });

  it("blinking and the mouth go on their own: shut eyes and an open mouth on the same tick", () => {
    expect(faces.faceAt(152, [150], INTERVALS)).toEqual({
      eyesShut: true,
      mouthOpen: true,
    });
    expect(faces.faceAt(158, [150], INTERVALS)).toEqual({
      eyesShut: false,
      mouthOpen: true,
    });
    expect(faces.faceAt(159, [150], INTERVALS)).toEqual({
      eyesShut: false,
      mouthOpen: false,
    });
  });

  it("is pure: the same arguments give the same face, whatever was asked before", () => {
    const first = range(0, 600).map((t) =>
      faces.faceAt(t, [40, 300], INTERVALS),
    );
    const again = range(0, 600)
      .reverse()
      .map((t) => faces.faceAt(t, [40, 300], INTERVALS))
      .reverse();
    expect(again).toEqual(first);
  });
});

describe("3D-6 Figures: Blinking and mouth, each figure blinks for 7 ticks, a random 120 to 300 ticks after it appeared or its previous blink ended", () => {
  // 240 Mazerats appear on tick 1 and 60 ghosts on tick 700; all are watched until tick 3200.
  const MAZERATS = range(0, 239);
  const GHOSTS = range(240, 299);
  const LAST = 3_200;
  let cached:
    | {
        intervals: number[];
        lengths: number[];
        firsts: number[];
        seen: Map<number, Seen>;
      }
    | undefined;
  // Played once, when the first test here needs it.
  const result = () => {
    if (cached !== undefined) return cached;
    const { seen } = play(
      faces.newFaces(20_261_225),
      1,
      LAST,
      (t) => ({ mazerats: MAZERATS, ghosts: t >= 700 ? GHOSTS : [] }),
      [...MAZERATS, ...GHOSTS],
    );
    const appeared = (id: number) => (id < 240 ? 1 : 700);
    const intervals: number[] = [];
    const lengths: number[] = [];
    const firsts: number[] = [];
    for (const [id, record] of seen) {
      const blinks = blinksOf(record);
      blinks.forEach(([from, to], i) => {
        if (to < LAST) lengths.push(to - from + 1);
        if (i === 0) {
          firsts.push(from - appeared(id));
          intervals.push(from - appeared(id));
        } else {
          intervals.push(from - (blinks[i - 1][1] + 1));
        }
      });
    }
    cached = { intervals, lengths, firsts, seen };
    return cached;
  };

  it("every blink lasts 7 ticks", () => {
    expect(result().lengths.length).toBeGreaterThan(1000);
    expect([...new Set(result().lengths)]).toEqual([BLINK]);
  });

  it("each figure's eyes are open on the tick it appears, and its first blink begins 120 to 300 ticks after it", () => {
    expect(result().firsts).toHaveLength(300);
    for (const first of result().firsts) {
      expect(first).toBeGreaterThanOrEqual(SHORTEST);
      expect(first).toBeLessThanOrEqual(LONGEST);
    }
  });

  it("a ghost blinks as a Mazerat does, from when it appears", () => {
    for (const id of GHOSTS) {
      const record = result().seen.get(id);
      const blinks = blinksOf(record);
      expect(blinks.length, `ghost ${id}: blinks`).toBeGreaterThan(5);
      expect(
        blinks[0][0] - 700,
        `ghost ${id}: its first blink`,
      ).toBeGreaterThanOrEqual(SHORTEST);
      // Not shut before it appeared, as nothing is held for it.
      for (const t of range(1, 699)) {
        expect(
          faceAtTick(record, t).eyesShut,
          `ghost ${id} before it appeared`,
        ).toBe(false);
      }
    }
  });

  it("every interval is a whole number of ticks from 120 to 300, both included, drawn uniformly", () => {
    const { intervals } = result();
    expect(intervals.length).toBeGreaterThan(3_000);
    for (const k of intervals) {
      expect(Number.isInteger(k)).toBe(true);
      expect(k).toBeGreaterThanOrEqual(SHORTEST);
      expect(k).toBeLessThanOrEqual(LONGEST);
    }
    // Inclusive: with over 3,000 draws of 181 values, each end turns up.
    expect(intervals).toContain(SHORTEST);
    expect(intervals).toContain(LONGEST);
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    expect(mean).toBeGreaterThan(205);
    expect(mean).toBeLessThan(215);
    // Each tenth of the range gets its share, within a third of it.
    const tenths = new Array<number>(10).fill(0);
    for (const k of intervals) {
      tenths[Math.min(9, Math.floor(((k - SHORTEST) / 181) * 10))]++;
    }
    for (const count of tenths) {
      expect(count).toBeGreaterThan((intervals.length / 10) * (2 / 3));
      expect(count).toBeLessThan((intervals.length / 10) * (4 / 3));
    }
  });

  it("figures do not blink together: their first blinks begin on many different ticks", () => {
    expect(new Set(result().firsts).size).toBeGreaterThan(100);
  });
});

describe("3D-6 Figures: Blinking and mouth, only ticks that run count", () => {
  const IDS = range(0, 39);
  const figures = (): Tick => ({ mazerats: IDS });

  it("a state given again with no tick run, as on paused frames, changes nothing", () => {
    const plain = play(faces.newFaces(7), 1, 1_200, figures, IDS).seen;
    let now = faces.newFaces(7);
    const paused = new Map<number, Seen>(
      IDS.map((id) => [
        id,
        { first: 1, shut: new Uint8Array(1_200), mouth: new Uint8Array(1_200) },
      ]),
    );
    for (let t = 1; t <= 1_200; t++) {
      const state = stateAt(t, figures());
      now = faces.stepFaces(now, state);
      // Paused for 600 frames at tick 100 and at tick 640, in the middle of blinks or not.
      if (t === 100 || t === 640) {
        for (let frame = 0; frame < 600; frame++) {
          now = faces.stepFaces(now, state);
        }
      }
      for (const [id, record] of paused) {
        record.shut[t - 1] = faces.faceOf(now, id).eyesShut ? 1 : 0;
      }
    }
    for (const id of IDS) {
      const blinks = blinksOf(plain.get(id));
      expect(blinks.length, `guard: Mazerat ${id} blinks`).toBeGreaterThan(2);
      expect(blinksOf(paused.get(id)), `Mazerat ${id}`).toEqual(blinks);
    }
  });

  it("a mouth opened by a shot stays open over a pause and shuts 9 ticks after the shot's tick", () => {
    let now = faces.newFaces(7);
    for (let t = 1; t <= 60; t++) {
      now = faces.stepFaces(
        now,
        stateAt(t, { mazerats: [3], fired: t === 50 ? [3] : [] }),
      );
    }
    // 10 ticks have run since tick 50: shut.
    expect(faces.faceOf(now, 3).mouthOpen).toBe(false);
    now = faces.newFaces(7);
    const open: number[] = [];
    for (let t = 1; t <= 60; t++) {
      const state = stateAt(t, { mazerats: [3], fired: t === 50 ? [3] : [] });
      now = faces.stepFaces(now, state);
      if (t === 52) {
        for (let frame = 0; frame < 500; frame++)
          now = faces.stepFaces(now, state);
      }
      if (faces.faceOf(now, 3).mouthOpen) open.push(t);
    }
    expect(open).toEqual(range(50, 50 + MOUTH - 1));
  });
});

describe("3D-6 Figures: Blinking and mouth, the blinks' random draws are not from the game's PRNG", () => {
  const IDS = range(0, 29);
  const figures = (): Tick => ({ mazerats: IDS });

  function blinks(seed: number, from: GameState): [number, number][][] {
    const { seen } = play(faces.newFaces(seed), 1, 1_500, figures, IDS, from);
    return IDS.map((id) => blinksOf(seen.get(id)));
  }

  it("the same seed gives the same blinks, whatever the game's PRNG holds", () => {
    const one = blinks(99, createGame(1, "A1"));
    expect(blinks(99, createGame(2, "A1"))).toEqual(one);
    expect(
      blinks(99, { ...createGame(1, "A1"), rng: createGame(77, "Z9").rng }),
    ).toEqual(one);
  });

  it("another seed gives other blinks", () => {
    expect(blinks(100, GAME)).not.toEqual(blinks(99, GAME));
  });

  it("stepping the faces leaves the game's state, its PRNG included, as it was", () => {
    const state = stateAt(10, { mazerats: [1, 2], ghosts: [5], fired: [2] });
    const copy = structuredClone(state);
    let now = faces.newFaces(3);
    for (let i = 0; i < 5; i++) now = faces.stepFaces(now, state);
    faces.faceOf(now, 1);
    expect(state).toEqual(copy);
  });
});

describe("3D-6 Figures: Blinking and mouth, the mouth opens for 9 ticks from the tick its shot appeared", () => {
  it("open in the frames after that tick and the next 8, shut before and after", () => {
    const { seen } = play(
      faces.newFaces(5),
      1,
      120,
      (t) => ({ mazerats: [4, 5], fired: t === 50 ? [4] : [] }),
      [4, 5],
    );
    expect(mouthOpenOn(seen.get(4))).toEqual(range(50, 58));
    // The other Mazerat did not fire.
    expect(mouthOpenOn(seen.get(5))).toEqual([]);
  });

  it("a shot while it is open restarts the 9 ticks", () => {
    const { seen } = play(
      faces.newFaces(5),
      1,
      120,
      (t) => ({ mazerats: [4], fired: t === 50 || t === 55 ? [4] : [] }),
      [4],
    );
    expect(mouthOpenOn(seen.get(4))).toEqual(range(50, 63));
  });

  it("each Mazerat whose shot appeared on a tick opens its own mouth", () => {
    const { seen } = play(
      faces.newFaces(5),
      1,
      120,
      (t) => ({
        mazerats: [1, 2, 3],
        fired: t === 30 ? [1, 3] : t === 70 ? [2] : [],
      }),
      [1, 2, 3],
    );
    expect(mouthOpenOn(seen.get(1))).toEqual(range(30, 38));
    expect(mouthOpenOn(seen.get(2))).toEqual(range(70, 78));
    expect(mouthOpenOn(seen.get(3))).toEqual(range(30, 38));
  });

  it("a shot on the tick a Mazerat appears opens its mouth from that tick", () => {
    const { seen } = play(
      faces.newFaces(5),
      1,
      40,
      (t) => (t < 20 ? {} : { mazerats: [8], fired: t === 20 ? [8] : [] }),
      [8],
    );
    expect(mouthOpenOn(seen.get(8))).toEqual(range(20, 28));
  });

  it("the shot's tick is the tick of the state that lists it: a shot on tick 49 shuts the mouth on tick 58", () => {
    let now = faces.newFaces(5);
    for (let t = 1; t <= 60; t++) {
      now = faces.stepFaces(
        now,
        stateAt(t, { mazerats: [4], fired: t === 49 ? [4] : [] }),
      );
      if (t === 57) expect(faces.faceOf(now, 4).mouthOpen).toBe(true);
      if (t === 58) expect(faces.faceOf(now, 4).mouthOpen).toBe(false);
    }
  });
});

describe("3D-6 Figures: Ghost, its mouth never opens", () => {
  it("a ghost left by a Mazerat that had just fired has its mouth shut, and blinks from when it appears", () => {
    // Mazerat 4 fires on tick 18; on tick 20 it is hit on its spear half and ghost 7 appears.
    const { seen } = play(
      faces.newFaces(11),
      1,
      700,
      (t) =>
        t < 20
          ? { mazerats: [4], fired: t === 18 ? [4] : [] }
          : { ghosts: [7] },
      [4, 7],
    );
    const mazeratSeen = seen.get(4);
    const ghostSeen = seen.get(7);
    expect(mouthOpenOn(mazeratSeen).filter((t) => t < 20)).toEqual([18, 19]);
    expect(mouthOpenOn(ghostSeen)).toEqual([]);
    const blinks = blinksOf(ghostSeen);
    expect(blinks.length).toBeGreaterThan(0);
    expect(blinks[0][0] - 20).toBeGreaterThanOrEqual(SHORTEST);
    expect(blinks[0][0] - 20).toBeLessThanOrEqual(LONGEST);
  });

  it("ghosts' mouths stay shut over a long game", () => {
    const GHOSTS = range(100, 119);
    const { seen } = play(
      faces.newFaces(12),
      1,
      2_000,
      () => ({ mazerats: [1, 2], ghosts: GHOSTS, fired: [1, 2] }),
      GHOSTS,
    );
    for (const id of GHOSTS) {
      expect(mouthOpenOn(seen.get(id)), `ghost ${id}`).toEqual([]);
    }
  });
});

// Spec 3D-6: a blink's interval comes from the blinks' generator, which all figures share, so
// which draw a figure gets can depend on the others. What is settled for a figure at tick r is its
// blinks begun by then and the next one, whose interval was drawn by the time the blink before it
// ended (or the figure appeared).
function settled(blinks: [number, number][], r: number): [number, number][] {
  const next = blinks.findIndex(([from]) => from > r);
  return next < 0 ? blinks : blinks.slice(0, next + 1);
}

// A tick after `after` in the middle of one of `id`'s blinks in `seen`, and not the tick after any
// watched figure's blink ended, when that figure's next interval may be drawn.
function changeTick(
  seen: Map<number, Seen>,
  id: number,
  after: number,
): number {
  const ends = new Set(
    [...seen.values()].flatMap((record) =>
      blinksOf(record).map(([, to]) => to + 1),
    ),
  );
  const found = blinksOf(seen.get(id))
    .map(([from]) => from + 3)
    .find((r) => r > after && !ends.has(r));
  expect(
    found,
    `guard: a blink of ${id} to change the figures in`,
  ).toBeDefined();
  return found ?? after;
}

describe("3D-6 Figures: Blinking and mouth, kept by identity when an earlier Mazerat is removed", () => {
  const ALL = [1, 2, 3];
  const LATER = [2, 3];

  it("a later Mazerat goes on with its blink, and begins its next one on time, when an earlier one goes", () => {
    const kept = play(
      faces.newFaces(21),
      1,
      2_000,
      () => ({ mazerats: ALL }),
      ALL,
    ).seen;
    // In the middle of one of Mazerat 2's blinks.
    const r = changeTick(kept, 2, 250);
    const removed = play(
      faces.newFaces(21),
      1,
      2_000,
      (t) => ({ mazerats: t < r ? ALL : LATER }),
      LATER,
    ).seen;
    for (const id of LATER) {
      expect(
        settled(blinksOf(removed.get(id)), r),
        `Mazerat ${id}, Mazerat 1 gone from tick ${r}`,
      ).toEqual(settled(blinksOf(kept.get(id)), r));
    }
    expect(faceAtTick(removed.get(2), r).eyesShut, "guard: mid-blink").toBe(
      true,
    );
  });

  it("a later Mazerat's open mouth stays open, and shuts on time, when an earlier one goes", () => {
    const { seen } = play(
      faces.newFaces(21),
      1,
      80,
      (t) => ({
        mazerats: t < 32 ? ALL : LATER,
        fired: t === 30 ? [1, 2] : [],
      }),
      [1, 2],
    );
    expect(mouthOpenOn(seen.get(2))).toEqual(range(30, 38));
    // The Mazerat that is gone loses its face: shut from the tick it went.
    expect(mouthOpenOn(seen.get(1))).toEqual([30, 31]);
  });

  it("a figure that is gone loses its face, even in the middle of a blink", () => {
    // Find a tick in Mazerat 1's first blink, then remove it on that tick.
    const { seen } = play(
      faces.newFaces(21),
      1,
      400,
      () => ({ mazerats: ALL }),
      [1],
    );
    const [[from]] = blinksOf(seen.get(1));
    let now = faces.newFaces(21);
    for (let t = 1; t <= from + 2; t++) {
      now = faces.stepFaces(
        now,
        stateAt(t, { mazerats: t < from + 2 ? ALL : LATER }),
      );
    }
    expect(faces.faceOf(now, 1)).toEqual({ eyesShut: false, mouthOpen: false });
  });

  it("figures are matched by identity, not by their place in the state's lists", () => {
    const IDS = [5, 6, 7];
    const plain = play(
      faces.newFaces(31),
      1,
      1_500,
      () => ({ mazerats: IDS }),
      IDS,
    ).seen;
    // In the middle of one of Mazerat 6's blinks, the list turns round, and then back and forth.
    const r = changeTick(plain, 6, 250);
    const turned = play(
      faces.newFaces(31),
      1,
      1_500,
      (t) => ({ mazerats: t < r || t % 2 === 0 ? IDS : [...IDS].reverse() }),
      IDS,
    ).seen;
    for (const id of IDS) {
      expect(
        settled(blinksOf(turned.get(id)), r),
        `Mazerat ${id}, the list turned on tick ${r}`,
      ).toEqual(settled(blinksOf(plain.get(id)), r));
    }
  });
});

describe("3D-6 Figures: Blinking and mouth, the faces are dropped when a new game or campaign level starts", () => {
  it("a new game's faces hold nothing: an unknown identity has its eyes open and its mouth shut", () => {
    for (const seed of [0, 1, 2 ** 31]) {
      const fresh = faces.newFaces(seed);
      for (const id of [0, 1, 5, 1_000]) {
        expect(faces.faceOf(fresh, id)).toEqual({
          eyesShut: false,
          mouthOpen: false,
        });
      }
    }
  });

  it("a new game's Mazerat with an identity of the game before starts fresh, whatever happened to that one", () => {
    // The new game, or campaign level: its ticks start again, and its first Mazerat is 0 again.
    const level = createGame(5, "B1", 1_234);
    const next = (start: ReturnType<typeof faces.newFaces>) =>
      play(start, 1, 900, (t) => ({ mazerats: t >= 3 ? [0] : [] }), [0], level)
        .seen;
    // The same new game with no game played before it.
    const pristine = next(faces.newFaces(41));
    // The game before: Mazerat 0 fired on its last tick.
    const before = play(
      faces.newFaces(41),
      1,
      400,
      (t) => ({ mazerats: [0], fired: t === 400 ? [0] : [] }),
      [0],
    );
    expect(faces.faceOf(before.faces, 0).mouthOpen, "guard").toBe(true);
    const after = next(faces.newFaces(41));
    expect(faceAtTick(after.get(0), 3)).toEqual({
      eyesShut: false,
      mouthOpen: false,
    });
    expect(mouthOpenOn(after.get(0))).toEqual([]);
    const blinks = blinksOf(after.get(0));
    expect(blinks[0][0] - 3).toBeGreaterThanOrEqual(SHORTEST);
    expect(blinks).toEqual(blinksOf(pristine.get(0)));
  });
});
