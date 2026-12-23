import { describe, expect, it } from "vitest";
import type { Point } from "../../src/core/grid";
import type { Ghost } from "../../src/core/ghosts";
import type { Mazerat } from "../../src/core/mazerats";
import type { Nest } from "../../src/core/nests";
import type { Shot } from "../../src/core/shots";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as radar from "../../src/render/radar";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-9 (Radar), 3D-11 (Modules, Tests) and 3D-12.1 WP 14: the radar's dots come from a pure
// function in `src/render/radar.ts`, so that they can be unit-tested. The drawing itself (the
// disc, the ring, the arrow, the colours) is checked in the play check (6.4), not here.
//
// - `radarDots(state, centre, heading, diameter)` lists the dots the radar shows for the game
//   state `state`, seen from the Vermazer's centre `centre` (map cells, real numbers) and its
//   heading `heading` (degrees as the core's, 3D-3: 0 east, 90 south, clockwise), on a radar
//   `diameter` pixels across. Each dot is `{ kind, x, y, radius }`:
//   - `kind` is "nest" (#f03c3c), "mazerat" (a group of Mazerats or a close threat, #3ddc5a) or
//     "ghost" (#24a844).
//   - `x` and `y` are its centre's place on the radar in pixels from the radar's centre, as on
//     the screen: x to the right, y down. The radar's edge is 40 cells from its centre (its
//     range), so one cell is (diameter / 2) / 40 = diameter / 80 = r₀ pixels. Heading-up: an
//     offset straight ahead along the heading is drawn straight up (y < 0), and one to the right
//     of the heading (clockwise from it on the map) to the right (x > 0), not mirrored.
//   - `radius` is in pixels: 2r₀ for a nest, r₀ · √n for a group of n Mazerats, r₀ for a close
//     threat and for a ghost, with r₀ = diameter / 80.
//   The order of the dots is free; these tests compare them as a set.
// - `radarSize(viewportHeight)` is `{ diameter, r0 }`: the diameter in pixels, 20% of the
//   viewport's height rounded down, and r₀ = diameter / 80 (3D-9, Look).
//
// Offsets are from the Vermazer's centre to the centre of a footprint (2.10: a nest 4 x 4, a
// Mazerat 4 x 2, a ghost 2 x 2), the shortest signed offset on each axis with wrap-around (2.4).
// The page passes the Vermazer's centre (x + 2, y + 2) and heading from the game state; while
// it is out of play the core keeps them where it died, so the radar stays there (3D-9).

const W = 256; // the maze's size, 2.10
const H = 240;
const D = 160; // the radar's diameter in these tests, so r₀ = 2 px and one cell is 2 px
const R0 = D / 80;
const CLOSE = 1e-9;

