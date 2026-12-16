import { describe, expect, it } from "vitest";
import { cellAt, createGrid, type Grid, type Point } from "../../src/core/grid";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as vermazerModule from "../../src/core/vermazer";
import { WALL_X, WALL_Y } from "../../src/core/maze";
import { roomOfCell, sidesOf, type Side } from "../guide-maze";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-3, 3D-11 and 3D-12 (WP 05): the free-moving Vermazer. Its position (`vermazer.x`,
// `vermazer.y`) is the top-left corner of its 4 x 4 axis-aligned footprint, in cells, as real
// numbers with 0 <= x < width and 0 <= y < height. Its heading (`vermazer.heading`) is in
// degrees, 0 <= heading < 360: 0 toward increasing x (east), 90 toward increasing y (south),
// clockwise. The input per tick (`InputState`) is `forward` (-1, 0 or 1), `strafe` (-1, 0 or 1;
// 1 is to the right of the heading), `turn` (degrees, positive clockwise), `fast` and `fire`.
//
// In the move stage, while in play: the heading becomes (heading + turn) mod 360, 360 becoming
// 0; the move vector is forward * (cos h, sin h) + strafe * (cos(h + 90), sin(h + 90)), times
// 1/sqrt(2) when both are held, times 1/3 a tick (1/2 with fast); the move is made one axis at a
// time, x first, and an axis whose move would make the footprint overlap a wall (share an area
// with it, not only an edge or a corner) stops flush against it: x = c - 4 against a wall
// column c to the east, x = c + 1 against one to the west, likewise for y. Positions wrap.
//
// Its grid position, from `gridPosition(maze, vermazer)` in `src/core/vermazer.ts`, is
// (round(x), round(y)) with `Math.round`, wrapped into the maze.
//
// A test places the Vermazer in its own maze by copying a new game and replacing the maze and
// the Vermazer's position and heading, so any other fields keep the values a new game starts
// with. Moved positions are compared to within 1e-9 of a cell; flush stops are exact.

const SIZE = 4; // the Vermazer's footprint is SIZE x SIZE cells (2.10)
const SPEED = 1 / 3;
const FAST_SPEED = 1 / 2;
const CLOSE = 1e-9;

type Axis = -1 | 0 | 1;

function keys(input: Partial<InputState>): InputState {
  return { ...NO_INPUT, ...input };
}

const FORWARD = keys({ forward: 1 });
const FAST_FORWARD = keys({ forward: 1, fast: true });

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The distance between a and b on a wrapping axis of `size`, the short way round.
function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

// An open grid with walls on the given cells, wrapped into the grid.
function openExcept(width: number, height: number, walls: Point[]): Grid {
  const set = new Set(
    walls.map(({ x, y }) => `${mod(x, width)},${mod(y, height)}`),
  );
  return createGrid(width, height, ({ x, y }) =>
    set.has(`${x},${y}`) ? "wall" : "open",
  );
}

// An open grid with one whole wall column at x = `column` or wall row at y = `row`.
function wallColumn(width: number, height: number, column: number): Grid {
  return createGrid(width, height, ({ x }) => (x === column ? "wall" : "open"));
}

function wallRow(width: number, height: number, row: number): Grid {
  return createGrid(width, height, ({ y }) => (y === row ? "wall" : "open"));
}

// Spec 3D-3: whether the exact footprint at p overlaps a wall cell.
function overlapsWall(maze: Grid, p: Point): boolean {
  for (let y = Math.floor(p.y); y < Math.ceil(p.y + SIZE); y++) {
    for (let x = Math.floor(p.x); x < Math.ceil(p.x + SIZE); x++) {
      if (cellAt(maze, { x, y }) === "wall") return true;
    }
  }
  return false;
}

const newGame = createGame(1);

// The Vermazer alone in `maze`, at `at` facing `heading`: no nests or Mazerats, which would
// kill it (WP 11).
function place(maze: Grid, at: Point, heading = 0, skill = "A1"): GameState {
  const game = skill === "A1" ? newGame : createGame(1, skill);
  return {
    ...game,
    maze,
    vermazer: { ...game.vermazer, x: at.x, y: at.y, heading },
    nests: [],
    mazerats: [],
  };
}

function run(state: GameState, input: InputState, ticks: number): GameState {
  let current = state;
  for (let tick = 0; tick < ticks; tick++) current = step(current, input);
  return current;
}

// Expects the heading to be h, in [0, 360), to within 1e-9 of a degree.
function expectHeading(state: GameState, h: number): void {
  const { heading } = state.vermazer;
  expect(heading).toBeGreaterThanOrEqual(0);
  expect(heading).toBeLessThan(360);
  expect(Math.abs(heading - h)).toBeLessThan(CLOSE);
}

// Expects the Vermazer at p, to within 1e-9 of a cell (the short way round an edge).
function expectAt(state: GameState, p: Point): void {
  const { x, y } = state.vermazer;
  const { width, height } = state.maze;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x).toBeLessThan(width);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(y).toBeLessThan(height);
  expect(apart(x, p.x, width), `x ${x}, want ${p.x}`).toBeLessThan(CLOSE);
  expect(apart(y, p.y, height), `y ${y}, want ${p.y}`).toBeLessThan(CLOSE);
}

