import { describe, expect, it } from "vitest";
import { cellAt, createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  step as stepGame,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-3 (Moving, step 3), 2.2, 2.4, 2.6 and 3D-12.1 WP 07: deadly walls for the
// free-moving Vermazer.
//
// - The Vermazer's position (`vermazer.x`, `vermazer.y`) is the top-left corner of its 4 x 4
//   axis-aligned footprint, as real numbers; its heading (`vermazer.heading`) is in degrees, 0
//   east (toward increasing x), 90 south, clockwise. The input per tick is `forward`, `strafe`,
//   `turn`, `fast` and `fire` (3D-3, Input per tick).
// - In the Vermazer-move stage of a tick (2.4), in play: the heading turns by `turn`; the move
//   vector is forward * (cos h, sin h) + strafe * (cos(h + 90), sin(h + 90)), times 1/sqrt(2)
//   when both are held, times 1/3 a tick (1/2 with fast); the move is made one axis at a time,
//   x first, then y. On an axis, if the footprint at the new place overlaps a wall cell (shares
//   an area greater than zero with it, with wrap-around), then:
//   - with deadly walls off (letters A to L, 2.6), it stops flush against the wall on that axis
//     and the other axis still moves, so it slides;
//   - with deadly walls on (letters M to Z), the Vermazer touches the wall: it dies on that tick
//     where it stood at the start of the tick and makes no part of the move, on either axis.
//     The turn is still made. Passing next to a wall, flush or not, is not touching, and a
//     tick with no move (no forward and no strafe) never touches.
// - A Vermazer that dies loses one life (`state.lives`) and is out of play at once
//   (`state.respawn` above 0) for the rest of the tick: no ghost is blocked by it or draws a
//   burst chance, and it does not fire (2.4). While out of play the turn is ignored and it does
//   not move. It comes back on the 120th tick after the tick it died (2.2), at the block farthest
//   from the grid position where it died.
//
// M1 has deadly walls and no other feature, and the same accuracy (3) as B1, which has no
// feature at all; O1 is D1 (ghosts, the same burst chance) with deadly walls. A test places the
// Vermazer in a maze of its own by copying a new game, as in tests/unit/vermazer.test.ts, with
// no nests or Mazerats unless it names them. Positions after a death are compared exactly, as
// the Vermazer makes no part of the move; positions after a move to within 1e-9 of a cell.

type Dir = readonly [dx: -1 | 0 | 1, dy: -1 | 0 | 1];
type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type Shot = GameState["mazeratShots"][number];

const SIZE = 4; // the Vermazer's footprint is SIZE x SIZE cells (2.10)
const SPEED = 1 / 3;
const FAST_SPEED = 1 / 2;
const CLOSE = 1e-9;
const RESPAWN_TICKS = 120; // 2.2: it comes back 120 ticks after the tick it died on
const BLOCK_W = 16; // 2.10: a block is 16 x 12 cells
const BLOCK_H = 12;
const PATIENCE = 10 * 60 * 60; // ten minutes of ticks, the longest a test waits for a spawn
const NEVER = Number.MAX_SAFE_INTEGER; // a nest's wait that never runs out

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
// Spec 2.6: the letters with deadly walls.
const DEADLY = [..."MNOPQRSTUVWXYZ"];

const LEFT: Dir = [-1, 0];
const RIGHT: Dir = [1, 0];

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

function where(p: Point): Point {
  return { x: p.x, y: p.y };
}

function rad(h: number): number {
  return (h * Math.PI) / 180;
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

// An open grid with one whole wall column at x = `column`, or wall row at y = `row`.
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

// --- The PRNG ------------------------------------------------------------------------------

function values(rng: Rng, n: number): number[] {
  const result: number[] = [];
  let r = rng;
  for (let i = 0; i < n; i++) {
    let v: number;
    [v, r] = nextFloat(r);
    result.push(v);
  }
  return result;
}

// How many draws lead from `before` to `after`; -1 if not 0 to 64.
function drawsUsed(before: Rng, after: Rng): number {
  let r = before;
  for (let n = 0; n <= 64; n++) {
    if (r.state === after.state) return n;
    r = nextFloat(r)[1];
  }
  return -1;
}

const found = new Map<string, Rng>();

// A PRNG whose next values lie in the given ranges [from, to), one range per draw.
function rngIn(...ranges: (readonly [number, number])[]): Rng {
  const key = JSON.stringify(ranges);
  const known = found.get(key);
  if (known !== undefined) return known;
  for (let seed = 0; seed < 20_000_000; seed++) {
    const rng = createRng(seed);
    const v = values(rng, ranges.length);
    if (ranges.every(([from, to], i) => v[i] >= from && v[i] < to)) {
      found.set(key, rng);
      return rng;
    }
  }
  throw new Error(`No PRNG state for ${key}`);
}

const TINY = [0, 1 / 4096] as const; // below every burst chance

// --- Games ---------------------------------------------------------------------------------

const games = new Map<string, GameState>();

function game(seed: number, skill: string): GameState {
  const key = `${seed} ${skill}`;
  let g = games.get(key);
  if (g === undefined) {
    g = createGame(seed, skill);
    games.set(key, g);
  }
  return g;
}

interface Setup {
  readonly skill?: string;
  readonly maze?: Grid;
  readonly at: Point;
  readonly heading?: number;
  readonly mazerats?: readonly Mazerat[];
  readonly ghosts?: readonly Ghost[];
  readonly mazeratShots?: readonly Shot[];
  readonly rng?: Rng;
  readonly lives?: number;
}

// A game at `skill` (M1 if not given) in `maze` (an open 256 x 240 field if not given), the
// Vermazer in play at `at` facing `heading` (0 if not given), and nothing else but what the
// setup names.
function arena(setup: Setup): GameState {
  const g = game(1, setup.skill ?? "M1");
  return {
    ...g,
    maze: setup.maze ?? openField,
    vermazer: {
      ...g.vermazer,
      x: setup.at.x,
      y: setup.at.y,
      heading: setup.heading ?? 0,
    },
    nests: [],
    mazerats: setup.mazerats ?? [],
    ghosts: setup.ghosts ?? [],
    shots: [],
    mazeratShots: setup.mazeratShots ?? [],
    rng: setup.rng ?? g.rng,
    respawn: 0,
    lives: setup.lives ?? g.lives,
  };
}

const openField = createGrid(256, 240, () => "open");

function run(state: GameState, input: InputState, ticks: number): GameState {
  let current = state;
  for (let t = 0; t < ticks; t++) current = step(current, input);
  return current;
}

// Expects `after` to be `before`'s Vermazer killed by a wall on this tick: where it stood, its
// heading turned by `turn`, one life fewer, out of play.
function expectDied(before: GameState, after: GameState, turn = 0): void {
  expect(where(after.vermazer), "where it stood").toEqual(
    where(before.vermazer),
  );
  expect(after.vermazer.x).toBe(before.vermazer.x);
  expect(after.vermazer.y).toBe(before.vermazer.y);
  const heading = mod(before.vermazer.heading + turn, 360);
  expect(
    apart(after.vermazer.heading, heading, 360),
    `heading ${after.vermazer.heading}, want ${heading}`,
  ).toBeLessThan(CLOSE);
  expect(after.vermazer.heading).toBeGreaterThanOrEqual(0);
  expect(after.vermazer.heading).toBeLessThan(360);
  expect(after.lives).toBe(before.lives - 1);
  expect(after.respawn).toBeGreaterThan(0);
}

// Expects `after` to be in play with no life lost, the Vermazer at p (to within 1e-9).
function expectAlive(before: GameState, after: GameState, p: Point): void {
  expect(after.respawn, "in play").toBe(0);
  expect(after.lives).toBe(before.lives);
  const { width, height } = after.maze;
  expect(
    apart(after.vermazer.x, p.x, width),
    `x ${after.vermazer.x}, want ${p.x}`,
  ).toBeLessThan(CLOSE);
  expect(
    apart(after.vermazer.y, p.y, height),
    `y ${after.vermazer.y}, want ${p.y}`,
  ).toBeLessThan(CLOSE);
}

let mazeratTemplate: Mazerat | undefined;

// A Mazerat that has just appeared, spawned by a lone nest in an open room.
function newMazerat(): Mazerat {
  if (mazeratTemplate !== undefined) return mazeratTemplate;
  const room = createGrid(64, 48, ({ x, y }) =>
    x === 0 || y === 0 ? "wall" : "open",
  );
  const g = createGame(1, "A9");
  let state: GameState = {
    ...g,
    maze: room,
    vermazer: { ...g.vermazer, x: 4, y: 4 },
    nests: [{ ...g.nests[0], x: 40, y: 30, hits: 0 }],
    mazerats: [],
    shots: [],
    mazeratShots: [],
  };
  for (let t = 0; t < PATIENCE && state.mazerats.length === 0; t++) {
    state = step(state, NO_INPUT);
  }
  if (state.mazerats.length === 0) throw new Error("No Mazerat appeared");
  mazeratTemplate = state.mazerats[0];
  return mazeratTemplate;
}

// A Mazerat at `p` going d, that takes its first step on the next tick.
function mazerat(p: Point, [dx, dy]: Dir): Mazerat {
  return { ...newMazerat(), x: p.x, y: p.y, dx, dy, turn: 1 };
}

let ghostTemplate: Ghost | undefined;

// A ghost that appeared from a Mazerat hit on its spear half at D1, two ticks later, so that it
// steps on the next tick (2.4).
function readyGhost(): Ghost {
  if (ghostTemplate !== undefined) return ghostTemplate;
  const at = { x: 150, y: 150 };
  const g = game(1, "D1");
  // A Mazerat going right faces left; its right half, its spear half, is under a Vermazer's
  // shot that already covers it.
  let state: GameState = {
    ...g,
    maze: openField,
    vermazer: { ...g.vermazer, x: 20, y: 20 },
    nests: [],
    mazerats: [mazerat(at, RIGHT)],
    ghosts: [],
    shots: [{ x: at.x + 2, y: at.y, dx: 0, dy: 1 }],
    mazeratShots: [],
    respawn: 0,
  };
  state = step(state, NO_INPUT);
  if (state.ghosts.length !== 1) {
    throw new Error("No ghost appeared from a hit on a Mazerat's spear half");
  }
  state = run(state, NO_INPUT, 2);
  ghostTemplate = state.ghosts[0];
  return ghostTemplate;
}

// A ghost at `p` going d that steps on the next tick, not in straight mode.
function ghost(p: Point, [dx, dy]: Dir): Ghost {
  return { ...readyGhost(), x: p.x, y: p.y, dx, dy, turn: 1, straight: false };
}

// ===========================================================================================

// A wall column at x = 90 to the east and one at x = 60 to the west; a wall row at y = 90 to
// the south and one at y = 60 to the north. From (85.9, 75), (61.1, 75), (75, 85.9) and
// (75, 61.1), a third of a cell straight at the wall overlaps it.
const EAST = wallColumn(151, 151, 90);
const WEST = wallColumn(151, 151, 60);
const SOUTH = wallRow(151, 151, 90);
const NORTH = wallRow(151, 151, 60);

const NEAR_EAST = { x: 85.9, y: 75 };
const NEAR_WEST = { x: 61.1, y: 75 };
const NEAR_SOUTH = { x: 75, y: 85.9 };
const NEAR_NORTH = { x: 75, y: 61.1 };

describe("3D-3 Moving: with deadly walls on, moving into a wall on x kills where the Vermazer stood", () => {
  it.each([
    ["east", 0, EAST, NEAR_EAST],
    ["west", 180, WEST, NEAR_WEST],
  ] as const)(
    "moving %s (heading %d) into a wall column, it dies on that tick, losing one life",
    (_name, heading, maze, at) => {
      const state = arena({ maze, at, heading });
      // Guard: a third of a cell on, the footprint overlaps the wall.
      const dx = Math.cos(rad(heading)) * SPEED;
      expect(overlapsWall(maze, { x: at.x + dx, y: at.y })).toBe(true);
      expectDied(state, step(state, FORWARD));
    },
  );

  it.each([
    ["east", 30, EAST, NEAR_EAST],
    ["east", 60, EAST, NEAR_EAST],
    ["east", 330, EAST, NEAR_EAST],
    ["west", 150, WEST, NEAR_WEST],
    ["west", 210, WEST, NEAR_WEST],
    ["west", 240, WEST, NEAR_WEST],
  ] as const)(
    "moving %s into a wall column at heading %d, it dies there and does not slide along it",
    (_name, heading, maze, at) => {
      const state = arena({ maze, at, heading });
      expectDied(state, step(state, FORWARD));
    },
  );

  it("dies when already flush against the wall and pushing into it", () => {
    const state = arena({ maze: EAST, at: { x: 86, y: 75 } });
    expectDied(state, step(state, FORWARD));
    const west = arena({ maze: WEST, at: { x: 61, y: 75 }, heading: 180 });
    expectDied(west, step(west, FORWARD));
  });

  it("dies moving back, or strafing, into the wall, and with fast held", () => {
    // Facing west, back moves east.
    const back = arena({ maze: EAST, at: NEAR_EAST, heading: 180 });
    expectDied(back, step(back, keys({ forward: -1 })));
    // Facing north, strafing right moves east.
    const strafe = arena({ maze: EAST, at: NEAR_EAST, heading: 270 });
    expectDied(strafe, step(strafe, keys({ strafe: 1 })));
    // Forward and strafe at once, 1/sqrt(2) each way: facing east, forward and right.
    const both = arena({ maze: EAST, at: NEAR_EAST });
    expectDied(both, step(both, keys({ forward: 1, strafe: 1 })));
    const fast = arena({ maze: EAST, at: NEAR_EAST });
    expectDied(fast, step(fast, FAST_FORWARD));
  });

  it("dies when the footprint would overlap a single wall cell by a part of a row", () => {
    // Rows 75.5 to 79.5 cover half of row 79.
    const maze = openExcept(151, 151, [{ x: 90, y: 79 }]);
    const state = arena({ maze, at: { x: 85.9, y: 75.5 } });
    expectDied(state, step(state, FAST_FORWARD));
  });
});

describe("3D-3 Moving: with deadly walls on, moving into a wall on y kills where the Vermazer stood", () => {
  it.each([
    ["south", 90, SOUTH, NEAR_SOUTH],
    ["north", 270, NORTH, NEAR_NORTH],
  ] as const)(
    "moving %s (heading %d) into a wall row, it dies on that tick, losing one life",
    (_name, heading, maze, at) => {
      const state = arena({ maze, at, heading });
      expectDied(state, step(state, FORWARD));
    },
  );

  it.each([
    ["south", 30, SOUTH, NEAR_SOUTH],
    ["south", 60, SOUTH, NEAR_SOUTH],
    ["south", 120, SOUTH, NEAR_SOUTH],
    ["north", 240, NORTH, NEAR_NORTH],
    ["north", 300, NORTH, NEAR_NORTH],
    ["north", 330, NORTH, NEAR_NORTH],
  ] as const)(
    "moving %s into a wall row at heading %d, it dies there: the x part, made first, is not kept",
    (_name, heading, maze, at) => {
      const state = arena({ maze, at, heading });
      // Guard: the x part alone is free, and the y part from there overlaps the wall.
      const dx = Math.cos(rad(heading)) * SPEED;
      const dy = Math.sin(rad(heading)) * SPEED;
      expect(Math.abs(dx)).toBeGreaterThan(0.05);
      expect(overlapsWall(maze, { x: at.x + dx, y: at.y })).toBe(false);
      expect(overlapsWall(maze, { x: at.x + dx, y: at.y + dy })).toBe(true);
      expectDied(state, step(state, FORWARD));
    },
  );

  it("dies when already flush against the wall row and pushing into it", () => {
    const south = arena({ maze: SOUTH, at: { x: 75, y: 86 }, heading: 90 });
    expectDied(south, step(south, FORWARD));
    const north = arena({ maze: NORTH, at: { x: 75, y: 61 }, heading: 270 });
    expectDied(north, step(north, FORWARD));
  });

  it("dies strafing into a wall row", () => {
    // Facing east, strafing right moves south.
    const state = arena({ maze: SOUTH, at: NEAR_SOUTH });
    expectDied(state, step(state, keys({ strafe: 1 })));
  });
});

describe("3D-3 Moving: with deadly walls on, moving at an angle into a wall", () => {
  it.each([45, 20, 70])(
    "at heading %d into a corner whose two walls it would both overlap, it dies where it stood",
    (heading) => {
      const maze = createGrid(151, 151, ({ x, y }) =>
        x === 90 || y === 90 ? "wall" : "open",
      );
      const state = arena({ maze, at: { x: 85.9, y: 85.9 }, heading });
      expectDied(state, step(state, FORWARD));
    },
  );

  it("moves x first: a wall cell that only the x part's footprint overlaps kills; one that only a y-first move would overlap does not", () => {
    // Facing 45 with fast held, from (25.9, 19.9) the move is about (0.354, 0.354). The x
    // part, on rows 19 to 23, newly covers column 30, so it touches (30, 19); moving y first,
    // it would miss it, and the end place (26.254, 20.254) is clear of it.
    const d = FAST_SPEED * Math.SQRT1_2;
    const xFirst = openExcept(64, 48, [{ x: 30, y: 19 }]);
    expect(overlapsWall(xFirst, { x: 25.9 + d, y: 19.9 + d })).toBe(false);
    const state = arena({
      maze: xFirst,
      at: { x: 25.9, y: 19.9 },
      heading: 45,
    });
    expectDied(state, step(state, FAST_FORWARD));
    // The y part, from columns 26 to 30, is clear of (25, 24); moving y first, from columns
    // 25 to 29, it would touch it.
    const yFirst = openExcept(64, 48, [{ x: 25, y: 24 }]);
    const clear = arena({
      maze: yFirst,
      at: { x: 25.9, y: 19.9 },
      heading: 45,
    });
    expectAlive(clear, step(clear, FAST_FORWARD), {
      x: 25.9 + d,
      y: 19.9 + d,
    });
  });

  it("dies stepping toward a corner gap (2.1), where with deadly walls off it stops flush", () => {
    // Wall cells at (30, 20) and (26, 24): the footprint from (25.9, 19.9) facing 45 overlaps
    // (30, 20) on its x part.
    const maze = openExcept(64, 48, [
      { x: 30, y: 20 },
      { x: 26, y: 24 },
    ]);
    const at = { x: 25.9, y: 19.9 };
    const state = arena({ maze, at, heading: 45 });
    expectDied(state, step(state, FORWARD));
    const off = arena({ skill: "B1", maze, at, heading: 45 });
    expectAlive(off, run(off, FORWARD, 30), { x: 26, y: 20 });
  });
});

describe("3D-3 Moving: with deadly walls on, the turn is still made on the tick it dies", () => {
  it.each([
    [0, 20, 20],
    [10, -40, 330],
    [350, 30, 20],
    [60, -60, 0],
    [300, 60, 0],
  ])(
    "from heading %d with a turn of %d, it dies facing %d",
    (from, turn, want) => {
      // Flush against a wall column to the east: every heading after the turn has an eastward
      // part.
      const state = arena({ maze: EAST, at: { x: 86, y: 75 }, heading: from });
      const after = step(state, keys({ forward: 1, turn }));
      expectDied(state, after, turn);
      expect(apart(after.vermazer.heading, want, 360)).toBeLessThan(CLOSE);
    },
  );

  it("turns before it moves: flush along a wall, a turn toward it kills, a turn away does not", () => {
    // Flush against the wall column to the east, facing south, along it.
    const at = { x: 86, y: 75 };
    const toward = arena({ maze: EAST, at, heading: 90 });
    const dead = step(toward, keys({ forward: 1, turn: -90 }));
    expectDied(toward, dead, -90);
    expect(dead.vermazer.heading).toBe(0);
    // Turned the other way, to 180, it moves west, away from the wall.
    const away = arena({ maze: EAST, at, heading: 90 });
    const after = step(away, keys({ forward: 1, turn: 90 }));
    expectAlive(away, after, { x: 86 - SPEED, y: 75 });
    expect(after.vermazer.heading).toBe(180);
  });

  it("dies with a large turn, made mod 360", () => {
    const state = arena({ maze: EAST, at: { x: 86, y: 75 }, heading: 0 });
    const after = step(state, keys({ forward: 1, turn: 725 }));
    expectDied(state, after, 725);
    expect(apart(after.vermazer.heading, 5, 360)).toBeLessThan(CLOSE);
  });
});

describe("3D-3 Moving: with deadly walls on, passing next to a wall is not touching", () => {
  // Each case moves along a wall, flush to it, for 30 ticks; the wall is deadly, as the last
  // tick, turned 90 degrees toward the wall, shows.
  it.each([
    ["south along a wall column to the east", 90, -90, EAST, { x: 86, y: 75 }],
    ["north along a wall column to the east", 270, 90, EAST, { x: 86, y: 75 }],
    ["south along a wall column to the west", 90, 90, WEST, { x: 61, y: 75 }],
    ["north along a wall column to the west", 270, -90, WEST, { x: 61, y: 75 }],
    ["east along a wall row to the south", 0, 90, SOUTH, { x: 75, y: 86 }],
    ["west along a wall row to the south", 180, -90, SOUTH, { x: 75, y: 86 }],
    ["east along a wall row to the north", 0, -90, NORTH, { x: 75, y: 61 }],
    ["west along a wall row to the north", 180, 90, NORTH, { x: 75, y: 61 }],
  ] as const)(
    "moving %s (heading %d), flush to it, for 30 ticks, it lives and moves 10 cells",
    (_name, heading, toward, maze, at) => {
      let state = arena({ maze, at, heading });
      const start = state;
      for (let tick = 1; tick <= 30; tick++) {
        state = step(state, FORWARD);
        expect(state.respawn, `tick ${tick}`).toBe(0);
        expect(state.lives, `tick ${tick}`).toBe(start.lives);
      }
      expectAlive(start, state, {
        x: at.x + 10 * Math.round(Math.cos(rad(heading))),
        y: at.y + 10 * Math.round(Math.sin(rad(heading))),
      });
      expectDied(
        state,
        step(state, keys({ forward: 1, turn: toward })),
        toward,
      );
    },
  );

  it("strafing along a wall flush to it, with fast held, it lives; strafing into it kills", () => {
    // Facing east against the wall column, strafing right moves south along it.
    const start = arena({ maze: EAST, at: { x: 86, y: 75 } });
    const state = run(start, keys({ strafe: 1, fast: true }), 20);
    expectAlive(start, state, { x: 86, y: 85 });
    // Facing south, strafing left moves east, into it.
    const facingSouth = {
      ...state,
      vermazer: { ...state.vermazer, heading: 90 },
    };
    expectDied(facingSouth, step(facingSouth, keys({ strafe: -1 })));
  });

  it("lives moving up to a wall, and dies only on the tick its move would overlap it", () => {
    // From x = 84.5 a third of a cell a tick toward the wall column at x = 90: x is about
    // 84.83, 85.17, 85.5 and 85.83 after ticks 1 to 4; tick 5 would take it to 86.17.
    let state = arena({ maze: EAST, at: { x: 84.5, y: 75 } });
    const start = state;
    for (let tick = 1; tick <= 4; tick++) {
      state = step(state, FORWARD);
      expectAlive(start, state, { x: 84.5 + tick * SPEED, y: 75 });
    }
    const before = state;
    expectDied(before, step(before, FORWARD));
  });

  it("arriving exactly flush is not touching; the next push into the wall is", () => {
    // Half a cell a tick from x = 85.5: exactly x = 86, flush.
    const state = arena({ maze: EAST, at: { x: 85.5, y: 75 } });
    const flush = step(state, FAST_FORWARD);
    expectAlive(state, flush, { x: 86, y: 75 });
    expect(flush.vermazer.x).toBe(86);
    expectDied(flush, step(flush, FAST_FORWARD));
  });

  it("passes a wall cell it would only share an edge or a corner with, and dies on one it would overlap", () => {
    const maze = openExcept(151, 151, [{ x: 90, y: 78 }]);
    // Rows 74 to 78 end where row 78 begins: they share only an edge with it.
    const by = arena({ maze, at: { x: 85.9, y: 74 } });
    expectAlive(by, run(by, FAST_FORWARD, 4), { x: 87.9, y: 74 });
    // Moving south past it, flush beside column 90: at y = 74 the footprint's corner meets the
    // cell's corner, then its side runs along the cell's side.
    const corner = arena({ maze, at: { x: 86, y: 70 }, heading: 90 });
    expectAlive(corner, run(corner, FAST_FORWARD, 20), { x: 86, y: 80 });
    // Rows 74.1 to 78.1 overlap row 78 by a tenth of a cell.
    const over = arena({ maze, at: { x: 85.9, y: 74.1 } });
    expectDied(over, step(over, FAST_FORWARD));
  });
});

describe("3D-3 Moving: with deadly walls on, no movement input never touches", () => {
  // A 4 x 4 pocket in solid wall: the footprint at (50, 50) is flush against walls on all four
  // sides.
  const pocket = createGrid(151, 151, ({ x, y }) =>
    x >= 50 && x < 54 && y >= 50 && y < 54 ? "open" : "wall",
  );
  const at = { x: 50, y: 50 };

  it.each([
    ["no key", NO_INPUT],
    ["only fast", keys({ fast: true })],
    ["only fire", keys({ fire: true })],
    ["only a turn", keys({ turn: 7.5 })],
    [
      "a turn the other way with fast and fire",
      keys({ turn: -45, fast: true, fire: true }),
    ],
  ] as const)(
    "flush against walls on every side, %s for 120 ticks: it lives where it is, and a move then kills",
    (_name, input) => {
      let state = arena({ maze: pocket, at, heading: 30 });
      const start = state;
      for (let tick = 1; tick <= 120; tick++) {
        state = step(state, input);
        expect(state.respawn, `tick ${tick}`).toBe(0);
        expect(state.lives, `tick ${tick}`).toBe(start.lives);
        expect(where(state.vermazer)).toEqual(at);
      }
      expect(
        apart(state.vermazer.heading, mod(30 + 120 * input.turn, 360), 360),
      ).toBeLessThan(1e-6);
      expectDied(state, step(state, FORWARD));
    },
  );

  it("in the same pocket, any move kills, at any heading", () => {
    for (const input of [
      FORWARD,
      keys({ forward: -1 }),
      keys({ strafe: 1 }),
      keys({ strafe: -1 }),
    ]) {
      for (const heading of [0, 30, 90, 225]) {
        const state = arena({ maze: pocket, at, heading });
        expectDied(state, step(state, input));
      }
    }
  });
});

describe("3D-3 Moving: across the maze edges, deadly walls kill with wrap-around", () => {
  it.each([
    ["east", 0, wallColumn(64, 48, 2), { x: 61.9, y: 20 }],
    ["west", 180, wallColumn(64, 48, 63), { x: 0.4, y: 20 }],
    ["south", 90, wallRow(64, 48, 2), { x: 30, y: 45.9 }],
    ["north", 270, wallRow(64, 48, 47), { x: 30, y: 0.4 }],
  ] as const)(
    "moving over the %s edge (heading %d) into a wall across it, it dies where it stood",
    (_name, heading, maze, at) => {
      const state = arena({ maze, at, heading });
      expectDied(state, step(state, FAST_FORWARD));
      // Guard: without the wall it wraps and lives.
      const open = arena({
        maze: createGrid(64, 48, () => "open"),
        at,
        heading,
      });
      expectAlive(open, step(open, FAST_FORWARD), {
        x: mod(at.x + Math.round(Math.cos(rad(heading))) * FAST_SPEED, 64),
        y: mod(at.y + Math.round(Math.sin(rad(heading))) * FAST_SPEED, 48),
      });
    },
  );
});

describe("3D-3 Moving: with deadly walls off, the same moves stop flush and slide", () => {
  it.each([
    ["east", 0, EAST, NEAR_EAST, { x: 86, y: 75 }],
    ["west", 180, WEST, NEAR_WEST, { x: 61, y: 75 }],
    ["south", 90, SOUTH, NEAR_SOUTH, { x: 75, y: 86 }],
    ["north", 270, NORTH, NEAR_NORTH, { x: 75, y: 61 }],
  ] as const)(
    "moving %s (heading %d) into a wall at B1, it stops flush and lives; at M1 it dies",
    (_name, heading, maze, at, flush) => {
      const state = arena({ skill: "B1", maze, at, heading });
      let current = state;
      for (let tick = 1; tick <= 20; tick++) {
        current = step(current, FORWARD);
        expectAlive(state, current, flush);
      }
      const on = arena({ maze, at, heading });
      expectDied(on, step(on, FORWARD));
    },
  );

  it.each([
    ["east", 30, EAST, NEAR_EAST],
    ["east", 60, EAST, NEAR_EAST],
    ["south", 30, SOUTH, NEAR_SOUTH],
    ["south", 60, SOUTH, NEAR_SOUTH],
    ["west", 210, WEST, NEAR_WEST],
    ["north", 300, NORTH, NEAR_NORTH],
  ] as const)(
    "moving %s into a wall at heading %d at B1, it slides along the wall; at M1 it dies",
    (_name, heading, maze, at) => {
      const state = arena({ skill: "B1", maze, at, heading });
      const after = step(state, FORWARD);
      expect(after.respawn).toBe(0);
      expect(after.lives).toBe(state.lives);
      expect(overlapsWall(maze, after.vermazer)).toBe(false);
      // It moved along the wall, on the axis the wall does not block.
      const alongX = maze === SOUTH || maze === NORTH;
      const along = alongX ? after.vermazer.x - at.x : after.vermazer.y - at.y;
      const want =
        (alongX ? Math.cos(rad(heading)) : Math.sin(rad(heading))) * SPEED;
      expect(Math.abs(along - want)).toBeLessThan(CLOSE);
      const on = arena({ maze, at, heading });
      expectDied(on, step(on, FORWARD));
    },
  );

  it("at B1, the x part stops flush and the y part is still made; at M1 it dies", () => {
    const maze = openExcept(64, 48, [{ x: 30, y: 19 }]);
    const at = { x: 25.9, y: 19.9 };
    const state = arena({ skill: "B1", maze, at, heading: 45 });
    const d = FAST_SPEED * Math.SQRT1_2;
    expectAlive(state, step(state, FAST_FORWARD), { x: 26, y: 19.9 + d });
    const on = arena({ maze, at, heading: 45 });
    expectDied(on, step(on, FAST_FORWARD));
  });
});

describe("2.6 Skill level: deadly walls kill only at M to Z", () => {
  it("of the letters A to Z, a move into a wall kills at exactly M to Z, and elsewhere stops flush and slides", () => {
    let killed = "";
    for (const letter of LETTERS) {
      const state = arena({
        skill: `${letter}1`,
        maze: EAST,
        at: NEAR_EAST,
        heading: 30,
      });
      const after = step(state, keys({ forward: 1, turn: 5 }));
      if (after.lives < state.lives) {
        killed += letter;
        expectDied(state, after, 5);
      } else {
        expectAlive(state, after, {
          x: 86,
          y: 75 + Math.sin(rad(35)) * SPEED,
        });
      }
    }
    expect(killed).toBe(DEADLY.join(""));
  });

  it("at every letter, a move clear of walls is made as usual, and at M to Z the next one into the wall kills", () => {
    for (const letter of LETTERS) {
      const state = arena({
        skill: `${letter}1`,
        maze: EAST,
        at: { x: 85.5, y: 75 },
        heading: 0,
      });
      const flush = step(state, FAST_FORWARD);
      expectAlive(state, flush, { x: 86, y: 75 });
      const pushed = step(flush, FAST_FORWARD);
      if (DEADLY.includes(letter)) expectDied(flush, pushed);
      else expectAlive(flush, pushed, { x: 86, y: 75 });
    }
  });
});

describe("2.2 Vermazer / 2.4 Order within a tick: a Vermazer killed by a deadly wall", () => {
  const at = { x: 100, y: 100 };
  // A wall cell just east of the footprint at (100, 100), away from its corners.
  const ahead = openExcept(256, 240, [{ x: 104, y: 102 }]);

  it("is out of play from the death tick, neither turns nor moves, and comes back on the 120th tick after it", () => {
    const state = arena({ maze: ahead, at, heading: 0 });
    const input = keys({ forward: 1, strafe: 1, turn: 10, fast: true });
    let s = step(state, input);
    expectDied(state, s, 10);
    const died = s.vermazer;
    for (let t = 1; t < RESPAWN_TICKS; t++) {
      s = step(s, input);
      expect(s.respawn, `tick ${t} after the death`).toBeGreaterThan(0);
      expect(s.lives, `tick ${t} after the death`).toBe(state.lives - 1);
      expect(s.vermazer, `tick ${t} after the death`).toEqual(died);
    }
    s = step(s, input);
    expect(s.respawn).toBe(0);
    expect(s.lives).toBe(state.lives - 1);
  });

  it("loses only one life when a Mazerat's shot also hits it on that tick, and then does not turn", () => {
    // The shot covers the Vermazer's footprint already, so it hits in the first stage (2.5):
    // the Vermazer is out of play before it moves, so it neither touches the wall nor turns.
    const input = keys({ forward: 1, turn: 10 });
    const state = arena({
      maze: ahead,
      at,
      mazeratShots: [{ x: at.x + 1, y: at.y + 1, dx: 1, dy: 0 }],
    });
    const after = step(state, input);
    expectDied(state, after, 0);
    expect(after.vermazer.heading).toBe(0);
    // Without the shot, the wall kills it on the same tick, turned.
    const alone = arena({ maze: ahead, at });
    expectDied(alone, step(alone, input), 10);
  });

  it("loses only one life when a Mazerat overlaps it on that tick, dying where it stood", () => {
    // Facing 35 after the turn, the x part touches the wall; with deadly walls off it would
    // slide south, still on the Mazerat.
    const state = arena({
      maze: ahead,
      at,
      heading: 30,
      mazerats: [mazerat({ x: at.x, y: at.y + 1 }, LEFT)],
    });
    expectDied(state, step(state, keys({ forward: 1, turn: 5 })), 5);
  });

  it("does not fire on that tick", () => {
    // Facing west, back moves it east into the wall; the shot would go west, clear of it.
    const fire = keys({ forward: -1, fire: true });
    const state = arena({ maze: ahead, at, heading: 180 });
    const after = step(state, fire);
    expectDied(state, after);
    expect(after.shots).toEqual([]);
    // Guard: with deadly walls off it stops flush and fires.
    const off = arena({ skill: "B1", maze: ahead, at, heading: 180 });
    const fired = step(off, fire);
    expectAlive(off, fired, at);
    expect(fired.shots).toHaveLength(1);
  });

  it("causes no ghost's burst draw on that tick, and blocks no ghost", () => {
    // A ghost two cells up and left of the Vermazer: toward its grid position, P is down-right,
    // X = Y = 1, and one step in P overlaps its footprint, so with it in play the ghost draws
    // its burst chance (2.4). With it out of play the ghost takes its side step (Y = 1, P
    // down-right: right) toward where it died, with no draw.
    const g = { x: at.x - 2, y: at.y - 2 };
    const state = arena({
      skill: "O1",
      maze: ahead,
      at,
      ghosts: [ghost(g, LEFT)],
      rng: rngIn(TINY),
    });
    const after = step(state, FORWARD);
    expectDied(state, after);
    expect(
      after.ghosts.map((h) => ({ x: h.x, y: h.y, dx: h.dx, dy: h.dy })),
    ).toEqual([{ x: g.x + 1, y: g.y, dx: 1, dy: 0 }]);
    expect(drawsUsed(state.rng, after.rng)).toBe(0);
    // Guard: with the Vermazer in play, not moving, the ghost draws its burst chance and bursts.
    const guard = step(state, NO_INPUT);
    expect(guard.ghosts).toEqual([]);
    expect(guard.lives).toBe(state.lives - 1);
    expect(drawsUsed(state.rng, guard.rng)).toBe(1);
  });

  it("ends the game 120 ticks later when it was the last life", () => {
    // A nest far away that never spawns keeps the level from being cleared.
    const g = game(1, "M1");
    const state: GameState = {
      ...arena({ maze: ahead, at, lives: 1 }),
      nests: [{ ...g.nests[0], x: 20, y: 20, hits: 0, wait: NEVER }],
    };
    let s = stepGame(state, FORWARD);
    expectDied(state, s);
    expect(s.lives).toBe(0);
    expect(s.gameOver).toBe(false);
    for (let t = 1; t < RESPAWN_TICKS; t++) {
      s = stepGame(s, FORWARD);
      expect(s.gameOver, `tick ${t} after the death`).toBe(false);
    }
    s = stepGame(s, FORWARD);
    expect(s.gameOver).toBe(true);
    expect(s.cleared).toBe(false);
  });
});

// A seed whose start block has a wall cell in its left wall line beside the start position,
// so that walking west from the start touches it after 5 cells (2.10: 5 open cells between the
// wall line and the footprint).
function seedWithLeftWall(): number {
  for (let seed = 1; seed < 1000; seed++) {
    const g = game(seed, "M1");
    const { x, y } = g.vermazer;
    for (let dy = 0; dy < SIZE; dy++) {
      if (cellAt(g.maze, { x: x - 6, y: y + dy }) === "wall") return seed;
    }
  }
  throw new Error("No seed with a wall left of the start");
}

// The game of `seed` at `skill`, alone in its maze, facing west.
function westward(seed: number, skill: string): GameState {
  const g = game(seed, skill);
  return {
    ...g,
    vermazer: { ...g.vermazer, heading: 180 },
    nests: [],
    mazerats: [],
    ghosts: [],
    shots: [],
    mazeratShots: [],
  };
}

describe("2.2 Vermazer / 3D-3: dying on a deadly wall in a generated maze, and coming back", () => {
  it("walks to the wall, dies where it stood, comes back farthest from there, and moves at once with the key still held", () => {
    const seed = seedWithLeftWall();
    const state = westward(seed, "M1");
    const start = where(state.vermazer);
    // Half a cell a tick: flush against the wall line (5 cells) after tick 10; tick 11 touches.
    let s = state;
    for (let tick = 1; tick <= 10; tick++) {
      s = step(s, FAST_FORWARD);
      expectAlive(state, s, { x: start.x - tick * FAST_SPEED, y: start.y });
    }
    const flush = s;
    expect(flush.vermazer.x).toBe(start.x - 5);
    s = step(s, FAST_FORWARD);
    expectDied(flush, s);
    // Out of play for the 119 ticks after the death tick.
    for (let t = 1; t < RESPAWN_TICKS; t++) {
      s = step(s, FAST_FORWARD);
      expect(s.respawn, `tick ${t} after the death`).toBeGreaterThan(0);
      expect(where(s.vermazer)).toEqual({ x: start.x - 5, y: start.y });
    }
    // Back on the 120th tick after it, at the start position of the block 8 columns and 10 rows
    // from the one where it died, the farthest of the 16 x 20 blocks.
    s = step(s, FAST_FORWARD);
    expect(s.respawn).toBe(0);
    expect(s.lives).toBe(state.lives - 1);
    const back = {
      x: mod(start.x + 8 * BLOCK_W, s.maze.width),
      y: mod(start.y + 10 * BLOCK_H, s.maze.height),
    };
    expect(where(s.vermazer)).toEqual(back);
    // The next tick it moves along its new heading with the key held since before the death:
    // half a cell is free in every direction from a block's start position (2.10).
    const h = s.vermazer.heading;
    const next = step(s, FAST_FORWARD);
    expectAlive(s, next, {
      x: back.x + Math.cos(rad(h)) * FAST_SPEED,
      y: back.y + Math.sin(rad(h)) * FAST_SPEED,
    });
  });

  it("with deadly walls off (B1) the same walk stops flush at the wall and never dies, where M1 dies on tick 11", () => {
    const seed = seedWithLeftWall();
    const state = westward(seed, "B1");
    const start = where(state.vermazer);
    let s = state;
    for (let tick = 1; tick <= 60; tick++) {
      s = step(s, FAST_FORWARD);
      expect(s.respawn, `tick ${tick}`).toBe(0);
      expect(s.lives, `tick ${tick}`).toBe(state.lives);
    }
    expect(where(s.vermazer)).toEqual({ x: start.x - 5, y: start.y });
    const on = run(westward(seed, "M1"), FAST_FORWARD, 11);
    expect(on.lives).toBe(state.lives - 1);
    expect(where(on.vermazer)).toEqual({ x: start.x - 5, y: start.y });
  });
});

describe("4.3 step(state, input) with deadly walls", () => {
  it("does not change the state or input it is given when the Vermazer dies on a wall", () => {
    const state = arena({ maze: EAST, at: { x: 86, y: 75 }, heading: 10 });
    const input = keys({ forward: 1, turn: 5 });
    const before = structuredClone(state);
    const inputBefore = structuredClone(input);
    expectDied(state, step(state, input), 5);
    expect(state).toEqual(before);
    expect(input).toEqual(inputBefore);
  });
});
