import { describe, expect, it } from "vitest";
import type { Grid, Point } from "../../src/core/grid";
import { generateMaze } from "../../src/core/maze";
import { createGame } from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as view from "../../src/render/view";
import {
  HEIGHT,
  WIDTH,
  join,
  key,
  neighbour,
  room,
  roomCell,
  sidesOf,
  treeMaze,
  type Join,
  type Room,
  type Side,
} from "../guide-maze";

// Spec 3D-5 (Splash screen, Background) and 3D-12.1 WP 10: the splash screen's background is a
// slow first-person drift through a dim maze corridor, drawn live by the game's renderer from its
// own fixed seed 1, never from the game's PRNG. Where the camera is comes from a pure function in
// `src/render/view.ts`:
//
// - `driftView(maze, ms)` is the drift's camera `ms` milliseconds after the drift began, through
//   `maze` (the page passes the maze of seed 1, `generateMaze(1)`, the maze of the core's new
//   game for seed 1). It returns a `CameraView` as `cameraView` does: `{ x, y, height, heading }`,
//   x and y in cells on the map (x toward increasing columns, y toward increasing rows), height in
//   cells above the floor, and heading in degrees as the core's (0 east, 90 south, clockwise).
//   x and y may be given in any copy of the maze (wrap-around, 2.1), and the heading in any turn,
//   so they are compared here modulo the maze's size and modulo 360.
//
// What the spec fixes:
// - The camera starts 2 cells high at the centre of the room of block (0, 0), facing that room's
//   start heading (3D-3: the first open side, in the order east 0, south 90, west 180, north 270).
//   Block (0, 0) is the block whose room a new game starts in (2.10): its left wall line at
//   x = WALL_X and its top wall line at y = WALL_Y (tests/guide-maze.ts). A room's centre is the
//   centre of its 15 x 11 open cells, 7.5 cells right of and 5.5 cells down from the top-left
//   corner of its top-left open cell.
// - It moves at 2 cells/s in straight lines between the centres of joined rooms, so 8 s between
//   rooms side by side (16 cells apart) and 6 s between rooms one above the other (12 apart).
// - At each room's centre it picks the next room by its open sides, in the order straight, right,
//   left, back (relative to its heading as it arrives), and turns toward it at 90 degrees/s
//   before moving on, standing at the centre while it turns; a turn back is made clockwise.
//   Straight on, it does not stop. At the start the heading is an open side, so it sets off
//   straight away.

const CLOSE = 1e-6;
const CAMERA_HEIGHT = 2; // 3D-5: the camera starts 2 cells high, as in the game (3D-6)
const SPEED = 2 / 1000; // cells per ms (2 cells/s)
const TURN_SPEED = 90 / 1000; // degrees per ms (90 degrees/s)

// The sides in the order of the start heading (3D-3) and their headings.
const SIDE_ORDER: readonly Side[] = ["right", "bottom", "left", "top"];
const HEADING: Record<Side, number> = {
  right: 0,
  bottom: 90,
  left: 180,
  top: 270,
};
const STEP: Record<Side, Point> = {
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  top: { x: 0, y: -1 },
};

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The distance between a and b on an axis that wraps after `size`, the short way round.
function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

// The centre of a room's 15 x 11 open cells, in the maze's own copy.
function centre(rm: Room): Point {
  const at = roomCell(rm);
  return { x: at.x + 7.5, y: at.y + 5.5 };
}