type Kind = "nest" | "mazerat" | "ghost";
interface Dot {
  readonly kind: Kind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// Where an offset (dx, dy) on the map, from the Vermazer's centre, is drawn on a radar
// `diameter` pixels across for a Vermazer facing `heading` (3D-9, Orientation): its part along
// the heading goes up, its part along the heading's right (heading + 90, clockwise on the map)
// goes right, one cell being diameter / 80 pixels.
function onRadar(
  dx: number,
  dy: number,
  heading: number,
  diameter = D,
): { x: number; y: number } {
  const a = (heading * Math.PI) / 180;
  const ahead = dx * Math.cos(a) + dy * Math.sin(a);
  const right = -dx * Math.sin(a) + dy * Math.cos(a);
  const scale = diameter / 80;
  return { x: right * scale, y: -ahead * scale };
}

// A dot expected at map offset (dx, dy) from the Vermazer's centre.
function dot(
  kind: Kind,
  dx: number,
  dy: number,
  radius: number,
  heading = 0,
  diameter = D,
): Dot {
  return { kind, ...onRadar(dx, dy, heading, diameter), radius };
}

function show(dots: readonly Dot[]): string {
  return dots
    .map(
      (d) =>
        `${d.kind} (${d.x.toFixed(3)}, ${d.y.toFixed(3)}) r ${d.radius.toFixed(3)}`,
    )
    .join("; ");
}

// The dots are the expected ones, in any order, each place and radius within CLOSE.
function expectDots(actual: readonly Dot[], expected: readonly Dot[]): void {
  const left = [...actual];
  for (const want of expected) {
    const i = left.findIndex(
      (d) =>
        d.kind === want.kind &&
        Math.abs(d.x - want.x) < CLOSE &&
        Math.abs(d.y - want.y) < CLOSE &&
        Math.abs(d.radius - want.radius) < CLOSE,
    );
    expect(
      i,
      `expected ${show([want])} among: ${show(actual)}`,
    ).toBeGreaterThanOrEqual(0);
    left.splice(i, 1);
  }
  expect(left, `unexpected dots: ${show(left)}`).toHaveLength(0);
}

// The game the hand-built states start from; its maze has walls everywhere a maze has.
const GAME = createGame(1);

// The Vermazer in these tests: at (100, 100), so its centre is (102, 102), far from the maze's
// edges unless a test says otherwise.
const HOME: Point = { x: 102, y: 102 };

// A nest, Mazerat or ghost whose footprint's centre is at offset (dx, dy) from `from`, wrapped
// into the maze.
function nestAt(dx: number, dy: number, from = HOME, hits = 0): Nest {
  return {
    x: mod(from.x + dx - 2, W),
    y: mod(from.y + dy - 2, H),
    hits,
    wait: 10_000,
  };
}

let nextId = 1000;
function mazeratAt(dx: number, dy: number, from = HOME): Mazerat {
  return {
    x: mod(from.x + dx - 2, W),
    y: mod(from.y + dy - 1, H),
    dx: 1,
    dy: 0,
    turn: 1,
    wait: 5,
    id: nextId++,
  };
}

function ghostAt(dx: number, dy: number, from = HOME): Ghost {
  return {
    x: mod(from.x + dx - 1, W),
    y: mod(from.y + dy - 1, H),
    dx: 1,
    dy: 0,
    turn: 1,
    straight: false,
    wait: 3,
    id: nextId++,
  };
}

// A state with the Vermazer's centre at `centre` facing `heading`, in play, and the given nests,
// Mazerats, ghosts and shots, nothing else.
function world(
  parts: {
    centre?: Point;
    heading?: number;
    nests?: Nest[];
    mazerats?: Mazerat[];
    ghosts?: Ghost[];
    shots?: Shot[];
    mazeratShots?: Shot[];
  } = {},
): GameState {
  const centre = parts.centre ?? HOME;
  return {
    ...GAME,
    ticks: 10,
    respawn: 0,
    vermazer: {
      x: mod(centre.x - 2, W),
      y: mod(centre.y - 2, H),
      heading: parts.heading ?? 0,
    },
    nests: parts.nests ?? [],
    mazerats: parts.mazerats ?? [],
    ghosts: parts.ghosts ?? [],
    shots: parts.shots ?? [],
    mazeratShots: parts.mazeratShots ?? [],
    motion: {
      mazerats: (parts.mazerats ?? []).map(() => undefined),
      ghosts: (parts.ghosts ?? []).map(() => undefined),
      mazeratShots: (parts.mazeratShots ?? []).map(() => undefined),
    },
  };
}

// The radar's dots for `state`, seen from its Vermazer's centre and heading.
function dotsOf(state: GameState, diameter = D): readonly Dot[] {
  const { x, y, heading } = state.vermazer;
  return radar.radarDots(
    state,
    { x: x + 2, y: y + 2 },
    heading,
    diameter,
  ) as readonly Dot[];
}

describe("3D-9 Radar: range 40 cells, Euclidean, ≤ inclusive", () => {
  it("shows a nest exactly 40 cells away, at the radar's edge", () => {
    const state = world({ nests: [nestAt(40, 0)] });
    expectDots(dotsOf(state), [dot("nest", 40, 0, 2 * R0)]);
    // Straight ahead at the edge: D / 2 pixels up.
    expect(dotsOf(state)[0].y).toBeCloseTo(-D / 2, 9);
  });

  it("leaves out a nest 41 cells away", () => {
    expect(dotsOf(world({ nests: [nestAt(41, 0)] }))).toEqual([]);
  });

  it.each([
    [24, 32, true], // exactly 40
    [-32, 24, true], // exactly 40
    [28, 28, true], // 39.6
    [24, 33, false], // 40.8
    [29, 29, false], // 41.0
    [0, -41, false],
    [-40, 0, true],
  ])(
    "measures the distance as a circle: a nest at offset (%s, %s) is shown: %s",
    (dx, dy, shown) => {
      const dots = dotsOf(world({ nests: [nestAt(dx, dy)] }));
      expectDots(dots, shown ? [dot("nest", dx, dy, 2 * R0)] : []);
    },
  );

  it("measures from the Vermazer's exact centre: 40.5 cells away is left out, 39.5 is shown", () => {
    const nests = [nestAt(40, 0)]; // centre (142, 102)
    const far = world({ nests, centre: { x: 101.5, y: 102 } });
    expect(dotsOf(far)).toEqual([]);
    const near = world({ nests, centre: { x: 102.5, y: 102 } });
    expectDots(dotsOf(near), [dot("nest", 39.5, 0, 2 * R0)]);
  });

  it("leaves out Mazerats and ghosts beyond 40 cells too, and shows them at 40", () => {
    const state = world({
      mazerats: [mazeratAt(0, 40), mazeratAt(0, -41)],
      ghosts: [ghostAt(-40, 0), ghostAt(30, 30)],
    });
    expectDots(dotsOf(state), [
      dot("mazerat", 0, 40, R0),
      dot("ghost", -40, 0, R0),
    ]);
  });

  it("leaves out what is half a maze away", () => {
    const state = world({
      nests: [nestAt(128, 0), nestAt(0, 120)],
      mazerats: [mazeratAt(-100, 60)],
      ghosts: [ghostAt(90, -90)],
    });
    expect(dotsOf(state)).toEqual([]);
  });
});

describe("3D-9 Radar: wrap-around, by the shortest signed offset", () => {
  it("sees across the east edge: a nest 26 cells east across it", () => {
    // The Vermazer's centre at x 252, the nest's at x 22: 26 cells east the short way.
    const centre = { x: 252, y: 102 };
    const state = world({ centre, nests: [nestAt(26, 0, centre)] });
    expect(state.nests[0].x).toBe(20);
    expectDots(dotsOf(state), [dot("nest", 26, 0, 2 * R0)]);
  });

  it("sees across the west edge: a nest 28 cells west across it", () => {
    const centre = { x: 4, y: 102 };
    const state = world({ centre, nests: [nestAt(-28, 0, centre)] });
    expect(state.nests[0].x).toBe(230);
    expectDots(dotsOf(state), [dot("nest", -28, 0, 2 * R0)]);
  });

  it("sees across the south edge: a nest 14 cells south across it", () => {
    const centre = { x: 102, y: 236 };
    const state = world({ centre, nests: [nestAt(0, 14, centre)] });
    expect(state.nests[0].y).toBe(8);
    expectDots(dotsOf(state), [dot("nest", 0, 14, 2 * R0)]);
  });

  it("sees across the north edge: a nest 14 cells north across it", () => {
    const centre = { x: 102, y: 4 };
    const state = world({ centre, nests: [nestAt(0, -14, centre)] });
    expect(state.nests[0].y).toBe(228);
    expectDots(dotsOf(state), [dot("nest", 0, -14, 2 * R0)]);
  });

  it("sees across a corner, from a Vermazer whose footprint itself wraps on both axes", () => {
    // The Vermazer at (254, 238): its centre is (256, 240), the maze's corner (0, 0).
    const centre = { x: 256, y: 240 };
    const state = world({
      centre,
      nests: [nestAt(-10, -12, centre)],
      ghosts: [ghostAt(15, 20, centre)],
      mazerats: [mazeratAt(-20, 25, centre)],
    });
    expect(state.vermazer).toMatchObject({ x: 254, y: 238 });
    const expected = [
      dot("nest", -10, -12, 2 * R0),
      dot("ghost", 15, 20, R0),
      dot("mazerat", -20, 25, R0),
    ];
    expectDots(dotsOf(state), expected);
    // The same with the centre given in the maze's own copy.
    expectDots(
      radar.radarDots(state, { x: 0, y: 0 }, 0, D) as readonly Dot[],
      expected,
    );
  });

  it("sees a nest 230 cells east as 26 cells west, the short way round", () => {
    const state = world({ nests: [nestAt(230, 0)] });
    expectDots(dotsOf(state), [dot("nest", -26, 0, 2 * R0)]);
  });

  it("groups Mazerats across a maze edge by their wrapped offsets, and places the group at their mean", () => {
    // The Vermazer's centre at x 254; one Mazerat's centre at x 252, the other's at x 2 (4 cells
    // east across the edge), 6 apart.
    const centre = { x: 254, y: 102 };
    const state = world({
      centre,
      mazerats: [mazeratAt(-2, 18, centre), mazeratAt(4, 20, centre)],
    });
    expect(state.mazerats[1].x).toBe(0);
    expectDots(dotsOf(state), [dot("mazerat", 1, 19, R0 * Math.SQRT2)]);
  });
});

describe("3D-9 Radar: orientation, heading-up and not mirrored", () => {
  // Nests 20 cells east, south, west and north of the Vermazer.
  const compass = () => [
    nestAt(20, 0),
    nestAt(0, 20),
    nestAt(-20, 0),
    nestAt(0, -20),
  ];
  const N = 2 * R0;

  it("at heading 0 (east): east is up, south right, west down, north left", () => {
    const dots = dotsOf(world({ heading: 0, nests: compass() }));
    expectDots(dots, [
      { kind: "nest", x: 0, y: -40, radius: N },
      { kind: "nest", x: 40, y: 0, radius: N },
      { kind: "nest", x: 0, y: 40, radius: N },
      { kind: "nest", x: -40, y: 0, radius: N },
    ]);
  });

  it("at heading 90 (south): south is up, west right, north down, east left", () => {
    const dots = dotsOf(world({ heading: 90, nests: compass() }));
    expectDots(dots, [
      { kind: "nest", x: -40, y: 0, radius: N },
      { kind: "nest", x: 0, y: -40, radius: N },
      { kind: "nest", x: 40, y: 0, radius: N },
      { kind: "nest", x: 0, y: 40, radius: N },
    ]);
  });

  it("at heading 225 (north-west): north-west is up, north-east right, south-east down, south-west left", () => {
    const d = 20 * Math.SQRT2; // 10√2 cells, 2 px each
    const at = (dx: number, dy: number) =>
      dotsOf(world({ heading: 225, nests: [nestAt(dx, dy)] }));
    expectDots(at(-10, -10), [{ kind: "nest", x: 0, y: -d, radius: N }]);
    expectDots(at(10, -10), [{ kind: "nest", x: d, y: 0, radius: N }]);
    expectDots(at(10, 10), [{ kind: "nest", x: 0, y: d, radius: N }]);
    expectDots(at(-10, 10), [{ kind: "nest", x: -d, y: 0, radius: N }]);
  });

  it("at heading 225, a nest due west is drawn up and to the left, 45° from ahead", () => {
    const dots = dotsOf(world({ heading: 225, nests: [nestAt(-20, 0)] }));
    // 20 cells, 40 px, at 45° to the left of straight up.
    const d = 20 * Math.SQRT2;
    expectDots(dots, [{ kind: "nest", x: -d, y: -d, radius: N }]);
  });

  it("is not mirrored: what is to the right of the heading on the map is drawn to the right", () => {
    // Facing east, south is clockwise from the heading, to its right.
    const east = dotsOf(world({ heading: 0, nests: [nestAt(10, 15)] }));
    expect(east).toHaveLength(1);
    expect(east[0].x).toBeGreaterThan(0);
    expect(east[0].y).toBeLessThan(0);
    // Facing north, east is to the right.
    const north = dotsOf(world({ heading: 270, nests: [nestAt(15, -10)] }));
    expect(north).toHaveLength(1);
    expect(north[0].x).toBeCloseTo(30, 9);
    expect(north[0].y).toBeCloseTo(-20, 9);
  });

  it("turns every kind of dot alike, groups at their mean", () => {
    const state = world({
      heading: 90,
      nests: [nestAt(5, 30)],
      ghosts: [ghostAt(-25, 5)],
      mazerats: [mazeratAt(20, 20), mazeratAt(26, 24)],
    });
    expectDots(dotsOf(state), [
      dot("nest", 5, 30, 2 * R0, 90),
      dot("ghost", -25, 5, R0, 90),
      dot("mazerat", 23, 22, R0 * Math.SQRT2, 90),
    ]);
  });

  it.each([0, 30, 90, 137.5, 225, 359.9])(
    "keeps distances at heading %s: a dot 40 cells away is at the radar's edge",
    (heading) => {
      const dots = dotsOf(world({ heading, nests: [nestAt(24, -32)] }));
      expect(dots).toHaveLength(1);
      expect(Math.hypot(dots[0].x, dots[0].y)).toBeCloseTo(D / 2, 9);
      expectDots(dots, [dot("nest", 24, -32, 2 * R0, heading)]);
    },
  );

  it("scales with the radar's diameter: one cell is diameter / 80 pixels", () => {
    const state = world({ nests: [nestAt(40, 0)], ghosts: [ghostAt(0, 10)] });
    const dots = dotsOf(state, 144);
    expectDots(dots, [
      { kind: "nest", x: 0, y: -72, radius: 3.6 },
      { kind: "ghost", x: 18, y: 0, radius: 1.8 },
    ]);
  });
});

describe("3D-9 Radar: nests", () => {
  it("shows one dot of radius 2r₀ per nest, at its footprint's centre", () => {
    // A nest at (110, 98) covers 110-113 x 98-101; its centre (112, 100) is (10, -2) from the
    // Vermazer's centre (102, 102).
    const nest: Nest = { x: 110, y: 98, hits: 0, wait: 10_000 };
    const state = world({ nests: [nest, nestAt(-15, 30)] });
    expectDots(dotsOf(state), [
      { kind: "nest", x: -4, y: -20, radius: 2 * R0 },
      dot("nest", -15, 30, 2 * R0),
    ]);
  });

  it("shows a nest whatever its hits", () => {
    const state = world({
      nests: [nestAt(10, 0, HOME, 0), nestAt(-10, 0, HOME, 19)],
    });
    expectDots(dotsOf(state), [
      dot("nest", 10, 0, 2 * R0),
      dot("nest", -10, 0, 2 * R0),
    ]);
  });

  it("does not group nests: two nests side by side are two dots", () => {
    const state = world({ nests: [nestAt(20, 0), nestAt(24, 0)] });
    expectDots(dotsOf(state), [
      dot("nest", 20, 0, 2 * R0),
      dot("nest", 24, 0, 2 * R0),
    ]);
  });

  it("shows no dot for a nest destroyed on the last tick, and goes on showing the one still standing", () => {
    // The Vermazer at its start; a Vermazer shot already on the first nest, which has 19 hits,
    // destroys it in the first stage of the tick (2.3, 2.5).
    const start = GAME.vermazer;
    const centre = { x: start.x + 2, y: start.y + 2 };
    const doomed = nestAt(20, 0, centre, 19);
    const standing = nestAt(-12, 24, centre);
    const shot: Shot = {
      x: doomed.x + 1,
      y: doomed.y + 1,
      dx: 1,
      dy: 0,
      number: 1,
    };
    const before: GameState = {
      ...GAME,
      nests: [doomed, standing],
      shots: [shot],
      shotsFired: 1,
    };
    expectDots(dotsOf(before), [
      dot("nest", 20, 0, 2 * R0, start.heading),
      dot("nest", -12, 24, 2 * R0, start.heading),
    ]);
    const after = step(before, NO_INPUT);
    expect(after.nests).toHaveLength(1);
    expectDots(dotsOf(after), [
      dot("nest", -12, 24, 2 * R0, after.vermazer.heading),
    ]);
  });

  it("shows nothing for a game with no nests left and nothing else", () => {
    expect(dotsOf(world())).toEqual([]);
  });
});

describe("3D-9 Radar: Mazerats in groups", () => {
  it("shows a lone Mazerat as a dot of radius r₀ at its footprint's centre", () => {
    // A Mazerat at (120, 101) covers 120-123 x 101-102; its centre (122, 102) is 20 east.
    const m: Mazerat = {
      x: 120,
      y: 101,
      dx: -1,
      dy: 1,
      turn: -1,
      wait: 3,
      id: 1,
    };
    expectDots(dotsOf(world({ mazerats: [m] })), [
      { kind: "mazerat", x: 0, y: -40, radius: R0 },
    ]);
  });

  it("puts two Mazerats within 8 cells on both axes in one group, at their mean, radius r₀ · √2", () => {
    const state = world({ mazerats: [mazeratAt(20, 0), mazeratAt(26, 5)] });
    expectDots(dotsOf(state), [dot("mazerat", 23, 2.5, R0 * Math.SQRT2)]);
  });

  it("counts exactly 8 cells on both axes as within 8", () => {
    const state = world({ mazerats: [mazeratAt(20, 0), mazeratAt(28, 8)] });
    expectDots(dotsOf(state), [dot("mazerat", 24, 4, R0 * Math.SQRT2)]);
  });

  it("measures on both axes, not by Euclidean distance: 7 and 7 apart (9.9 cells) is one group", () => {
    const state = world({ mazerats: [mazeratAt(20, -3), mazeratAt(27, 4)] });
    expectDots(dotsOf(state), [dot("mazerat", 23.5, 0.5, R0 * Math.SQRT2)]);
  });

  it.each([
    [9, 0],
    [0, 9],
    [-9, 8],
    [2, -9],
    [9, 9],
  ])(
    "keeps two Mazerats %s, %s apart in separate groups (more than 8 on one axis)",
    (dx, dy) => {
      const state = world({
        mazerats: [mazeratAt(20, 0), mazeratAt(20 + dx, dy)],
      });
      expectDots(dotsOf(state), [
        dot("mazerat", 20, 0, R0),
        dot("mazerat", 20 + dx, dy, R0),
      ]);
    },
  );

  it("chains groups: three in a row 7 apart are one group of 3, though the ends are 14 apart", () => {
    const state = world({
      mazerats: [mazeratAt(16, 0), mazeratAt(23, 0), mazeratAt(30, 0)],
    });
    expectDots(dotsOf(state), [dot("mazerat", 23, 0, R0 * Math.sqrt(3))]);
  });

  it("chains in any order and direction: a bent chain of 4 is one group of 4 at its mean", () => {
    // In the state's order the first two are not within 8 of each other; the chain joins them.
    const state = world({
      mazerats: [
        mazeratAt(-20, -14),
        mazeratAt(-20, 8),
        mazeratAt(-26, -7),
        mazeratAt(-22, 1),
      ],
    });
    expectDots(dotsOf(state), [dot("mazerat", -22, -3, R0 * 2)]);
  });

  it("makes separate groups for separate clusters", () => {
    const state = world({
      mazerats: [
        mazeratAt(20, 0),
        mazeratAt(-20, 20),
        mazeratAt(24, 4),
        mazeratAt(-18, 26),
        mazeratAt(-24, 22),
        mazeratAt(0, -30),
      ],
    });
    expectDots(dotsOf(state), [
      dot("mazerat", 22, 2, R0 * Math.SQRT2),
      dot("mazerat", -62 / 3, 68 / 3, R0 * Math.sqrt(3)),
      dot("mazerat", 0, -30, R0),
    ]);
  });

  it("puts Mazerats on the same place in one group", () => {
    const state = world({
      mazerats: [mazeratAt(-15, 15), mazeratAt(-15, 15), mazeratAt(-15, 15)],
    });
    expectDots(dotsOf(state), [dot("mazerat", -15, 15, R0 * Math.sqrt(3))]);
  });

  it("gives a group of n the radius r₀ · √n", () => {
    for (const n of [1, 2, 5, 9]) {
      const mazerats = Array.from({ length: n }, (_, k) =>
        mazeratAt(20 + 2 * k, 10),
      );
      const dots = dotsOf(world({ mazerats }));
      expect(dots, `${n} Mazerats`).toHaveLength(1);
      expect(dots[0].kind).toBe("mazerat");
      expect(dots[0].radius).toBeCloseTo(R0 * Math.sqrt(n), 9);
    }
  });

  it("leaves Mazerats out of range out before grouping: one beyond 40 does not join a group", () => {
    const state = world({ mazerats: [mazeratAt(36, 0), mazeratAt(42, 0)] });
    expectDots(dotsOf(state), [dot("mazerat", 36, 0, R0)]);
  });

  it("leaves Mazerats out of range out before grouping: one beyond 40 does not chain two in range", () => {
    // (−8, 38) and (8, 38) are 38.8 away, 16 apart; (0, 41) is 41 away, within 8 of both.
    const state = world({
      mazerats: [mazeratAt(-8, 38), mazeratAt(0, 41), mazeratAt(8, 38)],
    });
    expectDots(dotsOf(state), [
      dot("mazerat", -8, 38, R0),
      dot("mazerat", 8, 38, R0),
    ]);
  });

  it("groups a Mazerat exactly 40 away with its neighbours", () => {
    const state = world({ mazerats: [mazeratAt(40, 0), mazeratAt(34, 0)] });
    expectDots(dotsOf(state), [dot("mazerat", 37, 0, R0 * Math.SQRT2)]);
  });

  it("does not group Mazerats with nests or ghosts", () => {
    const state = world({
      nests: [nestAt(26, 0)],
      ghosts: [ghostAt(32, 0)],
      mazerats: [mazeratAt(20, 0), mazeratAt(38, 0)],
    });
    expectDots(dotsOf(state), [
      dot("nest", 26, 0, 2 * R0),
      dot("ghost", 32, 0, R0),
      dot("mazerat", 20, 0, R0),
      dot("mazerat", 38, 0, R0),
    ]);
  });
});

describe("3D-9 Radar: close threats within 12 cells are drawn alone", () => {
  it("draws a Mazerat exactly 12 cells away alone, radius r₀, out of the group it would join", () => {
    const state = world({ mazerats: [mazeratAt(12, 0), mazeratAt(18, 0)] });
    expectDots(dotsOf(state), [
      dot("mazerat", 12, 0, R0),
      dot("mazerat", 18, 0, R0),
    ]);
  });

  it("groups a Mazerat 13 cells away as usual", () => {
    const state = world({ mazerats: [mazeratAt(13, 0), mazeratAt(18, 0)] });
    expectDots(dotsOf(state), [dot("mazerat", 15.5, 0, R0 * Math.SQRT2)]);
  });

  it("measures 12 by Euclidean distance: (9, 9), 12.7 away, is grouped; (7, 9), 11.4 away, is alone", () => {
    const far = world({ mazerats: [mazeratAt(9, 9), mazeratAt(15, 9)] });
    expectDots(dotsOf(far), [dot("mazerat", 12, 9, R0 * Math.SQRT2)]);
    const near = world({ mazerats: [mazeratAt(7, 9), mazeratAt(13, 9)] });
    expectDots(dotsOf(near), [
      dot("mazerat", 7, 9, R0),
      dot("mazerat", 13, 9, R0),
    ]);
  });

  it("measures 12 from the Vermazer's exact centre", () => {
    const centre = { x: 102.5, y: 102 };
    // Centres 11.5 and 12.5 cells east of the Vermazer's centre, 1 apart.
    const state = world({
      centre,
      mazerats: [mazeratAt(11.5, 0, centre), mazeratAt(12.5, 0, centre)],
    });
    expect(state.mazerats.map((m) => m.x)).toEqual([112, 113]);
    expectDots(dotsOf(state), [
      dot("mazerat", 11.5, 0, R0),
      dot("mazerat", 12.5, 0, R0),
    ]);
  });

  it("draws each close threat alone, even two on the same place", () => {
    const state = world({
      mazerats: [mazeratAt(5, 0), mazeratAt(6, 0), mazeratAt(5, 0)],
    });
    expectDots(dotsOf(state), [
      dot("mazerat", 5, 0, R0),
      dot("mazerat", 6, 0, R0),
      dot("mazerat", 5, 0, R0),
    ]);
  });

  it("draws a Mazerat on the Vermazer's centre at the radar's centre", () => {
    expectDots(dotsOf(world({ mazerats: [mazeratAt(0, 0)] })), [
      { kind: "mazerat", x: 0, y: 0, radius: R0 },
    ]);
  });

  it("does not let a close threat chain two groups", () => {
    // (−7, 14) and (7, 14) are 15.7 away and 14 apart; (0, 10), 10 away, is within 8 of both.
    const state = world({
      mazerats: [mazeratAt(-7, 14), mazeratAt(0, 10), mazeratAt(7, 14)],
    });
    expectDots(dotsOf(state), [
      dot("mazerat", -7, 14, R0),
      dot("mazerat", 0, 10, R0),
      dot("mazerat", 7, 14, R0),
    ]);
  });

  it("works across a maze edge", () => {
    const centre = { x: 252, y: 2 };
    const state = world({
      centre,
      mazerats: [mazeratAt(6, -8, centre), mazeratAt(10, -12, centre)],
    });
    // 10 and 15.6 away: the first is alone, the second a group of one.
    expectDots(dotsOf(state), [
      dot("mazerat", 6, -8, R0),
      dot("mazerat", 10, -12, R0),
    ]);
  });
});

describe("3D-9 Radar: ghosts", () => {
  it("shows each ghost as a dot of radius r₀ at its footprint's centre", () => {
    // A ghost at (90, 120) covers 90-91 x 120-121; its centre (91, 121) is (−11, 19) away.
    const g: Ghost = {
      x: 90,
      y: 120,
      dx: 0,
      dy: -1,
      turn: 1,
      straight: true,
      wait: 1,
      id: 7,
    };
    expectDots(dotsOf(world({ ghosts: [g] })), [dot("ghost", -11, 19, R0)]);
  });

  it("does not group ghosts: two side by side, far or near, are two dots of radius r₀", () => {
    const state = world({
      ghosts: [ghostAt(20, 0), ghostAt(22, 0), ghostAt(3, 3), ghostAt(4, 3)],
    });
    expectDots(dotsOf(state), [
      dot("ghost", 20, 0, R0),
      dot("ghost", 22, 0, R0),
      dot("ghost", 3, 3, R0),
      dot("ghost", 4, 3, R0),
    ]);
  });

  it("does not let a ghost chain two Mazerats into a group", () => {
    const state = world({
      mazerats: [mazeratAt(20, 0), mazeratAt(32, 0)],
      ghosts: [ghostAt(26, 0)],
    });
    expectDots(dotsOf(state), [
      dot("mazerat", 20, 0, R0),
      dot("mazerat", 32, 0, R0),
      dot("ghost", 26, 0, R0),
    ]);
  });
});

describe("3D-9 Radar: not shown, walls and shots", () => {
  it("shows nothing for walls and shots: a maze with shots in flight and no nest, Mazerat or ghost", () => {
    const state = world({
      shots: [
        { x: 110, y: 100, dx: 1, dy: 0, number: 1 },
        { x: 95, y: 115, dx: 0.6, dy: 0.8, bounces: 3, number: 2 },
      ],
      mazeratShots: [
        { x: 104, y: 90, dx: 0, dy: 1, age: 2 },
        { x: 120, y: 120, dx: -1, dy: -1, age: 0 },
      ],
    });
    expect(GAME.maze.cells).toContain("wall");
    expect(dotsOf(state)).toEqual([]);
  });

  it("gives the same dots with and without shots in flight", () => {
    const parts = {
      nests: [nestAt(-20, 10)],
      mazerats: [mazeratAt(20, 0), mazeratAt(30, 4)],
      ghosts: [ghostAt(0, 25)],
    };
    const shots = {
      shots: [{ x: 124, y: 101, dx: 1, dy: 0, number: 4 }],
      mazeratShots: [{ x: 112, y: 101, dx: -1, dy: 0, age: 1 }],
    };
    expectDots(dotsOf(world({ ...parts, ...shots })), dotsOf(world(parts)));
    expect(dotsOf(world(parts))).toHaveLength(4);
  });
});

describe("3D-9 Radar: while out of play, centred where the Vermazer died, at its heading then", () => {
  // The Vermazer at its start, facing 30°, killed by a Mazerat's shot on its footprint in the
  // first stage of the tick (2.4, 2.5), with two nests on the radar that never spawn.
  const start = { ...GAME.vermazer, heading: 30 };
  const centre = { x: start.x + 2, y: start.y + 2 };
  const before: GameState = {
    ...GAME,
    vermazer: start,
    nests: [nestAt(25, -5, centre), nestAt(-10, 30, centre)],
    mazeratShots: [{ x: start.x + 1, y: start.y + 1, dx: 1, dy: 0, age: 0 }],
    motion: { ...GAME.motion, mazeratShots: [undefined] },
  };
  // Moving, strafing, turning and firing held all the time it is out of play.
  const busy: InputState = {
    forward: 1,
    strafe: -1,
    turn: 7,
    fast: false,
    fire: true,
  };

  it("keeps the dots where they were when it died, at its heading then, for every tick it is out of play", () => {
    const atDeath = [
      dot("nest", 25, -5, 2 * R0, 30),
      dot("nest", -10, 30, 2 * R0, 30),
    ];
    expectDots(dotsOf(before), atDeath);
    let state = step(before, busy);
    expect(state.respawn).toBeGreaterThan(0);
    for (let tick = 0; tick < 100; tick++) {
      expectDots(dotsOf(state), atDeath);
      state = step(state, busy);
      expect(state.respawn).toBeGreaterThan(0);
    }
  });

  it("keeps showing the dots while out of play", () => {
    const dead = step(before, NO_INPUT);
    expect(dead.respawn).toBeGreaterThan(0);
    expect(dotsOf(dead)).toHaveLength(2);
  });

  it("follows the Vermazer again once it has respawned", () => {
    let state = step(before, NO_INPUT);
    while (state.respawn > 0) state = step(state, NO_INPUT);
    const { x, y, heading } = state.vermazer;
    const back = { x: x + 2, y: y + 2 };
    const offset = (n: Nest) => {
      const dx = mod(n.x + 2 - back.x + W / 2, W) - W / 2;
      const dy = mod(n.y + 2 - back.y + H / 2, H) - H / 2;
      return { dx, dy };
    };
    const shown = state.nests
      .map(offset)
      .filter(({ dx, dy }) => Math.hypot(dx, dy) <= 40)
      .map(({ dx, dy }) => dot("nest", dx, dy, 2 * R0, heading));
    expectDots(dotsOf(state), shown);
  });
});

describe("3D-9 Radar: a pure function", () => {
  it("gives the same dots for the same arguments and does not change the state", () => {
    const state = world({
      heading: 45,
      nests: [nestAt(-20, 10)],
      mazerats: [mazeratAt(20, 0), mazeratAt(30, 4), mazeratAt(5, 5)],
      ghosts: [ghostAt(0, 25)],
    });
    const copy = JSON.stringify(state);
    const first = radar.radarDots(state, HOME, 45, D);
    radar.radarDots(state, { x: 10, y: 10 }, 200, 300);
    expect(radar.radarDots(state, HOME, 45, D)).toEqual(first);
    expect(JSON.stringify(state)).toBe(copy);
  });
});

describe("3D-9 Radar: look, its diameter and r₀ from the viewport height", () => {
  it.each([
    [720, 144],
    [1080, 216],
    [721, 144],
    [724, 144],
    [725, 145],
    [599, 119],
    [768, 153],
    [719.5, 143],
    [1440, 288],
  ])(
    "for a viewport %s px high is 20%% of it rounded down, %s px across, with r₀ 1/80 of that",
    (height, diameter) => {
      const size = radar.radarSize(height);
      expect(size.diameter).toBe(diameter);
      expect(size.r0).toBeCloseTo(diameter / 80, 12);
    },
  );

  it("is a whole number of pixels, 20% of the height rounded down, for every height from 100 to 3000", () => {
    for (let height = 100; height <= 3000; height++) {
      const { diameter, r0 } = radar.radarSize(height);
      expect(diameter, `height ${height}`).toBe((height - (height % 5)) / 5);
      expect(r0, `height ${height}`).toBeCloseTo(diameter / 80, 12);
    }
  });

  it("gives dots sized by r₀ of that diameter", () => {
    const { diameter, r0 } = radar.radarSize(720);
    const state = world({
      nests: [nestAt(40, 0)],
      mazerats: [mazeratAt(-20, 20), mazeratAt(-24, 22), mazeratAt(5, 0)],
      ghosts: [ghostAt(0, -30)],
    });
    expectDots(dotsOf(state, diameter), [
      dot("nest", 40, 0, 2 * r0, 0, diameter),
      dot("mazerat", -22, 21, r0 * Math.SQRT2, 0, diameter),
      dot("mazerat", 5, 0, r0, 0, diameter),
      dot("ghost", 0, -30, r0, 0, diameter),
    ]);
    // The nest 40 cells ahead sits on the radar's edge.
    const nest = dotsOf(state, diameter).find((d) => d.kind === "nest");
    expect(nest?.y).toBeCloseTo(-diameter / 2, 9);
  });
});