const field = createGrid(151, 151, () => "open");
const centre = { x: 75, y: 75 };

// Spec 3D-3: the heading of each side of a room, in the order the start heading tries them.
const SIDE_HEADINGS: readonly (readonly [Side, number])[] = [
  ["right", 0],
  ["bottom", 90],
  ["left", 180],
  ["top", 270],
];

// The heading a Vermazer starting in `game` has to have: that of its room's first open side.
function startHeading(game: GameState): number | undefined {
  const open = sidesOf(game.maze, roomOfCell(game.vermazer));
  return SIDE_HEADINGS.find(([side]) => open.includes(side))?.[1];
}

// ===========================================================================================

describe("3D-3 Input per tick", () => {
  it("is forward, strafe, turn, fast and fire, all zero or false in NO_INPUT", () => {
    expect(NO_INPUT).toEqual({
      forward: 0,
      strafe: 0,
      turn: 0,
      fast: false,
      fire: false,
    });
  });
});

describe("3D-3 Position and heading: a new game", () => {
  it.each([0, 1, 42, 123456789, 2 ** 32 - 1])(
    "starts the Vermazer at a block start position, in whole numbers, its footprint on open cells (seed %d)",
    (seed) => {
      const game = createGame(seed);
      const { x, y } = game.vermazer;
      expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(game.maze.width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(game.maze.height);
      expect(overlapsWall(game.maze, game.vermazer)).toBe(false);
      // The block start position of 2.10: 6 right and 4 down from the block's wall corner.
      expect(mod(x - WALL_X, 16)).toBe(6);
      expect(mod(y - WALL_Y, 12)).toBe(4);
    },
  );

  it.each([0, 1, 42, 123456789, 2 ** 32 - 1])(
    "starts the Vermazer facing the first open side of its room, east, south, west, north (seed %d)",
    (seed) => {
      const game = createGame(seed);
      const want = startHeading(game);
      // Every room has an open side: the rooms form a tree.
      expect(want).toBeDefined();
      expect(game.vermazer.heading).toBe(want);
    },
  );

  it.each(SIDE_HEADINGS)(
    "faces the %s side, heading %d, in a start room whose first open side it is",
    (side, heading) => {
      // A seed whose start room's first open side is this one.
      let found: GameState | undefined;
      for (let seed = 0; seed < 3000 && found === undefined; seed++) {
        const game = createGame(seed);
        const open = sidesOf(game.maze, roomOfCell(game.vermazer));
        const first = SIDE_HEADINGS.find(([s]) => open.includes(s));
        if (first?.[0] === side) found = game;
      }
      if (found === undefined) throw new Error(`No seed starts facing ${side}`);
      expect(found.vermazer.heading).toBe(heading);
    },
    60_000,
  );

  it("has the same start and heading for the same seed", () => {
    expect(createGame(77).vermazer).toEqual(createGame(77).vermazer);
    expect(createGame(77).vermazer.heading).toBe(startHeading(createGame(77)));
  });

  it("has a heading, and no wait or slide of the 2D game (3D-11)", () => {
    const game = createGame(3);
    expect(typeof game.vermazer.heading).toBe("number");
    expect(game.vermazer).not.toHaveProperty("wait");
    expect(game.motion).not.toHaveProperty("vermazer");
  });
});

describe("3D-3 Moving: turning", () => {
  it.each([
    [0, 30, 30],
    [0, -45, 315],
    [350, 20, 10],
    [10, -20, 350],
    [90, 0.25, 90.25],
    [0, 720.5, 0.5],
    [45, -1090, 35],
    [200, 500, 340],
    [123.75, -123.75, 0],
  ])("from heading %d, a turn of %d gives %d", (from, turn, want) => {
    const after = step(place(field, centre, from), keys({ turn }));
    expectHeading(after, want);
  });

  it.each([
    [359, 1],
    [270, 90],
    [90, 270],
    [300, -300],
    [180, 540],
    [90, -450],
  ])("from heading %d, a turn of %d gives 0, not 360", (from, turn) => {
    const { heading } = step(
      place(field, centre, from),
      keys({ turn }),
    ).vermazer;
    expect(heading === 0).toBe(true);
  });

  it("never gives 360, even when the sum rounds to it", () => {
    // 10 - 10.000000000000002 is about -1.8e-15, and 360 - 1.8e-15 is 360 in floating point.
    for (const [from, turn] of [
      [10, -10.000000000000002],
      [350, 10.000000000000002],
      [1e-14, -2e-14],
    ]) {
      const { heading } = step(
        place(field, centre, from),
        keys({ turn }),
      ).vermazer;
      expect(heading, `${from} + ${turn}`).toBeGreaterThanOrEqual(0);
      expect(heading, `${from} + ${turn}`).toBeLessThan(360);
      expect(apart(heading, 0, 360)).toBeLessThan(CLOSE);
    }
  });

  it("adds up small turns tick after tick", () => {
    let state = place(field, centre, 350);
    for (let tick = 0; tick < 80; tick++)
      state = step(state, keys({ turn: 0.25 }));
    expectHeading(state, 10);
  });

  it("turns without moving", () => {
    const after = step(place(field, centre, 0), keys({ turn: 77, fast: true }));
    expectHeading(after, 77);
    expect(after.vermazer.x).toBe(centre.x);
    expect(after.vermazer.y).toBe(centre.y);
  });

  it("turns before it moves: a turn of 90 from 0 with forward moves south", () => {
    const after = step(place(field, centre, 0), keys({ forward: 1, turn: 90 }));
    expectHeading(after, 90);
    expectAt(after, { x: centre.x, y: centre.y + SPEED });
  });

  it("ignores the turn, and does not move, while out of play", () => {
    const out = { ...place(field, centre, 30), respawn: 60 };
    const after = step(
      out,
      keys({ forward: 1, strafe: 1, turn: 45, fast: true }),
    );
    expect(after.respawn).toBeGreaterThan(0);
    expect(after.vermazer.heading).toBe(30);
    expect(after.vermazer.x).toBe(centre.x);
    expect(after.vermazer.y).toBe(centre.y);
    // In play, the same keys turn and move it.
    const inPlay = step(
      place(field, centre, 30),
      keys({ forward: 1, strafe: 1, turn: 45, fast: true }),
    );
    expectHeading(inPlay, 75);
    expect(inPlay.vermazer.x).not.toBe(centre.x);
  });
});

describe("3D-3 Moving: the move vector and speeds", () => {
  it("does not move while no key is held, or only fast", () => {
    expect(run(place(field, centre, 30), NO_INPUT, 60).vermazer).toEqual({
      ...newGame.vermazer,
      x: centre.x,
      y: centre.y,
      heading: 30,
    });
    const fast = run(place(field, centre, 30), keys({ fast: true }), 60);
    expect(fast.vermazer.x).toBe(centre.x);
    expect(fast.vermazer.y).toBe(centre.y);
  });

  it.each([
    ["forward", 1, 0, SPEED, 0],
    ["back", -1, 0, -SPEED, 0],
    ["strafing right (south when facing east)", 0, 1, 0, SPEED],
    ["strafing left", 0, -1, 0, -SPEED],
  ] as const)(
    "facing east, %s moves 1/3 of a cell a tick",
    (_name, forward, strafe, dx, dy) => {
      const after = step(place(field, centre, 0), keys({ forward, strafe }));
      expectAt(after, { x: centre.x + dx, y: centre.y + dy });
    },
  );

  it.each([
    ["forward", 1, 0, FAST_SPEED, 0],
    ["back", -1, 0, -FAST_SPEED, 0],
    ["strafing right", 0, 1, 0, FAST_SPEED],
    ["strafing left", 0, -1, 0, -FAST_SPEED],
  ] as const)(
    "facing east, %s with fast held moves 1/2 a cell a tick",
    (_name, forward, strafe, dx, dy) => {
      const after = step(
        place(field, centre, 0),
        keys({ forward, strafe, fast: true }),
      );
      expectAt(after, { x: centre.x + dx, y: centre.y + dy });
    },
  );

  it.each([
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const)(
    "facing east, forward %d and strafe %d at once moves 1/3 of a cell along the diagonal (1/sqrt(2) each way)",
    (forward, strafe) => {
      const after = step(place(field, centre, 0), keys({ forward, strafe }));
      const part = SPEED / Math.SQRT2;
      expectAt(after, {
        x: centre.x + forward * part,
        y: centre.y + strafe * part,
      });
    },
  );

  // Every heading, keys and speed: the move is the vector of 3D-3, and its length the speed.
  const headings = [0, 30, 45, 60, 90, 135, 200, 270, 315, 359.5];
  const pairs: [Axis, Axis][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  it.each(headings)("facing %d, every key moves by the 3D-3 vector", (h) => {
    for (const [forward, strafe] of pairs) {
      for (const fast of [false, true]) {
        const after = step(
          place(field, centre, h),
          keys({ forward, strafe, fast }),
        );
        const rad = (h * Math.PI) / 180;
        const side = ((h + 90) * Math.PI) / 180;
        const scale =
          (fast ? FAST_SPEED : SPEED) *
          (forward !== 0 && strafe !== 0 ? Math.SQRT1_2 : 1);
        const dx = (forward * Math.cos(rad) + strafe * Math.cos(side)) * scale;
        const dy = (forward * Math.sin(rad) + strafe * Math.sin(side)) * scale;
        const what = `heading ${h}, forward ${forward}, strafe ${strafe}, fast ${fast}`;
        const { x, y } = after.vermazer;
        expect(Math.abs(x - (centre.x + dx)), what).toBeLessThan(CLOSE);
        expect(Math.abs(y - (centre.y + dy)), what).toBeLessThan(CLOSE);
        expect(
          Math.hypot(x - centre.x, y - centre.y) - (fast ? FAST_SPEED : SPEED),
        ).toBeCloseTo(0, 9);
        expectHeading(after, h);
      }
    }
  });

  it("covers 20 cells in a second, and 30 with fast held (60 ticks)", () => {
    const slow = run(place(field, { x: 10, y: 10 }, 30), FORWARD, 60);
    const rad = (30 * Math.PI) / 180;
    expect(slow.vermazer.x).toBeCloseTo(10 + 20 * Math.cos(rad), 9);
    expect(slow.vermazer.y).toBeCloseTo(10 + 20 * Math.sin(rad), 9);
    const fast = run(place(field, { x: 10, y: 10 }, 30), FAST_FORWARD, 60);
    expect(fast.vermazer.x).toBeCloseTo(10 + 30 * Math.cos(rad), 9);
    expect(fast.vermazer.y).toBeCloseTo(10 + 30 * Math.sin(rad), 9);
  });

  it("moves on every tick, with no wait between steps", () => {
    let state = place(field, centre, 0);
    for (let tick = 1; tick <= 12; tick++) {
      state = step(state, FORWARD);
      expect(state.vermazer.x).toBeCloseTo(centre.x + tick * SPEED, 9);
    }
  });
});

describe("3D-3 Moving: a flush stop against a wall on each side", () => {
  it("moving east, stops at x = c - 4 against wall column c", () => {
    const maze = wallColumn(151, 151, 90);
    const after = step(place(maze, { x: 85.9, y: 75 }, 0), FORWARD);
    expect(after.vermazer.x).toBe(86);
    expect(after.vermazer.y).toBeCloseTo(75, 9);
    // Pushing on, it stays flush.
    const on = run(after, FAST_FORWARD, 10);
    expect(on.vermazer.x).toBe(86);
  });

  it("moving west, stops at x = c + 1 against wall column c", () => {
    const maze = wallColumn(151, 151, 60);
    const after = step(place(maze, { x: 61.2, y: 75 }, 180), FORWARD);
    expect(after.vermazer.x).toBe(61);
    expect(after.vermazer.y).toBeCloseTo(75, 9);
    expect(run(after, FAST_FORWARD, 10).vermazer.x).toBe(61);
  });

  it("moving south, stops at y = r - 4 against wall row r", () => {
    const maze = wallRow(151, 151, 90);
    const after = step(place(maze, { x: 75, y: 85.9 }, 90), FORWARD);
    expect(after.vermazer.y).toBe(86);
    expect(after.vermazer.x).toBeCloseTo(75, 9);
    expect(run(after, FAST_FORWARD, 10).vermazer.y).toBe(86);
  });

  it("moving north, stops at y = r + 1 against wall row r", () => {
    const maze = wallRow(151, 151, 60);
    const after = step(place(maze, { x: 75, y: 61.2 }, 270), FORWARD);
    expect(after.vermazer.y).toBe(61);
    expect(after.vermazer.x).toBeCloseTo(75, 9);
    expect(run(after, FAST_FORWARD, 10).vermazer.y).toBe(61);
  });

  it("moving back or strafing into a wall stops flush the same way", () => {
    const east = wallColumn(151, 151, 90);
    // Facing west, back moves east.
    expect(
      step(place(east, { x: 85.9, y: 75 }, 180), keys({ forward: -1 })).vermazer
        .x,
    ).toBe(86);
    // Facing north, strafing right moves east.
    expect(
      step(place(east, { x: 85.9, y: 75 }, 270), keys({ strafe: 1 })).vermazer
        .x,
    ).toBe(86);
  });

  it("is stopped by a single wall cell that the footprint would overlap", () => {
    const maze = openExcept(151, 151, [{ x: 90, y: 78 }]);
    // Rows 75.5 to 79.5 overlap row 78.
    const after = step(place(maze, { x: 85.9, y: 75.5 }, 0), FAST_FORWARD);
    expect(after.vermazer.x).toBe(86);
  });

  it("passes a wall cell it would only touch along an edge or at a corner", () => {
    const maze = openExcept(151, 151, [{ x: 90, y: 78 }]);
    // Rows 74 to 78 end where row 78 begins: they share only an edge with it.
    const by = run(place(maze, { x: 85.9, y: 74 }, 0), FAST_FORWARD, 4);
    expectAt(by, { x: 87.9, y: 74 });
    // Flush beside a wall column, it moves along it.
    const along = run(
      place(wallColumn(151, 151, 90), { x: 86, y: 75 }, 90),
      FORWARD,
      6,
    );
    expectAt(along, { x: 86, y: 77 });
  });

  it("never lets the exact footprint overlap a wall while pushing into one at any heading", () => {
    const maze = openExcept(151, 151, [
      { x: 80, y: 74 },
      { x: 80, y: 75 },
      { x: 76, y: 80 },
      { x: 70, y: 76 },
      { x: 74, y: 70 },
    ]);
    let moved = 0;
    for (let h = 0; h < 360; h += 7.5) {
      let state = place(maze, { x: 75, y: 75 }, h);
      for (let tick = 0; tick < 30; tick++) {
        const before = state.vermazer;
        state = step(state, FAST_FORWARD);
        expect(overlapsWall(maze, state.vermazer), `heading ${h}`).toBe(false);
        if (state.vermazer.x !== before.x || state.vermazer.y !== before.y) {
          moved++;
        }
      }
    }
    // Guard: it did move, and reached the walls.
    expect(moved).toBeGreaterThan(48 * 5);
  });
});

describe("3D-3 Moving: sliding along a wall at 30 and 60 degrees", () => {
  it.each([
    [30, Math.sin((30 * Math.PI) / 180) * SPEED],
    [60, Math.sin((60 * Math.PI) / 180) * SPEED],
  ])("facing %d into a wall to the east, it slides south along it", (h, dy) => {
    let state = place(wallColumn(151, 151, 90), { x: 86, y: 75 }, h);
    for (let tick = 1; tick <= 6; tick++) {
      state = step(state, FORWARD);
      expect(state.vermazer.x).toBe(86);
      expect(state.vermazer.y).toBeCloseTo(75 + tick * dy, 9);
    }
  });

  it.each([
    [30, Math.cos((30 * Math.PI) / 180) * SPEED],
    [60, Math.cos((60 * Math.PI) / 180) * SPEED],
  ])("facing %d into a wall to the south, it slides east along it", (h, dx) => {
    let state = place(wallRow(151, 151, 90), { x: 75, y: 86 }, h);
    for (let tick = 1; tick <= 6; tick++) {
      state = step(state, FORWARD);
      expect(state.vermazer.y).toBe(86);
      expect(state.vermazer.x).toBeCloseTo(75 + tick * dx, 9);
    }
  });

  it.each([
    [210, 60, "west", "north"],
    [240, 60, "west", "north"],
  ])(
    "facing %d into a wall column at %d to the %s, it slides %s along it",
    (h, column) => {
      let state = place(
        wallColumn(151, 151, column),
        { x: column + 1, y: 75 },
        h,
      );
      const dy = Math.sin((h * Math.PI) / 180) * SPEED;
      for (let tick = 1; tick <= 6; tick++) {
        state = step(state, FORWARD);
        expect(state.vermazer.x).toBe(column + 1);
        expect(state.vermazer.y).toBeCloseTo(75 + tick * dy, 9);
      }
    },
  );

  it("coming at 30 degrees from further off, it reaches the wall, stops flush and slides on", () => {
    const rad = (30 * Math.PI) / 180;
    let state = place(wallColumn(151, 151, 90), { x: 85, y: 75 }, 30);
    let flush = 0;
    for (let tick = 1; tick <= 12; tick++) {
      state = step(state, FORWARD);
      const free = 85 + tick * Math.cos(rad) * SPEED;
      if (free < 86) {
        expect(state.vermazer.x).toBeCloseTo(free, 9);
      } else {
        expect(state.vermazer.x).toBe(86);
        flush++;
      }
      expect(state.vermazer.y).toBeCloseTo(
        75 + tick * Math.sin(rad) * SPEED,
        9,
      );
    }
    expect(flush).toBeGreaterThan(0);
  });

  it("moves x first, then y: at a wall corner ahead on the diagonal", () => {
    // Facing 45 with fast held, from (25.9, 19.9) the move is about (0.354, 0.354). The x move
    // (rows 19.9 to 23.9) misses the wall cell (30, 24); the y move, from the new x, would
    // overlap it, so y stops flush at 20. Moving y first would end at x = 26 instead.
    const maze = openExcept(64, 48, [{ x: 30, y: 24 }]);
    const after = step(
      place(maze, { x: 25.9, y: 19.9 }, 45),
      keys({ forward: 1, fast: true }),
    );
    expect(after.vermazer.x).toBeCloseTo(25.9 + FAST_SPEED * Math.SQRT1_2, 9);
    expect(after.vermazer.y).toBe(20);
  });
});

describe("2.1 Maze / 3D-3: the footprint cannot pass through a corner gap", () => {
  // Wall cells at (30, 20) and (26, 24): from (26, 20) the footprint has room one cell down and
  // right, but not right or down: a corner gap (2.1).
  const maze = openExcept(64, 48, [
    { x: 30, y: 20 },
    { x: 26, y: 24 },
  ]);

  it.each([20, 45, 70])(
    "facing %d into the gap, it stops flush at (26, 20) and stays there",
    (h) => {
      let state = place(maze, { x: 25.9, y: 19.9 }, h);
      for (let tick = 0; tick < 60; tick++) {
        state = step(state, keys({ forward: 1, fast: tick % 2 === 0 }));
        expect(state.vermazer.x).toBeLessThanOrEqual(26);
        expect(state.vermazer.y).toBeLessThanOrEqual(20);
      }
      expect(state.vermazer.x).toBe(26);
      expect(state.vermazer.y).toBe(20);
    },
  );

  it("never gets past it with forward and strafe at once, turning a little each tick", () => {
    let state = place(maze, { x: 24, y: 18 }, 0);
    for (let tick = 0; tick < 240; tick++) {
      state = step(
        state,
        keys({ forward: 1, strafe: 1, turn: tick % 20 < 10 ? 1 : -1 }),
      );
      expect(state.vermazer.x).toBeLessThanOrEqual(26);
      expect(state.vermazer.y).toBeLessThanOrEqual(20);
      expect(overlapsWall(maze, state.vermazer)).toBe(false);
    }
    // It got to the gap, and stopped there.
    expect(state.vermazer.x).toBe(26);
    expect(state.vermazer.y).toBe(20);
  });
});

describe("3D-3 Moving: wrap-around at all four edges", () => {
  const open = createGrid(64, 48, () => "open");

  it.each([
    ["east", { x: 63.8, y: 20 }, 0, { x: 0.3, y: 20 }],
    ["west", { x: 0.2, y: 20 }, 180, { x: 63.7, y: 20 }],
    ["south", { x: 30, y: 47.8 }, 90, { x: 30, y: 0.3 }],
    ["north", { x: 30, y: 0.2 }, 270, { x: 30, y: 47.7 }],
  ] as const)("over the %s edge", (_name, from, h, to) => {
    const after = step(place(open, from, h), FAST_FORWARD);
    expectAt(after, to);
  });

  it("over a corner, both at once", () => {
    const after = step(
      place(open, { x: 63.8, y: 47.8 }, 45),
      keys({ forward: 1, fast: true }),
    );
    const d = FAST_SPEED * Math.SQRT1_2;
    expectAt(after, { x: mod(63.8 + d, 64), y: mod(47.8 + d, 48) });
  });

  it.each([
    ["east", wallColumn(64, 48, 2), { x: 61.9, y: 20 }, 0, { x: 62, y: 20 }],
    ["west", wallColumn(64, 48, 63), { x: 0.4, y: 20 }, 180, { x: 0, y: 20 }],
    ["south", wallRow(64, 48, 2), { x: 30, y: 45.9 }, 90, { x: 30, y: 46 }],
    ["north", wallRow(64, 48, 47), { x: 30, y: 0.4 }, 270, { x: 30, y: 0 }],
  ] as const)(
    "stops flush against a wall across the %s edge",
    (_name, maze, from, h, to) => {
      const after = step(place(maze, from, h), FAST_FORWARD);
      expectAt(after, to);
      // Exactly flush (0 and -0 both count as 0).
      const flush = h === 0 || h === 180 ? after.vermazer.x : after.vermazer.y;
      expect(flush === (h === 0 || h === 180 ? to.x : to.y)).toBe(true);
    },
  );

  it.each([
    [{ x: 0, y: 20 }, 90],
    [{ x: 0, y: 20 }, 270],
    [{ x: 30, y: 0 }, 0],
    [{ x: 30, y: 0 }, 180],
  ])(
    "keeps 0 <= x < width and 0 <= y < height when moving along an edge (%o, heading %d)",
    (from, h) => {
      let state = place(open, from, h);
      for (let tick = 0; tick < 30; tick++) {
        state = step(state, FORWARD);
        const { x, y } = state.vermazer;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThan(64);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThan(48);
      }
      // 30 ticks at 1/3 of a cell: 10 cells along the edge.
      const rad = (h * Math.PI) / 180;
      expectAt(state, {
        x: mod(from.x + 10 * Math.cos(rad), 64),
        y: mod(from.y + 10 * Math.sin(rad), 48),
      });
    },
  );

  it("goes round and round a small field on a straight line", () => {
    const rad = (30 * Math.PI) / 180;
    let state = place(open, { x: 10, y: 10 }, 30);
    for (let tick = 1; tick <= 600; tick++) {
      state = step(state, FAST_FORWARD);
      expectAt(state, {
        x: mod(10 + tick * FAST_SPEED * Math.cos(rad), 64),
        y: mod(10 + tick * FAST_SPEED * Math.sin(rad), 48),
      });
    }
  });
});

describe("3D-3 Position and heading: the grid position", () => {
  const maze = createGrid(256, 240, () => "open");

  it.each([
    [
      { x: 10, y: 20 },
      { x: 10, y: 20 },
    ],
    [
      { x: 10.4999, y: 20.5 },
      { x: 10, y: 21 },
    ],
    [
      { x: 10.5, y: 20.4999 },
      { x: 11, y: 20 },
    ],
    [
      { x: 0.2, y: 0.49 },
      { x: 0, y: 0 },
    ],
    [
      { x: 255.4, y: 239.4 },
      { x: 255, y: 239 },
    ],
    [
      { x: 255.5, y: 239.5 },
      { x: 0, y: 0 },
    ],
    [
      { x: 255.9, y: 100.5 },
      { x: 0, y: 101 },
    ],
  ])("of %o is %o: rounded with Math.round, wrapped", (p, want) => {
    expect(vermazerModule.gridPosition(maze, p)).toEqual(want);
  });

  it("is what the game reads for the Vermazer's position after it moved", () => {
    const state = run(place(field, centre, 0), FORWARD, 2);
    expect(state.vermazer.x).toBeCloseTo(centre.x + 2 * SPEED, 9);
    expect(vermazerModule.gridPosition(state.maze, state.vermazer)).toEqual({
      x: centre.x + 1,
      y: centre.y,
    });
  });
});

describe("3D-12 Interim behaviour: until WP 07, deadly walls block like walls", () => {
  it.each(["M1", "R5", "Z9"])(
    "at %s, a Vermazer pushing into a wall stops flush and stays in play",
    (skill) => {
      const maze = wallColumn(151, 151, 90);
      const start = place(maze, { x: 85.9, y: 75 }, 0, skill);
      expect(start.skill).toBe(skill);
      let state = start;
      for (let tick = 0; tick < 20; tick++) {
        state = step(
          state,
          keys({ forward: 1, strafe: tick % 2 === 0 ? 0 : 1 }),
        );
        expect(state.vermazer.x).toBe(86);
        expect(state.respawn).toBe(0);
        expect(state.lives).toBe(start.lives);
      }
    },
  );

  it("moves the same at M as at A, wall for wall", () => {
    const maze = openExcept(64, 48, [
      { x: 30, y: 20 },
      { x: 26, y: 24 },
      { x: 20, y: 30 },
    ]);
    let a = place(maze, { x: 22, y: 22 }, 10);
    let m = place(maze, { x: 22, y: 22 }, 10, "M5");
    for (let tick = 0; tick < 120; tick++) {
      const input = keys({
        forward: 1,
        strafe: tick % 40 < 20 ? 1 : -1,
        turn: 3,
        fast: tick % 3 === 0,
      });
      a = step(a, input);
      m = step(m, input);
      expect(m.vermazer).toEqual(a.vermazer);
      expect(m.lives).toBe(a.lives);
    }
    // Guard: it moved about, into the walls of the corner gap.
    expect(a.vermazer.x).not.toBe(22);
    expectHeading(a, 10);
  });
});

describe("4.3 step(state, input) with movement", () => {
  it("does not change the state it is given", () => {
    const state = place(field, centre, 30);
    const before = structuredClone(state);
    step(state, keys({ forward: 1, strafe: -1, turn: 12, fast: true }));
    expect(state).toEqual(before);
  });

  it("does not change the input it is given", () => {
    const input = keys({ forward: 1, strafe: -1, turn: 12, fast: true });
    const before = structuredClone(input);
    step(place(field, centre), input);
    expect(input).toEqual(before);
  });

  it("gives the same next state for the same state and input", () => {
    let a = createGame(21);
    let b = createGame(21);
    for (let tick = 0; tick < 240; tick++) {
      const input = keys({
        forward: ([1, 0, -1] as const)[Math.floor(tick / 20) % 3],
        strafe: ([0, 1, -1, 0] as const)[Math.floor(tick / 15) % 4],
        turn: (tick % 7) - 3,
        fast: tick % 3 === 0,
      });
      a = step(a, input);
      b = step(b, input);
    }
    expect(a).toEqual(b);
  });

  it("keeps the maze unchanged while the Vermazer moves", () => {
    const game = createGame(4);
    let state = game;
    for (let tick = 0; tick < 480; tick++) {
      state = step(
        state,
        keys({ forward: 1, turn: tick % 60 === 0 ? 45 : 0, fast: true }),
      );
    }
    expect(state.maze).toEqual(game.maze);
  });
});