interface Expected {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

function expectView(
  got: { x: number; y: number; height: number; heading: number },
  want: Expected,
  label = "",
): void {
  expect(
    apart(got.x, want.x, WIDTH),
    `${label} x ${got.x}, expected ${want.x}`,
  ).toBeLessThan(CLOSE);
  expect(
    apart(got.y, want.y, HEIGHT),
    `${label} y ${got.y}, expected ${want.y}`,
  ).toBeLessThan(CLOSE);
  expect(
    apart(got.heading, want.heading, 360),
    `${label} heading ${got.heading}, expected ${want.heading}`,
  ).toBeLessThan(CLOSE);
  expect(got.height, `${label} height`).toBe(CAMERA_HEIGHT);
}

// One part of the drift: a turn on the spot at a room's centre, or a straight move from one
// room's centre to the next.
interface Leg {
  readonly kind: "turn" | "move";
  readonly start: number; // ms
  readonly end: number; // ms
  readonly from: Point; // where the leg starts (unwrapped)
  readonly heading: number; // the heading at the leg's start
  readonly turn: number; // degrees turned over the leg, positive clockwise (turns only)
  readonly step: Point; // the direction moved (moves only)
  readonly choice: "straight" | "right" | "left" | "back";
}

// The drift through `maze` worked out from the spec, room by room, for `rooms` rooms.
function drift(maze: Grid, rooms: number): Leg[] {
  let at = room(0, 0);
  const first = sidesOf(maze, at);
  let facing = SIDE_ORDER.findIndex((side) => first.includes(side));
  let place = centre(at);
  let time = 0;
  const legs: Leg[] = [];
  for (let i = 0; i < rooms; i++) {
    const open = sidesOf(maze, at);
    // Straight, right, left, back: a quarter turn clockwise is one place on in SIDE_ORDER.
    const options = [
      ["straight", 0, 0],
      ["right", 1, 90],
      ["left", 3, -90],
      ["back", 2, 180],
    ] as const;
    const pick = options.find(([, by]) =>
      open.includes(SIDE_ORDER[(facing + by) % 4]),
    );
    if (pick === undefined) throw new Error(`room ${key(at)} has no open side`);
    const [choice, by, turn] = pick;
    if (turn !== 0) {
      const length = Math.abs(turn) / TURN_SPEED;
      legs.push({
        kind: "turn",
        start: time,
        end: time + length,
        from: place,
        heading: facing * 90,
        turn,
        step: { x: 0, y: 0 },
        choice,
      });
      time += length;
    }
    facing = (facing + by) % 4;
    const side = SIDE_ORDER[facing];
    const cells = side === "left" || side === "right" ? 16 : 12;
    const length = cells / SPEED;
    legs.push({
      kind: "move",
      start: time,
      end: time + length,
      from: place,
      heading: HEADING[side],
      turn: 0,
      step: STEP[side],
      choice,
    });
    time += length;
    place = {
      x: place.x + STEP[side].x * cells,
      y: place.y + STEP[side].y * cells,
    };
    at = neighbour(at, side);
  }
  return legs;
}

// Where the camera should be at `ms` along `legs`.
function expectedAt(legs: readonly Leg[], ms: number): Expected {
  const leg = legs.find((l) => l.start <= ms && ms <= l.end);
  if (leg === undefined) throw new Error(`no leg at ${ms} ms`);
  const into = ms - leg.start;
  if (leg.kind === "turn") {
    const share = into / (leg.end - leg.start);
    return { ...leg.from, heading: mod(leg.heading + leg.turn * share, 360) };
  }
  return {
    x: leg.from.x + leg.step.x * SPEED * into,
    y: leg.from.y + leg.step.y * SPEED * into,
    heading: leg.heading,
  };
}

// A maze whose rooms form a tree, in which the rooms in `fixed` have exactly the joins given.
function mazeWith(joins: readonly Join[], fixed: readonly Room[]): Grid {
  return treeMaze(joins, fixed);
}

// Every side of room (0, 0) open, given as joins.
function everySide(): Join[] {
  return [
    join(0, 0, "right"),
    join(0, 0, "bottom"),
    join(0, 0, "left"),
    join(0, 0, "top"),
  ];
}

const SEED_1 = generateMaze(1);
const START = centre(room(0, 0));

describe("3D-5 Splash screen: the drift's start", () => {
  it("starts at the centre of the room of block (0, 0) of seed 1's maze, 2 cells high", () => {
    const camera = view.driftView(SEED_1, 0);
    expect(apart(camera.x, START.x, WIDTH)).toBeLessThan(CLOSE);
    expect(apart(camera.y, START.y, HEIGHT)).toBeLessThan(CLOSE);
    expect(camera.height).toBe(CAMERA_HEIGHT);
  });

  it("faces the start heading of that room, as a new game at seed 1 does (3D-3)", () => {
    const heading = createGame(1).vermazer.heading;
    const camera = view.driftView(SEED_1, 0);
    expect(apart(camera.heading, heading, 360)).toBeLessThan(CLOSE);
    // Worked out from the spec: the first open side of the room, east, south, west, north.
    const open = sidesOf(SEED_1, room(0, 0));
    const first = SIDE_ORDER.find((side) => open.includes(side)) as Side;
    expect(apart(camera.heading, HEADING[first], 360)).toBeLessThan(CLOSE);
  });

  it.each([
    ["east", [join(0, 0, "right"), join(0, 0, "left")], 0],
    ["east, with every side open", everySide(), 0],
    ["south", [join(0, 0, "bottom"), join(0, 0, "top")], 90],
    [
      "south, west and north",
      [join(0, 0, "bottom"), join(0, 0, "left"), join(0, 0, "top")],
      90,
    ],
    ["west", [join(0, 0, "left"), join(0, 0, "top")], 180],
    ["north", [join(0, 0, "top")], 270],
  ] as const)(
    "faces the first open side when it is %s, and sets off that way at once",
    (_name, joins, heading) => {
      const maze = mazeWith(joins, [room(0, 0)]);
      expectView(view.driftView(maze, 0), { ...START, heading }, "0 ms");
      const ahead = STEP[SIDE_ORDER[heading / 90]];
      for (const ms of [1, 250, 1000, 3000]) {
        expectView(
          view.driftView(maze, ms),
          {
            x: START.x + ahead.x * SPEED * ms,
            y: START.y + ahead.y * SPEED * ms,
            heading,
          },
          `${ms} ms`,
        );
      }
    },
  );

  it("is a pure function of the maze and the time", () => {
    const before = structuredClone(SEED_1);
    const a = view.driftView(SEED_1, 12_345);
    view.driftView(SEED_1, 99_999);
    const b = view.driftView(SEED_1, 12_345);
    expect(b).toEqual(a);
    expect(SEED_1).toEqual(before);
  });
});

describe("3D-5 Splash screen: the drift's speed", () => {
  it("moves at 2 cells/s from the start along seed 1's start heading", () => {
    const start = view.driftView(SEED_1, 0);
    const ahead =
      STEP[SIDE_ORDER[Math.round(mod(start.heading, 360) / 90) % 4]];
    for (const ms of [100, 500, 1000, 2000, 2500, 5000]) {
      expectView(
        view.driftView(SEED_1, ms),
        {
          x: START.x + ahead.x * 2 * (ms / 1000),
          y: START.y + ahead.y * 2 * (ms / 1000),
          heading: start.heading,
        },
        `${ms} ms`,
      );
    }
  });

  it("reaches the centre of the room to the east after 8 s (16 cells)", () => {
    const maze = mazeWith(
      [join(0, 0, "right"), join(0, 0, "left")],
      [room(0, 0)],
    );
    expectView(view.driftView(maze, 8000), {
      ...centre(room(1, 0)),
      heading: 0,
    });
    expectView(view.driftView(maze, 7000), {
      x: START.x + 14,
      y: START.y,
      heading: 0,
    });
  });

  it("reaches the centre of the room to the south after 6 s (12 cells)", () => {
    const maze = mazeWith([join(0, 0, "bottom")], [room(0, 0)]);
    expectView(view.driftView(maze, 6000), {
      ...centre(room(0, 1)),
      heading: 90,
    });
    expectView(view.driftView(maze, 3000), {
      x: START.x,
      y: START.y + 6,
      heading: 90,
    });
  });

  it("spends all its time moving at 2 cells/s or turning at 90 degrees/s, for 10 minutes", () => {
    const dt = 50;
    let last = view.driftView(SEED_1, 0);
    for (let ms = dt; ms <= 10 * 60 * 1000; ms += dt) {
      const next = view.driftView(SEED_1, ms);
      expect(next.height).toBe(CAMERA_HEIGHT);
      const dx = apart(next.x, last.x, WIDTH);
      const dy = apart(next.y, last.y, HEIGHT);
      // Moves are along one axis at a time, and a turn takes at least 1 s, so within 50 ms the
      // camera moves along at most one axis and turns at most once.
      expect(Math.min(dx, dy), `at ${ms} ms`).toBeLessThan(CLOSE);
      const moved = Math.max(dx, dy);
      const turned = apart(next.heading, last.heading, 360);
      expect(moved / SPEED + turned / TURN_SPEED, `at ${ms} ms`).toBeCloseTo(
        dt,
        6,
      );
      last = next;
    }
  });
});

// Room (0, 0) open on its left and right: the drift sets off east, and reaches the centre of
// room (1, 0) at 8 s, coming from its left side. `sides` are room (1, 0)'s other open sides.
function eastThenAt(sides: readonly Side[]): Grid {
  return mazeWith(
    [
      join(0, 0, "right"),
      join(0, 0, "left"),
      ...sides.map((side) => join(1, 0, side)),
    ],
    [room(0, 0), room(1, 0)],
  );
}

const ARRIVE = 8000; // ms, at the centre of room (1, 0)
const AT = centre(room(1, 0));

describe("3D-5 Splash screen: the drift's room order", () => {
  it("goes straight on when it can, whatever else is open, without stopping", () => {
    const maze = eastThenAt(["right", "top", "bottom"]);
    for (const ms of [ARRIVE - 500, ARRIVE, ARRIVE + 1, ARRIVE + 1000]) {
      expectView(
        view.driftView(maze, ms),
        { x: START.x + SPEED * ms, y: START.y, heading: 0 },
        `${ms} ms`,
      );
    }
    expectView(view.driftView(maze, 2 * ARRIVE), {
      ...centre(room(2, 0)),
      heading: 0,
    });
  });

  it("turns right when it cannot go straight, before left and back", () => {
    const maze = eastThenAt(["top", "bottom"]);
    expectView(view.driftView(maze, ARRIVE + 1000), { ...AT, heading: 90 });
    // Then on south to room (1, 1), 12 cells in 6 s.
    expectView(view.driftView(maze, ARRIVE + 2000), {
      x: AT.x,
      y: AT.y + 2,
      heading: 90,
    });
    expectView(view.driftView(maze, ARRIVE + 1000 + 6000), {
      ...centre(room(1, 1)),
      heading: 90,
    });
  });

  it("turns left when it can go neither straight nor right, before back", () => {
    const maze = eastThenAt(["top"]);
    expectView(view.driftView(maze, ARRIVE + 1000), { ...AT, heading: 270 });
    expectView(view.driftView(maze, ARRIVE + 2000), {
      x: AT.x,
      y: AT.y - 2,
      heading: 270,
    });
  });

  it("turns back at a dead end, and goes back the way it came", () => {
    const maze = eastThenAt([]);
    expectView(view.driftView(maze, ARRIVE + 2000), { ...AT, heading: 180 });
    expectView(view.driftView(maze, ARRIVE + 3000), {
      x: AT.x - 2,
      y: AT.y,
      heading: 180,
    });
    // Back at room (0, 0), which is open west and east: straight on, west, to room (15, 0).
    const home = ARRIVE + 2000 + ARRIVE;
    expectView(view.driftView(maze, home), { ...START, heading: 180 });
    expectView(view.driftView(maze, home + 1000), {
      x: START.x - 2,
      y: START.y,
      heading: 180,
    });
  });

  it("turns right from north to east through heading 0", () => {
    // Room (0, 0) open only to the north: it sets off north, to room (0, 19), across the maze's
    // top edge, and arrives after 6 s; room (0, 19) is open only back south and east.
    const maze = mazeWith(
      [join(0, 0, "top"), join(0, 19, "right")],
      [room(0, 0), room(0, 19)],
    );
    const there = centre(room(0, 19));
    expectView(view.driftView(maze, 6000), { ...there, heading: 270 });
    expectView(view.driftView(maze, 6500), { ...there, heading: 315 });
    expectView(view.driftView(maze, 7000), { ...there, heading: 0 });
    expectView(view.driftView(maze, 8000), {
      x: there.x + 2,
      y: there.y,
      heading: 0,
    });
  });

  it("goes on across the maze's edges", () => {
    // North from room (0, 0) to room (0, 19) and on north to room (0, 18): the second move
    // crosses the maze's top edge, y 0, at 6.25 s.
    const maze = mazeWith(
      [join(0, 0, "top"), join(0, 19, "top")],
      [room(0, 0), room(0, 19)],
    );
    for (const ms of [6000, 6200, 6250, 6300, 7000, 12_000]) {
      expectView(
        view.driftView(maze, ms),
        { x: START.x, y: START.y - SPEED * ms, heading: 270 },
        `${ms} ms`,
      );
    }
    expectView(view.driftView(maze, 12_000), {
      ...centre(room(0, 18)),
      heading: 270,
    });
  });

  it("follows the rooms of seed 1's maze in the order straight, right, left, back", () => {
    const legs = drift(SEED_1, 120);
    // The route checked takes every kind of choice.
    for (const choice of ["straight", "right", "left", "back"] as const) {
      expect(
        legs.some((leg) => leg.choice === choice),
        `a ${choice} in the first 120 rooms`,
      ).toBe(true);
    }
    for (const leg of legs) {
      for (const share of [0, 0.25, 0.5, 0.75, 1]) {
        const ms = leg.start + share * (leg.end - leg.start);
        expectView(
          view.driftView(SEED_1, ms),
          expectedAt(legs, ms),
          `${leg.kind} (${leg.choice}) at ${ms} ms`,
        );
      }
    }
  });

  it.each([2, 3, 7, 4242])(
    "follows the same order through the maze of seed %s",
    (seed) => {
      const maze = generateMaze(seed);
      const legs = drift(maze, 60);
      for (const leg of legs) {
        for (const share of [0, 0.5]) {
          const ms = leg.start + share * (leg.end - leg.start);
          expectView(
            view.driftView(maze, ms),
            expectedAt(legs, ms),
            `seed ${seed}: ${leg.kind} (${leg.choice}) at ${ms} ms`,
          );
        }
      }
    },
  );
});

describe("3D-5 Splash screen: the drift's turn speed", () => {
  it("turns right at 90 degrees/s, standing at the room's centre", () => {
    const maze = eastThenAt(["bottom"]);
    for (const [ms, heading] of [
      [0, 0],
      [100, 9],
      [250, 22.5],
      [500, 45],
      [900, 81],
      [1000, 90],
    ] as const) {
      expectView(
        view.driftView(maze, ARRIVE + ms),
        { ...AT, heading },
        `${ms} ms into the turn`,
      );
    }
  });

  it("turns left at 90 degrees/s, anticlockwise", () => {
    const maze = eastThenAt(["top"]);
    for (const [ms, heading] of [
      [0, 0],
      [250, 337.5],
      [500, 315],
      [750, 292.5],
      [1000, 270],
    ] as const) {
      expectView(
        view.driftView(maze, ARRIVE + ms),
        { ...AT, heading },
        `${ms} ms into the turn`,
      );
    }
  });

  it("turns back clockwise at 90 degrees/s, taking 2 s", () => {
    const maze = eastThenAt([]);
    for (const [ms, heading] of [
      [0, 0],
      [500, 45],
      [1000, 90],
      [1500, 135],
      [1900, 171],
      [2000, 180],
    ] as const) {
      expectView(
        view.driftView(maze, ARRIVE + ms),
        { ...AT, heading },
        `${ms} ms into the turn`,
      );
    }
  });

  it("turns back clockwise from north, through east", () => {
    // East to room (1, 0), left to the north, to room (1, 19), a dead end, which it reaches at
    // 15 s: the turn back goes 270, 0, 90.
    const maze = mazeWith(
      [join(0, 0, "right"), join(0, 0, "left"), join(1, 0, "top")],
      [room(0, 0), room(1, 0), room(1, 19)],
    );
    const there = centre(room(1, 19));
    const arrive = ARRIVE + 1000 + 6000;
    for (const [ms, heading] of [
      [0, 270],
      [500, 315],
      [1000, 0],
      [1500, 45],
      [2000, 90],
    ] as const) {
      expectView(
        view.driftView(maze, arrive + ms),
        { ...there, heading },
        `${ms} ms into the turn`,
      );
    }
    // Then back south to room (1, 0).
    expectView(view.driftView(maze, arrive + 2000 + 6000), {
      ...AT,
      heading: 90,
    });
  });
});
