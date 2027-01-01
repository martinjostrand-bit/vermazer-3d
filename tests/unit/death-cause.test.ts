import { describe, expect, it } from "vitest";
import { createGrid, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-7 (Death flash), 3D-11 (Modules), 2.2, 2.4, 3D-3 and 3D-12.1 WP 16: the game state keeps
// the cause and the killer's footprint centre of the Vermazer's last death as view-only data
// (3, design principle 5), because the killing shot may be gone by the time the page draws. The
// rules never read it (see tests/sim/death-data.test.ts).
//
// - `state.death` is undefined (or absent) in a new game, before the first death. On the tick the
//   Vermazer dies it becomes the record of that death, and it stays the same on later ticks,
//   through the respawn, until the next death replaces it.
// - The record is one of:
//   - `{ cause: "shot", centre }`: a Mazerat's shot, or the Vermazer's own bounced shot (3D-3,
//     Bounces), killed it; `centre` is the centre of the shot's 2 x 2 footprint where it hit
//     (where it stood if it already overlapped the Vermazer, else where it moved to);
//   - `{ cause: "mazerat", centre }`: a Mazerat touched it (2.2, 2.4); `centre` is the centre of
//     the Mazerat's 4 x 2 footprint where it touched (after the Vermazer moved, or after the
//     Mazerats stepped);
//   - `{ cause: "ghost", centre }`: a ghost burst next to it (2.4); `centre` is the centre of the
//     ghost's 2 x 2 footprint (a ghost does not move on the step it bursts on);
//   - `{ cause: "wall", direction }`: with deadly walls on it touched a wall (3D-3, step 3);
//     `direction` is the direction of the move on the axis that touched it, x being tested
//     first: `{ x: 1, y: 0 }` moving east, `{ x: -1, y: 0 }` west, `{ x: 0, y: 1 }` south and
//     `{ x: 0, y: -1 }` north. A wall has no footprint, and the flash's direction for a wall is
//     this direction (3D-7, Direction).
//   Centres are map cells, real numbers, and compared here modulo the maze's size, the short
//   way round (2.1, wrap-around).
// - If several things would kill the Vermazer on one tick, the first in the order of the tick
//   (2.4) counts: shots in its first stage, then the Vermazer's move (a deadly wall, then a
//   Mazerat touching after the move), then a Mazerat touching after the Mazerats step, then a
//   ghost's burst.
//
// The arenas are open fields with only the walls a test names, the Vermazer at V = (100, 80)
// facing east (heading 0) in play, no nests (so nothing spawns) and only the figures a test names.
// A Mazerat's shot put into a state is `{ x, y, dx, dy }` and nothing else, so it counts as one
// that appeared on the tick before and takes a step on this tick (2.5).

type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type Shot = GameState["shots"][number];
type Death = NonNullable<GameState["death"]>;
type Axis = -1 | 0 | 1;

const PLACES = 9; // decimal places positions are compared to
const SIZE = 240; // the test fields are SIZE x SIZE cells
const NEVER = 1_000_000; // a Mazerat's wait that does not run out in these tests
const V = { x: 100, y: 80 }; // the Vermazer's place in the arenas
const KEEP = 3 / 4; // a Mazerat's keep chance (2.4)
const Z_BURST = 1 / 32; // the burst chance at Z (2.6)

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// A SIZE x SIZE field whose walls are where `wall` says.
function field(wall: (p: Point) => boolean = () => false): Grid {
  return createGrid(SIZE, SIZE, (p) => (wall(p) ? "wall" : "open"));
}

const OPEN = field();

// --- The PRNG ------------------------------------------------------------------------------

const found = new Map<string, Rng>();

// A PRNG whose next values lie in the given ranges [from, to), one range per draw.
function rngIn(...ranges: (readonly [number, number])[]): Rng {
  const key = JSON.stringify(ranges);
  const known = found.get(key);
  if (known !== undefined) return known;
  for (let seed = 0; seed < 10_000_000; seed++) {
    let rng = createRng(seed);
    const start = rng;
    const fits = ranges.every(([from, to]) => {
      let v: number;
      [v, rng] = nextFloat(rng);
      return v >= from && v < to;
    });
    if (fits) {
      found.set(key, start);
      return start;
    }
  }
  throw new Error(`No PRNG state for ${key}`);
}

// --- Arenas --------------------------------------------------------------------------------

interface Setup {
  readonly skill?: string;
  readonly maze?: Grid;
  readonly vermazer?: Point & { readonly heading?: number };
  readonly mazerats?: readonly Mazerat[];
  readonly ghosts?: readonly Ghost[];
  readonly shots?: readonly Shot[];
  readonly mazeratShots?: readonly Shot[];
  readonly rng?: Rng;
}

// A game at `skill` (A1 if not given) in `maze` (the open field if not given), with the Vermazer
// at `vermazer` (V facing heading 0 if not given) in play, no nests and only what the setup names.
function arena(setup: Setup = {}): GameState {
  const game = createGame(1, setup.skill ?? "A1");
  return {
    ...game,
    maze: setup.maze ?? OPEN,
    vermazer: { ...game.vermazer, heading: 0, ...(setup.vermazer ?? V) },
    nests: [],
    mazerats: setup.mazerats ?? [],
    ghosts: setup.ghosts ?? [],
    shots: setup.shots ?? [],
    mazeratShots: setup.mazeratShots ?? [],
    rng: setup.rng ?? game.rng,
    respawn: 0,
    lives: 5,
  };
}

// A Mazerat at (x, y) going (dx, dy), which takes its next step after `wait` more ticks (0: on
// this tick).
function mazerat(
  x: number,
  y: number,
  dx: Axis,
  dy: Axis,
  wait = NEVER,
  id = 1,
): Mazerat {
  return { x, y, dx, dy, turn: 1, wait, id };
}

// A ghost at (x, y) going (dx, dy), not in straight mode, which steps on this tick.
function ghost(x: number, y: number, dx: Axis, dy: Axis, id = 2): Ghost {
  return { x, y, dx, dy, turn: 1, straight: false, wait: 0, id };
}

// A Mazerat's shot at (x, y) going (dx, dy).
function mazeratShot(x: number, y: number, dx: Axis, dy: Axis): Shot {
  return { x, y, dx, dy };
}

const FORWARD: InputState = { ...NO_INPUT, forward: 1 };

function died(before: GameState, after: GameState): boolean {
  return before.respawn === 0 && after.respawn > 0;
}

// Steps one tick and checks, as a guard, that the Vermazer died on it.
function dies(state: GameState, input: InputState = NO_INPUT): GameState {
  const after = step(state, input);
  expect(died(state, after), "guard: the Vermazer dies on this tick").toBe(
    true,
  );
  return after;
}

// The short way round from b to a, on an axis of `size` cells.
function off(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

function expectKiller(
  state: GameState,
  cause: "shot" | "mazerat" | "ghost",
  centre: Point,
): void {
  const death: Death | undefined = state.death;
  expect(death, "the death is kept").toBeDefined();
  if (death === undefined) return;
  expect(death.cause).toBe(cause);
  if (death.cause === "wall") return;
  const { width, height } = state.maze;
  expect(
    off(death.centre.x, centre.x, width),
    `centre x is ${death.centre.x}, expected ${centre.x}`,
  ).toBeCloseTo(0, PLACES);
  expect(
    off(death.centre.y, centre.y, height),
    `centre y is ${death.centre.y}, expected ${centre.y}`,
  ).toBeCloseTo(0, PLACES);
}

function expectWall(state: GameState, direction: Point): void {
  const death: Death | undefined = state.death;
  expect(death, "the death is kept").toBeDefined();
  if (death === undefined) return;
  expect(death.cause).toBe("wall");
  if (death.cause !== "wall") return;
  expect({ x: death.direction.x + 0, y: death.direction.y + 0 }).toEqual(
    direction,
  );
}

// ===========================================================================================

describe("3D-7 Death flash: the last death in the game state", () => {
  it("is not there in a new game, is set on the tick the Vermazer dies, stays through the respawn and is replaced by the next death", () => {
    for (const [seed, skill] of [
      [1, "A1"],
      [42, "M5"],
      [2026, "Z9"],
    ] as const) {
      expect(createGame(seed, skill).death, `${skill} seed ${seed}`).toBe(
        undefined,
      );
    }
    // The first death: a Mazerat's shot from the east.
    let state = arena({ mazeratShots: [mazeratShot(104, 81, -1, 0)] });
    expect(state.death).toBeUndefined();
    state = dies(state);
    expectKiller(state, "shot", { x: 104, y: 82 });
    const first = state.death;
    // Out of play and then back in play: the record stays as it was.
    let respawned = false;
    for (let t = 0; t < 600 && !respawned; t++) {
      const before = state;
      state = step(state, NO_INPUT);
      respawned = before.respawn > 0 && state.respawn === 0;
      expect(state.death, `tick ${t + 1} after the death`).toEqual(first);
    }
    expect(respawned, "guard: the Vermazer came back").toBe(true);
    // The next death, by a Mazerat put onto the Vermazer where it came back, replaces it.
    const { x, y } = state.vermazer;
    state = dies({
      ...state,
      mazerats: [mazerat(Math.round(x) + 2, Math.round(y) + 1, -1, 0)],
    });
    expectKiller(state, "mazerat", {
      x: Math.round(x) + 4,
      y: Math.round(y) + 2,
    });
  });
});

describe("3D-7 Death flash: the cause and the killer's centre, for a shot", () => {
  it("a Mazerat's shot that moves onto the Vermazer: the shot's centre where it hit", () => {
    // [104, 106) x [81, 83) shares only an edge with [100, 104) x [80, 84); one step left it
    // overlaps, at (103, 81).
    const after = dies(arena({ mazeratShots: [mazeratShot(104, 81, -1, 0)] }));
    expectKiller(after, "shot", { x: 104, y: 82 });
    expect(after.mazeratShots, "guard: the shot is gone").toEqual([]);
  });

  it("a Mazerat's shot that already overlaps the Vermazer hits where it stands: its centre there", () => {
    const after = dies(arena({ mazeratShots: [mazeratShot(99, 82, 1, 0)] }));
    expectKiller(after, "shot", { x: 100, y: 83 });
  });

  it("a Mazerat's shot going diagonally: its centre where it hit", () => {
    // [102, 104) x [85, 87) is clear of the Vermazer's [100, 104) x [80, 84); one step up-left,
    // to (101, 84), still shares only an edge with it; the next, to (100, 83), overlaps it.
    const before = arena({ mazeratShots: [mazeratShot(102, 85, -1, -1)] });
    let state = before;
    let ticks = 0;
    while (!died(before, state) && ticks < 10) {
      state = step(state, NO_INPUT);
      ticks++;
    }
    expect(died(before, state), "guard: the shot kills").toBe(true);
    expectKiller(state, "shot", { x: 101, y: 84 });
  });

  it("the Vermazer's own bounced shot: its centre where it hit", () => {
    // A bounced shot of the Vermazer already overlapping its footprint by 2 x 0.5 cells.
    const own: Shot = {
      x: 101,
      y: 78.5,
      dx: 0,
      dy: 1,
      bounces: 3,
      bounced: true,
      number: 1,
    };
    const after = dies(arena({ skill: "G1", shots: [own] }));
    expectKiller(after, "shot", { x: 102, y: 79.5 });
  });
});

describe("3D-7 Death flash: the cause and the killer's centre, for a Mazerat", () => {
  it("a Mazerat the Vermazer moves onto: the Mazerat's centre", () => {
    // [104, 108) x [81, 83) shares only an edge with the Vermazer until it moves 1/3 east.
    const after = dies(arena({ mazerats: [mazerat(104, 81, -1, 0)] }), FORWARD);
    expectKiller(after, "mazerat", { x: 106, y: 82 });
  });

  it("a Mazerat that steps onto the Vermazer: the Mazerat's centre after its step", () => {
    // From (96, 81), sharing only an edge, one step right to (97, 81) overlaps by one column.
    const after = dies(
      arena({
        mazerats: [mazerat(96, 81, 1, 0, 0)],
        rng: rngIn([0, KEEP]),
      }),
    );
    expect(
      after.mazerats.map(({ x, y }) => ({ x, y })),
      "guard: the Mazerat stepped right",
    ).toEqual([{ x: 97, y: 81 }]);
    expectKiller(after, "mazerat", { x: 99, y: 82 });
  });

  it("a Mazerat across the maze's edge: its centre, wrapped", () => {
    // The Vermazer at x 237 covers columns 237 to 240, column 240 being column 0.
    const after = dies(
      arena({
        vermazer: { x: 237, y: 80 },
        mazerats: [mazerat(0, 81, -1, 0)],
      }),
    );
    expectKiller(after, "mazerat", { x: 2, y: 82 });
  });
});

describe("3D-7 Death flash: the cause and the killer's centre, for a ghost", () => {
  it("a ghost that bursts next to the Vermazer: the ghost's centre", () => {
    // From (98, 78) the Vermazer's grid position is 2 right and 2 down: P is down-right, X + Y =
    // 2, and one step down-right, (99, 79), overlaps its footprint, so the ghost draws its burst
    // chance (2.4), the tick's first draw.
    const after = dies(
      arena({
        skill: "Z1",
        ghosts: [ghost(98, 78, 1, 1)],
        rng: rngIn([0, Z_BURST]),
      }),
    );
    expect(after.bursts.length, "guard: the ghost burst").toBe(1);
    expectKiller(after, "ghost", { x: 99, y: 79 });
  });
});

describe("3D-7 Death flash: the cause and the direction, for a deadly wall", () => {
  // Spec 2.6: deadly walls are on at M to Z; M has no ghosts and no bouncing shots.
  const DEADLY = "M1";
  const EAST = field(({ x }) => x === 105);
  const WEST = field(({ x }) => x === 95);
  const SOUTH = field(({ y }) => y === 85);
  const NORTH = field(({ y }) => y === 75);
  const SOUTH_EAST = field(({ x, y }) => x === 105 || y === 85);

  it.each([
    [
      "moving east (forward at heading 0)",
      EAST,
      { x: 100.9, y: 80, heading: 0 },
      FORWARD,
      { x: 1, y: 0 },
    ],
    [
      "moving west (back at heading 0)",
      WEST,
      { x: 96.2, y: 80, heading: 0 },
      { ...NO_INPUT, forward: -1 },
      { x: -1, y: 0 },
    ],
    [
      "moving south (strafing right at heading 0)",
      SOUTH,
      { x: 100, y: 80.9, heading: 0 },
      { ...NO_INPUT, strafe: 1 },
      { x: 0, y: 1 },
    ],
    [
      "moving north (forward at heading 270)",
      NORTH,
      { x: 100, y: 76.2, heading: 270 },
      FORWARD,
      { x: 0, y: -1 },
    ],
    [
      "moving south-east at heading 60 into a wall on y only",
      SOUTH,
      { x: 100, y: 80.9, heading: 60 },
      FORWARD,
      { x: 0, y: 1 },
    ],
    [
      "moving south-east at heading 45 into walls on both axes: x is tested first",
      SOUTH_EAST,
      { x: 100.9, y: 80.9, heading: 45 },
      FORWARD,
      { x: 1, y: 0 },
    ],
  ] as const)("%s", (_, maze, vermazer, input, direction) => {
    const after = dies(arena({ skill: DEADLY, maze, vermazer }), input);
    expectWall(after, direction);
  });

  it("with the turn made on the tick of the death: the move along the new heading", () => {
    // Turning 30° and moving forward: the move is along heading 30, east and a little south, and
    // its x part touches the wall.
    const after = dies(
      arena({
        skill: DEADLY,
        maze: EAST,
        vermazer: { x: 100.9, y: 80, heading: 0 },
      }),
      { ...FORWARD, turn: 30 },
    );
    expect(after.vermazer.heading, "guard: the turn is made").toBeCloseTo(
      30,
      PLACES,
    );
    expectWall(after, { x: 1, y: 0 });
  });
});

describe("3D-7 Death flash: the first cause on a tick with several (2.4)", () => {
  it("a Mazerat's shot in the first stage comes before a Mazerat touching after the move", () => {
    // A Mazerat overlapping the Vermazer, and a Mazerat's shot that enters its footprint at
    // (103, 79).
    const touching = mazerat(102, 81, -1, 0);
    const alone = dies(arena({ mazerats: [touching] }));
    expectKiller(alone, "mazerat", { x: 104, y: 82 });
    const both = dies(
      arena({
        mazerats: [touching],
        mazeratShots: [mazeratShot(104, 79, -1, 0)],
      }),
    );
    expectKiller(both, "shot", { x: 104, y: 80 });
  });

  it("a Mazerat's shot in the first stage comes before a deadly wall in the move", () => {
    const setup = {
      skill: "M1",
      maze: field(({ x }) => x === 105),
      vermazer: { x: 100.9, y: 80, heading: 0 },
    };
    const alone = dies(arena(setup), FORWARD);
    expectWall(alone, { x: 1, y: 0 });
    // [101, 103) x [84, 86) shares only an edge with the Vermazer's [100.9, 104.9) x [80, 84);
    // one step up, to (101, 83), it overlaps it.
    const both = dies(
      arena({ ...setup, mazeratShots: [mazeratShot(101, 84, 0, -1)] }),
      FORWARD,
    );
    expectKiller(both, "shot", { x: 102, y: 84 });
    expect(both.vermazer.x, "guard: the Vermazer did not move").toBe(100.9);
  });

  it("a Mazerat touching after the move comes before one that steps onto the Vermazer, whatever their order", () => {
    // The Vermazer moves 1/3 east onto Mazerat A at (104, 81); Mazerat B steps from (96, 81)
    // onto it after that. B is first in the Mazerats' order.
    const a = mazerat(104, 81, -1, 0, NEVER, 1);
    const b = mazerat(96, 81, 1, 0, 0, 2);
    const rng = rngIn([0, KEEP]);
    const onlyB = dies(arena({ mazerats: [b], rng }), FORWARD);
    expectKiller(onlyB, "mazerat", { x: 99, y: 82 });
    const both = dies(arena({ mazerats: [b, a], rng }), FORWARD);
    expectKiller(both, "mazerat", { x: 106, y: 82 });
  });

  it("a Mazerat touching comes before a ghost that would burst", () => {
    const setup = {
      skill: "Z1",
      ghosts: [ghost(98, 78, 1, 1)],
      rng: rngIn([0, Z_BURST]),
    };
    const alone = dies(arena(setup));
    expectKiller(alone, "ghost", { x: 99, y: 79 });
    const both = dies(arena({ ...setup, mazerats: [mazerat(102, 81, -1, 0)] }));
    expectKiller(both, "mazerat", { x: 104, y: 82 });
    expect(both.bursts, "guard: no ghost burst").toEqual([]);
  });
});
