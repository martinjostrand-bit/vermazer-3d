import { describe, expect, it } from "vitest";
import { createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as hud from "../../src/render/hud";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-7 (HUD, Death flash), 3 (HUD), 2.11 (Score), 1.1, 3D-11 (Tests) and 3D-12.1 WP 16: the
// HUD's text and the death flash come from pure functions in `src/render/hud.ts`, so that they
// can be unit-tested. The drawing itself is checked in the play check (6.4).
//
// - `hudText(state, level?)` is the HUD's one status line for the game state `state`: the score,
//   the lives, the skill level, the nests left and the enemies left (Mazerats and ghosts), in that
//   order (3, HUD). `level` is the campaign level's number, 1 to 78, in a campaign (2.11), and
//   undefined outside one; in a campaign the skill level is followed by the level's number and
//   the number of levels, as in "C5 8/78". The labels are free, except that the nests are named
//   so (1.1: "Nests", not hives); numbers are plain digits.
// - `flashAngle(state)` is the angle a of the death flash, in degrees, for the last death kept
//   in `state.death` (see tests/unit/death-cause.test.ts), or undefined when there is none: the
//   direction from the Vermazer's centre (x + 2, y + 2) to the killer's footprint centre, by
//   the shortest wrapped offset, or for a wall the death's `direction`, relative to the
//   Vermazer's heading in `state`: 0 ahead, positive clockwise (as headings are, 3D-3). The page
//   reads it from the state after the tick the Vermazer died on, where the core keeps the
//   Vermazer where it died, turned by that tick's turn. Any angle equal to a modulo 360 will do.
// - `flashBand(angle, width, height)` is the band's rectangle `{ x, y, width, height }` in CSS
//   pixels from the screen's top-left corner, x right and y down, on a screen `width` x `height`
//   pixels, for the angle a: centred where a ray from the screen's centre at angle a (0 straight
//   up, clockwise) meets the screen's edge, 25% of that edge's length long and 24 px deep, in
//   from that edge, and shifted along its edge to stay on it rather than wrap round a corner.
// - `flashOpacity(ms)` is its opacity `ms` milliseconds of frame time after it began: falling
//   linearly from 0.8 at 0 to 0 at 600 ms, and 0 from then on.

type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type Death = NonNullable<GameState["death"]>;
type Axis = -1 | 0 | 1;

const PLACES = 9;
const W = 256; // the maze's size, 2.10
const H = 240;
const NEVER = 1_000_000;

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

const OPEN: Grid = createGrid(W, H, () => "open");

// A new game's state with the Vermazer at `at` (top-left corner) facing `heading`, in the open
// maze, with no nests and nothing else.
function game(at: Point, heading: number, skill = "A1"): GameState {
  const base = createGame(1, skill);
  return {
    ...base,
    maze: OPEN,
    vermazer: { ...base.vermazer, x: at.x, y: at.y, heading },
    nests: [],
    mazerats: [],
    ghosts: [],
    shots: [],
    mazeratShots: [],
    respawn: 0,
  };
}

// The same, out of play after a death `death`.
function after(
  at: Point,
  heading: number,
  death: Death,
  maze: Grid = OPEN,
): GameState {
  return { ...game(at, heading), maze, respawn: 120, lives: 4, death };
}

// How far apart two angles are, in degrees, the short way round.
function angleOff(a: number, b: number): number {
  const d = mod(a - b, 360);
  return Math.min(d, 360 - d);
}

function expectAngle(actual: number | undefined, expected: number): void {
  expect(actual, "an angle").toBeTypeOf("number");
  if (actual === undefined) return;
  expect(
    angleOff(actual, expected),
    `angle ${actual}, expected ${expected} (mod 360)`,
  ).toBeCloseTo(0, PLACES);
}

// The angle, in degrees clockwise from east on the map, of the offset (dx, dy).
function bearing(dx: number, dy: number): number {
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

// --- The PRNG ------------------------------------------------------------------------------

function rngIn(...ranges: (readonly [number, number])[]): Rng {
  for (let seed = 0; seed < 10_000_000; seed++) {
    let rng = createRng(seed);
    const start = rng;
    const fits = ranges.every(([from, to]) => {
      let v: number;
      [v, rng] = nextFloat(rng);
      return v >= from && v < to;
    });
    if (fits) return start;
  }
  throw new Error(`No PRNG state for ${JSON.stringify(ranges)}`);
}

function mazerat(x: number, y: number, dx: Axis, dy: Axis): Mazerat {
  return { x, y, dx, dy, turn: 1, wait: NEVER, id: 1 };
}

function ghost(x: number, y: number, dx: Axis, dy: Axis): Ghost {
  return { x, y, dx, dy, turn: 1, straight: false, wait: 0, id: 2 };
}

// ===========================================================================================

describe("3D-7 HUD: the status line of 3 (HUD)", () => {
  // The values, as whole words, in this order in `text`.
  function expectInOrder(text: string, values: readonly string[]): void {
    const escaped = values.map((v) =>
      v.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"),
    );
    const pattern = new RegExp(
      escaped.map((v) => `(?<![\\w/])${v}(?![\\w/])`).join("[^]*?"),
    );
    expect(text, `"${text}" shows ${values.join(", ")} in this order`).toMatch(
      pattern,
    );
  }

  function withFigures(
    state: GameState,
    mazerats: number,
    ghosts: number,
    nests: number,
  ): GameState {
    const nest = createGame(1, "A9").nests[0];
    return {
      ...state,
      nests: Array.from({ length: nests }, (_, i) => ({
        ...nest,
        x: 20 + 8 * i,
        y: 20,
      })),
      mazerats: Array.from({ length: mazerats }, (_, i) =>
        mazerat(20 + 6 * i, 60, 1, 0),
      ),
      ghosts: Array.from({ length: ghosts }, (_, i) =>
        ghost(20 + 4 * i, 100, 1, 0),
      ),
    };
  }

  it("shows the score, lives, skill level, nests left and enemies left, in that order", () => {
    const state = {
      ...withFigures(game({ x: 100, y: 80 }, 0, "C5"), 6, 3, 4),
      score: 950,
      lives: 2,
    };
    expectInOrder(hud.hudText(state), ["950", "2", "C5", "4", "9"]);
  });

  it("for a new game: score 0, the digit's lives, its skill level and nests, and no enemies", () => {
    // Spec 2.6: M5 has 5 lives and 5 nests; a new game has no Mazerats yet.
    const state = createGame(7, "M5");
    expect(state.nests.length, "guard: 5 nests").toBe(5);
    expectInOrder(hud.hudText(state), ["0", "5", "M5", "5", "0"]);
  });

  it("counts the ghosts among the enemies left", () => {
    const state = {
      ...withFigures(game({ x: 100, y: 80 }, 0, "Z9"), 0, 7, 1),
      score: 30,
      lives: 1,
    };
    expectInOrder(hud.hudText(state), ["30", "1", "Z9", "1", "7"]);
  });

  it("changes with the game: more score, fewer lives, fewer nests", () => {
    const base = withFigures(game({ x: 100, y: 80 }, 0, "B3"), 2, 0, 3);
    expectInOrder(hud.hudText({ ...base, score: 120, lives: 5 }), [
      "120",
      "5",
      "B3",
      "3",
      "2",
    ]);
    const later = withFigures(base, 11, 0, 1);
    expectInOrder(hud.hudText({ ...later, score: 480, lives: 3 }), [
      "480",
      "3",
      "B3",
      "1",
      "11",
    ]);
  });

  it("names the nests as nests (1.1), and no hive or snipe", () => {
    const text = hud.hudText(createGame(3, "A1"));
    expect(text).toMatch(/nests/i);
    expect(text).not.toMatch(/hive|snipe/i);
  });

  it("is one line", () => {
    expect(hud.hudText(createGame(3, "A1"))).not.toMatch(/[\n\r]/);
    expect(hud.hudText(createGame(3, "C5"), 8)).not.toMatch(/[\n\r]/);
  });

  it.each([
    ["C5", 8, "C5 8/78"],
    ["A1", 1, "A1 1/78"],
    ["A5", 2, "A5 2/78"],
    ["Z9", 78, "Z9 78/78"],
  ] as const)(
    "in a campaign, the skill level %s at level %d is followed by the level's number of 78: %s",
    (skill, level, shown) => {
      const state = { ...createGame(5, skill), score: 1234, lives: 3 };
      const text = hud.hudText(state, level);
      expect(text).toContain(shown);
      expectInOrder(text, [
        "1234",
        "3",
        shown,
        String(state.nests.length),
        "0",
      ]);
    },
  );

  it("outside a campaign, the skill level stands alone", () => {
    const text = hud.hudText(createGame(5, "C5"));
    expect(text).toMatch(/(?<![\w/])C5(?![\w/])/);
    expect(text).not.toMatch(/\/\s*78/);
  });
});

describe("3D-7 Death flash: Direction, from the Vermazer's centre to the killer's centre", () => {
  // The Vermazer at (100, 80), its centre (102, 82).
  const AT = { x: 100, y: 80 };
  const C = { x: 102, y: 82 };

  it("is undefined while no death is kept", () => {
    expect(hud.flashAngle(createGame(3, "A1"))).toBeUndefined();
    expect(hud.flashAngle(game(AT, 90))).toBeUndefined();
  });

  it.each([
    ["ahead", 0, "shot", 10, 0, 0],
    ["to the right", 0, "mazerat", 0, 10, 90],
    ["behind", 0, "ghost", -10, 0, 180],
    ["to the left", 0, "shot", 0, -10, 270],
    ["ahead and to the right", 0, "mazerat", 10, 10, 45],
    ["ahead, facing south", 90, "shot", 0, 10, 0],
    ["east, facing south: to the left", 90, "ghost", 10, 0, 270],
    ["up-left, facing 225: ahead", 225, "mazerat", -10, -10, 0],
    ["east, facing 30", 30, "shot", 10, 0, 330],
    ["south-west, facing 300", 300, "ghost", -3, 3, 135 - 300],
    ["at (4, -7), facing 10", 10, "shot", 4, -7, bearing(4, -7) - 10],
  ] as const)(
    "a killer %s (heading %d, a %s at offset (%d, %d)) gives the angle %d",
    (_, heading, cause, dx, dy, angle) => {
      const state = after(AT, heading, {
        cause,
        centre: { x: C.x + dx, y: C.y + dy },
      });
      expectAngle(hud.flashAngle(state), angle);
    },
  );

  it("takes the shortest wrapped offset across the maze's edges", () => {
    // The Vermazer at x 250, its centre at 252; a killer centred at x 2 is 6 cells east.
    expectAngle(
      hud.flashAngle(
        after({ x: 250, y: 80 }, 0, {
          cause: "mazerat",
          centre: { x: 2, y: 82 },
        }),
      ),
      0,
    );
    // And one centred at x 250 seen from a Vermazer at x 2 (centre 4) is 10 cells west.
    expectAngle(
      hud.flashAngle(
        after({ x: 2, y: 80 }, 0, {
          cause: "shot",
          centre: { x: 250, y: 82 },
        }),
      ),
      180,
    );
    // The Vermazer at y 236, its centre at 238; a killer centred at y 2 is 4 cells south.
    expectAngle(
      hud.flashAngle(
        after({ x: 100, y: 236 }, 0, {
          cause: "ghost",
          centre: { x: 102, y: 2 },
        }),
      ),
      90,
    );
    // Diagonally across the corner of the maze: 3 cells east and 3 north.
    expectAngle(
      hud.flashAngle(
        after({ x: 252, y: 0 }, 0, {
          cause: "shot",
          centre: { x: 1, y: 239 },
        }),
      ),
      315,
    );
  });

  it.each([
    ["east, facing 0", 0, { x: 1, y: 0 }, 0],
    ["west, facing 0", 0, { x: -1, y: 0 }, 180],
    ["south, facing 0", 0, { x: 0, y: 1 }, 90],
    ["north, facing 0", 0, { x: 0, y: -1 }, 270],
    ["east, facing 30", 30, { x: 1, y: 0 }, 330],
    ["south, facing 60", 60, { x: 0, y: 1 }, 30],
    ["north, facing 180", 180, { x: 0, y: -1 }, 90],
  ] as const)(
    "a wall touched moving %s gives the direction of the move on that axis",
    (_, heading, direction, angle) => {
      const state = after(AT, heading, { cause: "wall", direction });
      expectAngle(hud.flashAngle(state), angle);
    },
  );
});

describe("3D-7 Death flash: Direction, from the deaths of the game", () => {
  // The arenas of tests/unit/death-cause.test.ts: open fields, the Vermazer at (100, 80) facing
  // heading 0 in play, no nests.
  const SIZE = 240;
  const field = (wall: (p: Point) => boolean = () => false): Grid =>
    createGrid(SIZE, SIZE, (p) => (wall(p) ? "wall" : "open"));

  function arena(
    setup: Partial<
      Pick<
        GameState,
        "skill" | "maze" | "mazerats" | "ghosts" | "mazeratShots" | "rng"
      >
    > & {
      readonly vermazer?: Point & { readonly heading?: number };
    },
  ): GameState {
    const base = createGame(1, setup.skill ?? "A1");
    return {
      ...base,
      maze: setup.maze ?? field(),
      vermazer: {
        ...base.vermazer,
        heading: 0,
        ...(setup.vermazer ?? { x: 100, y: 80 }),
      },
      nests: [],
      mazerats: setup.mazerats ?? [],
      ghosts: setup.ghosts ?? [],
      shots: [],
      mazeratShots: setup.mazeratShots ?? [],
      rng: setup.rng ?? base.rng,
      respawn: 0,
    };
  }

  function angleAfter(state: GameState, input: InputState = NO_INPUT) {
    const next = step(state, input);
    expect(next.respawn, "guard: the Vermazer dies").toBeGreaterThan(0);
    return hud.flashAngle(next);
  }

  it("a Mazerat's shot coming from the east, the Vermazer facing east: ahead", () => {
    expectAngle(
      angleAfter(arena({ mazeratShots: [{ x: 104, y: 81, dx: -1, dy: 0 }] })),
      0,
    );
  });

  it("a Mazerat's shot coming from the east, the Vermazer facing south: to the left", () => {
    expectAngle(
      angleAfter(
        arena({
          vermazer: { x: 100, y: 80, heading: 90 },
          mazeratShots: [{ x: 104, y: 81, dx: -1, dy: 0 }],
        }),
      ),
      270,
    );
  });

  it("a Mazerat touched on the west, after a turn on that tick to face north: to the left", () => {
    // The Mazerat [97, 101) x [81, 83) overlaps the Vermazer: its centre (99, 82) is 3 cells west
    // of the Vermazer's (102, 82). The tick's turn, 270°, is made before the touch.
    expectAngle(
      angleAfter(arena({ mazerats: [mazerat(97, 81, 1, 0)] }), {
        ...NO_INPUT,
        turn: 270,
      }),
      270,
    );
  });

  it("a ghost bursting from the up-left: behind and to the left", () => {
    // The ghost at (98, 78), its centre (99, 79), 3 cells west and 3 north of the Vermazer's.
    const angle = angleAfter(
      arena({
        skill: "Z1",
        ghosts: [ghost(98, 78, 1, 1)],
        rng: rngIn([0, 1 / 32]),
      }),
    );
    expectAngle(angle, 225);
  });

  it("a deadly wall touched moving east while facing 30°: 30° to the left", () => {
    const angle = angleAfter(
      arena({
        skill: "M1",
        maze: field(({ x }) => x === 105),
        vermazer: { x: 100.9, y: 80, heading: 0 },
      }),
      { ...NO_INPUT, forward: 1, turn: 30 },
    );
    expectAngle(angle, 330);
  });

  it("the first cause on a tick with several: a Mazerat's shot from the north before a Mazerat on the east", () => {
    // The Mazerat [102, 106) x [81, 83) overlaps the Vermazer, its centre 2 cells east, and would
    // kill it after the move; but first, in the tick's first stage, the shot steps down from
    // (101, 78), sharing only an edge with the Vermazer, to (101, 79), overlapping it.
    const state = arena({
      mazerats: [mazerat(102, 81, -1, 0)],
      mazeratShots: [{ x: 101, y: 78, dx: 0, dy: 1 }],
    });
    const next = step(state, NO_INPUT);
    expect(next.respawn, "guard: the Vermazer dies").toBeGreaterThan(0);
    expect(next.mazeratShots, "guard: the shot hit").toEqual([]);
    // The shot's centre where it hit, (102, 80), is 2 cells north of the Vermazer's.
    expectAngle(hud.flashAngle(next), 270);
  });
});

describe("3D-7 Death flash: Place, where the ray at angle a meets the screen's edge", () => {
  const SW = 1280;
  const SH = 720;

  function expectBand(
    actual: { x: number; y: number; width: number; height: number },
    expected: { x: number; y: number; width: number; height: number },
  ): void {
    expect(actual.x, "x").toBeCloseTo(expected.x, 6);
    expect(actual.y, "y").toBeCloseTo(expected.y, 6);
    expect(actual.width, "width").toBeCloseTo(expected.width, 6);
    expect(actual.height, "height").toBeCloseTo(expected.height, 6);
  }

  it("angle 0: centred on the top edge, a quarter of its length long, 24 px deep", () => {
    expectBand(hud.flashBand(0, SW, SH), {
      x: 640 - 160,
      y: 0,
      width: 320,
      height: 24,
    });
  });

  it("angle 45: on the top edge where the ray meets it, 360 px right of the centre", () => {
    // From the centre (640, 360) the ray up and to the right at 45° meets the top edge at
    // x = 640 + 360 = 1000, before the right edge.
    expectBand(hud.flashBand(45, SW, SH), {
      x: 1000 - 160,
      y: 0,
      width: 320,
      height: 24,
    });
  });

  it("angle 90: centred on the right edge, a quarter of its height long", () => {
    expectBand(hud.flashBand(90, SW, SH), {
      x: SW - 24,
      y: 360 - 90,
      width: 24,
      height: 180,
    });
  });

  it("angle 180: centred on the bottom edge", () => {
    expectBand(hud.flashBand(180, SW, SH), {
      x: 640 - 160,
      y: SH - 24,
      width: 320,
      height: 24,
    });
  });

  it("angle 270: centred on the left edge", () => {
    expectBand(hud.flashBand(270, SW, SH), {
      x: 0,
      y: 360 - 90,
      width: 24,
      height: 180,
    });
  });

  it("angle 300: on the top edge near the top-left corner, shifted along the edge to stay on it", () => {
    // The ray up and to the left at 60° from straight up meets the top edge at
    // x = 640 - 360 · tan 60° ≈ 16.5, before the left edge; a band centred there would reach
    // past the corner, so it starts at the corner instead.
    const meets = 640 - 360 * Math.tan(Math.PI / 3);
    expect(meets, "guard: near the corner").toBeLessThan(160);
    expect(meets, "guard: on the top edge").toBeGreaterThan(0);
    expectBand(hud.flashBand(300, SW, SH), {
      x: 0,
      y: 0,
      width: 320,
      height: 24,
    });
  });

  it("the same angle given as -60 gives the same band as 300", () => {
    expectBand(hud.flashBand(-60, SW, SH), hud.flashBand(300, SW, SH));
    expectBand(hud.flashBand(405, SW, SH), hud.flashBand(45, SW, SH));
  });

  it("angle 120: on the bottom edge near the bottom-right corner, shifted to end at the corner", () => {
    // It meets the bottom edge at x = 640 + 360 · tan 60° ≈ 1263.5.
    expectBand(hud.flashBand(120, SW, SH), {
      x: SW - 320,
      y: SH - 24,
      width: 320,
      height: 24,
    });
  });

  it("angle 62: on the right edge near the top-right corner, shifted down to start at the corner", () => {
    // It meets the right edge at y = 360 - 640 · tan 28° ≈ 19.7, before the top edge.
    const meets = 360 - 640 * Math.tan((28 * Math.PI) / 180);
    expect(meets, "guard: on the right edge").toBeGreaterThan(0);
    expect(meets, "guard: near the corner").toBeLessThan(90);
    expectBand(hud.flashBand(62, SW, SH), {
      x: SW - 24,
      y: 0,
      width: 24,
      height: 180,
    });
  });

  it("angle 75: on the right edge, not shifted", () => {
    const meets = 360 - 640 * Math.tan((15 * Math.PI) / 180);
    expectBand(hud.flashBand(75, SW, SH), {
      x: SW - 24,
      y: meets - 90,
      width: 24,
      height: 180,
    });
  });

  it("on another screen size: a quarter of each edge's own length", () => {
    expectBand(hud.flashBand(0, 1000, 800), {
      x: 375,
      y: 0,
      width: 250,
      height: 24,
    });
    expectBand(hud.flashBand(90, 1000, 800), {
      x: 976,
      y: 300,
      width: 24,
      height: 200,
    });
  });

  it("always lies inside the screen along one edge, 24 px deep", () => {
    for (let angle = 0; angle < 360; angle += 7) {
      const band = hud.flashBand(angle, SW, SH);
      const what = `angle ${angle}`;
      expect(band.x, what).toBeGreaterThanOrEqual(-1e-9);
      expect(band.y, what).toBeGreaterThanOrEqual(-1e-9);
      expect(band.x + band.width, what).toBeLessThanOrEqual(SW + 1e-9);
      expect(band.y + band.height, what).toBeLessThanOrEqual(SH + 1e-9);
      const horizontal =
        Math.abs(band.width - 320) < 1e-6 && Math.abs(band.height - 24) < 1e-6;
      const vertical =
        Math.abs(band.width - 24) < 1e-6 && Math.abs(band.height - 180) < 1e-6;
      expect(horizontal || vertical, `${what}: its size`).toBe(true);
    }
  });
});

describe("3D-7 Death flash: Time, its opacity by frame time", () => {
  it.each([
    [0, 0.8],
    [150, 0.6],
    [300, 0.4],
    [450, 0.2],
    [599, 0.8 * (1 / 600)],
    [600, 0],
    [1000, 0],
  ])("at %s ms: %s", (ms, opacity) => {
    expect(hud.flashOpacity(ms)).toBeCloseTo(opacity, 9);
  });
});
