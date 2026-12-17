import { describe, expect, it } from "vitest";
import {
  cellAt,
  createGrid,
  wrap,
  type Grid,
  type Point,
} from "../../src/core/grid";
import { moveShots, type Shot } from "../../src/core/shots";
import {
  createGame,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Spec 2.7 (WP 13): these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";
import { headingOf, keysFor } from "../aim";

// Spec 2.1, 2.2, 2.5, 2.8, 2.10, 4.3, 6.2 and 9.1 WP 08: bullets.
//
// Spec 3D-3 (Firing) and 3D-12.1 WP 11: the Vermazer fires along its heading, after this tick's
// turn and move, from its exact position; its shots move 0.6 cells per tick along that heading.
// tests/unit/free-aim.test.ts tests where they start, how they move and how walls stop and
// bounce them; WP 11 removed the tests here of the Vermazer's 8-direction shots (where they
// appeared, the walls and corner gaps that stopped them, and the interim firing of 3D-12).
// "Firing (dx, dy)" here is turning to face that direction and holding fire (`input` below); y
// grows downwards, so up is dy = -1. The shots in flight are `state.shots`, each a 2 x 2
// footprint whose position (`x`, `y`) is its top-left corner, and whose direction is (`dx`,
// `dy`).
//
// `moveShots(maze, shots, targets)` moves every shot on by one step of 2.5, as the Mazerats'
// shots still move (3D-3: they are unchanged), and returns the shots still flying and `hits`:
// for every shot that entered a cell of a target's footprint this tick, the index of that target
// in `targets`. A shot that hits a target disappears. The targets (nests, Mazerats, ghosts, the
// Vermazer) are plain footprints here.
//
// The tests through `step` hold the fire keys until a shot appears and then release them.

type Axis = -1 | 0 | 1;
type Direction = [name: string, dx: Axis, dy: Axis];

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const SHOT = 2; // a shot's footprint is SHOT x SHOT cells (2.10)
const PATIENCE = 60;

const DIRECTIONS: Direction[] = [
  ["up", 0, -1],
  ["down", 0, 1],
  ["left", -1, 0],
  ["right", 1, 0],
  ["up-left", -1, -1],
  ["up-right", 1, -1],
  ["down-left", -1, 1],
  ["down-right", 1, 1],
];
const STRAIGHT = DIRECTIONS.filter(([, dx, dy]) => dx === 0 || dy === 0);
const DIAGONALS = DIRECTIONS.filter(([, dx, dy]) => dx !== 0 && dy !== 0);
const MOVES: Direction[] = [["nowhere", 0, 0], ...DIRECTIONS];

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// The signed distance from a to b along an axis that wraps after `size`, the short way round.
function delta(a: number, b: number, size: number): number {
  const d = mod(b - a, size);
  return d > size / 2 ? d - size : d;
}

// Spec 3D-3 and 3D-12: this tick's input for the Vermazer in `state`. With a fire direction
// (fireX, fireY) it turns to face it and holds fire, so that the shot of 2.5 goes that way.
// Then it moves in the map direction (moveX, moveY), by forward and strafe from the heading it
// has after the turn (in these tests always a multiple of 45 degrees).
function input(
  state: GameState,
  moveX: Axis,
  moveY: Axis,
  fireX: Axis,
  fireY: Axis,
  fast = false,
): InputState {
  return keysFor(state.vermazer.heading, [moveX, moveY], [fireX, fireY], fast);
}

function cells(box: Box): Point[] {
  const result: Point[] = [];
  for (let dy = 0; dy < box.height; dy++) {
    for (let dx = 0; dx < box.width; dx++) {
      result.push({ x: box.x + dx, y: box.y + dy });
    }
  }
  return result;
}

function shotBox(p: Point): Box {
  return { x: p.x, y: p.y, width: SHOT, height: SHOT };
}

// Whether the footprint has no wall cell, with wrap-around (2.10).
function clear(maze: Grid, box: Box): boolean {
  return cells(box).every((c) => cellAt(maze, c) === "open");
}

function fits(maze: Grid, p: Point): boolean {
  return clear(maze, shotBox(p));
}

// Whether two footprints share a cell, with wrap-around.
function overlaps(maze: Grid, a: Box, b: Box): boolean {
  const keys = new Set(
    cells(a).map((c) => `${mod(c.x, maze.width)},${mod(c.y, maze.height)}`),
  );
  return cells(b).some((c) =>
    keys.has(`${mod(c.x, maze.width)},${mod(c.y, maze.height)}`),
  );
}

function same(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

// Spec 3D-3: where a shot fired along `heading` by the Vermazer at v starts, not wrapped: its
// centre is the Vermazer's centre plus t (cos, sin), t = 3 / max(|cos|, |sin|).
function startOf(v: Point, heading: number): Point {
  const c = Math.cos((heading * Math.PI) / 180);
  const s = Math.sin((heading * Math.PI) / 180);
  const t = 3 / Math.max(Math.abs(c), Math.abs(s));
  return { x: v.x + 2 + t * c - 1, y: v.y + 2 + t * s - 1 };
}

interface Plan {
  /** Every position the shot may stand on, in order, wrapped into the grid. */
  readonly path: Point[];
  /** The target the shot hits after the last position, or null. */
  readonly hit: number | null;
  /** The shot enters a wall and a target, or two targets, at the same step. */
  readonly ambiguous: boolean;
  /** False if the shot was still flying after `limit` positions. */
  readonly ended: boolean;
}

// Spec 2.1, 2.5 and 2.10, the test's own model: from `start` the shot steps one cell at a time
// along (dx, dy). It stops before a position whose footprint covers a wall, and before a
// diagonal step whose straight position tested first covers a wall (horizontal first heading
// up, vertical first heading down), which includes a corner gap. It hits the first target
// whose footprint the next position overlaps.
function plan(
  maze: Grid,
  start: Point,
  dx: number,
  dy: number,
  targets: readonly Box[] = [],
  limit = 2000,
): Plan {
  if (!fits(maze, start)) {
    return { path: [], hit: null, ambiguous: false, ended: true };
  }
  const path = [wrap(maze, start)];
  let p = start;
  while (path.length < limit) {
    const next = { x: p.x + dx, y: p.y + dy };
    const first = dy < 0 ? { x: next.x, y: p.y } : { x: p.x, y: next.y };
    const blocked =
      !fits(maze, next) || (dx !== 0 && dy !== 0 && !fits(maze, first));
    const entered = targets.flatMap((t, i) =>
      overlaps(maze, shotBox(next), t) ? [i] : [],
    );
    if (blocked || entered.length > 0) {
      return {
        path,
        hit: !blocked && entered.length === 1 ? entered[0] : null,
        ambiguous: entered.length > (blocked ? 0 : 1),
        ended: true,
      };
    }
    path.push(wrap(maze, next));
    p = next;
  }
  return { path, hit: null, ambiguous: false, ended: false };
}

// --- Through step(state, input) ------------------------------------------------------------

// The Vermazer alone in `maze`, facing right: no nests or Mazerats (WP 09) to stop the shots.
// Every place starts from the same new game, made once.
let newGame: GameState | undefined;
function place(maze: Grid, at: Point): GameState {
  newGame ??= createGame(1);
  const game = newGame;
  return {
    ...game,
    maze,
    vermazer: { ...game.vermazer, x: at.x, y: at.y, heading: 0 },
    nests: [],
    mazerats: [],
  };
}

// Holds the fire keys (and the movement keys, all along) until a shot appears or PATIENCE
// ticks have passed, then releases the fire keys. Returns the state after each of `ticks`
// ticks.
function shoot(
  state: GameState,
  fireX: Axis,
  fireY: Axis,
  ticks: number,
  moveX: Axis = 0,
  moveY: Axis = 0,
  fast = false,
): GameState[] {
  const states: GameState[] = [];
  let current = state;
  let fired = false;
  for (let tick = 0; tick < ticks; tick++) {
    const holding = !fired && tick < PATIENCE;
    current = step(
      current,
      input(
        current,
        moveX,
        moveY,
        holding ? fireX : 0,
        holding ? fireY : 0,
        fast,
      ),
    );
    states.push(current);
    if (current.shots.length > 0) fired = true;
  }
  return states;
}

// The positions of the one shot fired, from the tick it appeared until it disappeared.
function trackOne(states: readonly GameState[]): Point[] {
  const first = states.findIndex((s) => s.shots.length > 0);
  if (first === -1) return [];
  const track: Point[] = [];
  let gone = false;
  for (const [i, s] of states.slice(first).entries()) {
    expect(s.shots.length, `tick ${first + i}`).toBeLessThanOrEqual(1);
    if (s.shots.length === 0) {
      gone = true;
      continue;
    }
    expect(gone, `a shot appeared again at tick ${first + i}`).toBe(false);
    track.push({ x: s.shots[0].x, y: s.shots[0].y });
  }
  return track;
}

// --- Through moveShots(maze, shots, targets) ----------------------------------------------

function shotAt(p: Point, dx: Axis, dy: Axis): Shot {
  return { x: p.x, y: p.y, dx, dy };
}

interface Flight {
  readonly path: Point[];
  readonly hits: number[];
  readonly ended: boolean;
}

// Moves one shot tick by tick until it disappears. The first position is the start.
function fly(
  maze: Grid,
  shot: Shot,
  targets: readonly Box[],
  maxTicks = 2000,
): Flight {
  const path: Point[] = [{ x: shot.x, y: shot.y }];
  const hits: number[] = [];
  let shots: readonly Shot[] = [shot];
  for (let tick = 0; tick < maxTicks; tick++) {
    const result = moveShots(maze, shots, targets);
    expect(result.shots.length).toBeLessThanOrEqual(1);
    hits.push(...result.hits);
    if (result.hits.length > 0) {
      expect(result.shots, "a shot that hits disappears").toEqual([]);
    }
    if (result.shots.length === 0) return { path, hits, ended: true };
    shots = result.shots;
    path.push({ x: result.shots[0].x, y: result.shots[0].y });
  }
  return { path, hits, ended: false };
}

// The cells per tick moveShots moves a shot in an open field, at most.
let movedSpeed: number | undefined;
function moveSpeed(): number {
  if (movedSpeed !== undefined) return movedSpeed;
  const field = createGrid(301, 301, () => "open");
  let speed = 0;
  for (const [, dx, dy] of DIRECTIONS) {
    let shots: readonly Shot[] = [shotAt({ x: 150, y: 150 }, dx, dy)];
    for (let tick = 0; tick < 20 && shots.length === 1; tick++) {
      const next = moveShots(field, shots, []).shots;
      if (next.length !== 1) break;
      speed = Math.max(
        speed,
        Math.abs(delta(shots[0].x, next[0].x, field.width)),
        Math.abs(delta(shots[0].y, next[0].y, field.height)),
      );
      shots = next;
    }
  }
  movedSpeed = speed;
  return speed;
}

// Moves one shot with moveShots and checks the flight against the plan: it stays on its
// line, never covers a wall or a target, goes up to the last position before the wall or
// target, and hits exactly the target the plan says.
function checkShot(maze: Grid, shot: Shot, targets: readonly Box[]): Plan {
  const expected = plan(maze, shot, shot.dx, shot.dy, targets);
  expect(expected.ended, "the test's flight never ends").toBe(true);
  expect(expected.ambiguous, "the test's flight is ambiguous").toBe(false);
  const flight = fly(maze, shot, targets, 3 * expected.path.length + 10);

  expect(flight.ended).toBe(true);
  expect(flight.hits).toEqual(expected.hit === null ? [] : [expected.hit]);
  for (const p of flight.path) {
    expect(fits(maze, p), `shot on a wall at ${p.x},${p.y}`).toBe(true);
    for (const t of targets) {
      expect(overlaps(maze, shotBox(p), t), `${p.x},${p.y} in a target`).toBe(
        false,
      );
    }
  }
  const steps = flight.path.map((p) =>
    expected.path.findIndex((q) => same(wrap(maze, p), q)),
  );
  expect(steps, `path ${JSON.stringify(flight.path)}`).not.toContain(-1);
  for (let i = 1; i < steps.length; i++) {
    expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1]);
  }
  expect(steps[steps.length - 1]).toBeGreaterThanOrEqual(
    expected.path.length - Math.max(1, moveSpeed()),
  );
  return expected;
}

// A square room whose walls are its top row and left column; the grid wraps, so they are also
// its bottom and right walls. Every line a shot can fly along ends at a wall.
const room = createGrid(40, 40, ({ x, y }) =>
  x === 0 || y === 0 ? "wall" : "open",
);

// ===========================================================================================

describe("4.3 GameState: shots", () => {
  it.each([0, 1, 42, 2 ** 32 - 1])(
    "a new game has no shots (seed %d)",
    (seed) => {
      expect(createGame(seed).shots).toEqual([]);
    },
  );

  it("fires nothing while no fire key is held", () => {
    const field = createGrid(151, 151, () => "open");
    for (const [, dx, dy] of MOVES) {
      for (const fast of [false, true]) {
        let state = place(field, { x: 75, y: 75 });
        for (let tick = 0; tick < 3 * PATIENCE; tick++) {
          state = step(state, input(state, dx, dy, 0, 0, fast));
          expect(state.shots).toEqual([]);
        }
      }
    }
  });

  it("fires nothing in a generated maze while only moving", () => {
    let state = createGame(17);
    for (let tick = 0; tick < 4 * PATIENCE; tick++) {
      const [, dx, dy] = DIRECTIONS[Math.floor(tick / 15) % DIRECTIONS.length];
      state = step(state, input(state, dx, dy, 0, 0, tick % 2 === 0));
      expect(state.shots).toEqual([]);
    }
  });
});

describe("2.2 Vermazer / 2.5 Bullets: movement and shooting are independent", () => {
  const field = createGrid(301, 301, () => "open");
  const centre = { x: 150, y: 150 };

  it.each(MOVES)(
    "moving %s, the Vermazer takes the same path whether or not fire is held",
    (_name, mx, my) => {
      for (const fast of [false, true]) {
        for (const [, fx, fy] of DIRECTIONS) {
          let firing = place(field, centre);
          let still = firing;
          for (let tick = 0; tick < PATIENCE; tick++) {
            const keys = input(firing, mx, my, fx, fy, fast);
            firing = step(firing, keys);
            still = step(still, { ...keys, fire: false });
            expect(firing.vermazer).toEqual(still.vermazer);
          }
        }
      }
    },
  );

  it.each(MOVES)(
    "moving %s, a shot flies the way it was fired, as it would standing still",
    (_name, mx, my) => {
      for (const [fireName, fx, fy] of DIRECTIONS) {
        const standing = trackOne(shoot(place(field, centre), fx, fy, 30));
        const states = shoot(place(field, centre), fx, fy, 30, mx, my);
        const moving = trackOne(states);
        expect(moving.length, fireName).toBeGreaterThan(1);

        // Spec 3D-3: it appears just outside the Vermazer's footprint at the exact position
        // where the Vermazer ends this tick's move.
        const first = states.findIndex((s) => s.shots.length > 0);
        const start = wrap(
          field,
          startOf(states[first].vermazer, headingOf([fx, fy])),
        );
        expect(moving[0].x, fireName).toBeCloseTo(start.x, 9);
        expect(moving[0].y, fireName).toBeCloseTo(start.y, 9);

        // From there it flies exactly as a shot fired standing still.
        const relative = (track: Point[]): Point[] =>
          track.map((p) => ({
            x: delta(track[0].x, p.x, field.width),
            y: delta(track[0].y, p.y, field.height),
          }));
        expect(moving.length, fireName).toBe(standing.length);
        relative(moving).forEach((p, i) => {
          expect(p.x, `${fireName}, ${i}`).toBeCloseTo(
            relative(standing)[i].x,
            9,
          );
          expect(p.y, `${fireName}, ${i}`).toBeCloseTo(
            relative(standing)[i].y,
            9,
          );
        });
      }
    },
  );

  it("can fire one way while moving the opposite way", () => {
    const states = shoot(place(field, centre), -1, 0, 30, 1, 0);
    const track = trackOne(states);
    const end = states[states.length - 1];
    expect(end.vermazer.x).toBeGreaterThan(centre.x);
    expect(track[track.length - 1].x).toBeLessThan(centre.x);
  });
});

describe("2.5 Bullets: travel in a straight line, faster than any creature", () => {
  const field = createGrid(301, 301, () => "open");
  const centre = { x: 150, y: 150 };
  const TICKS = 20;

  it.each(DIRECTIONS)("fired %s, it keeps to its line", (_name, dx, dy) => {
    const track = trackOne(
      shoot(place(field, centre), dx, dy, TICKS + PATIENCE),
    );
    expect(track.length).toBeGreaterThan(TICKS);
    // Spec 3D-3: each tick it moves 0.6 cells along its heading (dx, dy), never back or aside.
    const length = Math.hypot(dx, dy);
    for (let i = 1; i < track.length; i++) {
      const stepX = delta(track[i - 1].x, track[i].x, field.width);
      const stepY = delta(track[i - 1].y, track[i].y, field.height);
      expect(stepX, `tick ${i}`).toBeCloseTo((0.6 * dx) / length, 9);
      expect(stepY, `tick ${i}`).toBeCloseTo((0.6 * dy) / length, 9);
    }
  });

  it.each(DIRECTIONS)(
    "fired %s, it covers more cells than the Vermazer moving fast in the same time",
    (_name, dx, dy) => {
      const states = shoot(place(field, centre), dx, dy, PATIENCE + TICKS);
      const first = states.findIndex((s) => s.shots.length > 0);
      const track = trackOne(states).slice(0, TICKS + 1);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(track).toHaveLength(TICKS + 1);
      const shotCells = Math.max(
        Math.abs(delta(track[0].x, track[TICKS].x, field.width)),
        Math.abs(delta(track[0].y, track[TICKS].y, field.height)),
      );

      let runner = place(field, centre);
      for (let tick = 0; tick < TICKS; tick++) {
        runner = step(runner, input(runner, dx, dy, 0, 0, true));
      }
      const vermazerCells = Math.max(
        Math.abs(runner.vermazer.x - centre.x),
        Math.abs(runner.vermazer.y - centre.y),
      );
      expect(vermazerCells).toBeGreaterThan(0);
      expect(shotCells).toBeGreaterThan(vermazerCells);
    },
  );
});

describe("4.3 step(state, input) with shots", () => {
  const field = createGrid(151, 151, () => "open");

  // A state with a shot in flight in a generated maze, the Vermazer moving and firing.
  function busy(): GameState {
    let state = createGame(29);
    for (let tick = 0; tick < 40; tick++) {
      const [, fx, fy] = DIRECTIONS[tick % DIRECTIONS.length];
      state = step(state, input(state, 1, 0, fx, fy));
    }
    return state;
  }

  it("does not change the state it is given while shots fly", () => {
    const state = shoot(place(field, { x: 75, y: 75 }), 1, 1, PATIENCE).find(
      (s) => s.shots.length > 0,
    );
    if (state === undefined) throw new Error("No shot was fired");
    const before = structuredClone(state);
    for (const [, dx, dy] of DIRECTIONS) {
      step(state, input(state, dx, dy, dx, dy, true));
    }
    expect(state).toEqual(before);
  });

  it("does not change the input it is given", () => {
    const state = busy();
    const fire = input(state, 1, -1, -1, 1, true);
    const before = structuredClone(fire);
    step(state, fire);
    expect(fire).toEqual(before);
  });

  it("gives the same next state for the same state and input", () => {
    const state = busy();
    expect(step(state, input(state, 0, 1, 1, 0))).toEqual(
      step(structuredClone(state), input(state, 0, 1, 1, 0)),
    );
  });

  it("keeps the shots plain data that can be copied", () => {
    const state = busy();
    expect(structuredClone(state)).toEqual(state);
  });

  it("keeps the maze unchanged while shots hit its walls", () => {
    const game = createGame(4);
    let state = game;
    for (let tick = 0; tick < 20 * PATIENCE; tick++) {
      const [, mx, my] = DIRECTIONS[Math.floor(tick / 30) % DIRECTIONS.length];
      const [, fx, fy] = DIRECTIONS[Math.floor(tick / 7) % DIRECTIONS.length];
      state = step(state, input(state, mx, my, fx, fy, tick % 3 === 0));
    }
    expect(state.maze).toEqual(game.maze);
  });
});

describe("2.5 Bullets: moveShots stops shots at walls and corner gaps", () => {
  it("returns no shots and no hits for no shots", () => {
    expect(moveShots(room, [], [])).toEqual({ shots: [], hits: [] });
    expect(moveShots(room, [], [{ x: 5, y: 5, width: 4, height: 4 }])).toEqual({
      shots: [],
      hits: [],
    });
  });

  it.each(DIRECTIONS)(
    "a shot flying %s in a room stops at its wall",
    (_name, dx, dy) => {
      for (const start of [
        { x: 19, y: 19 },
        { x: 1, y: 1 },
        { x: 37, y: 37 },
        { x: 5, y: 30 },
      ]) {
        checkShot(room, shotAt(start, dx, dy), []);
      }
    },
  );

  it.each(DIAGONALS)(
    "a shot flying %s stops at a corner gap, also across the edges",
    (_name, dx, dy) => {
      // Two 2 x 2 holes in the walls that overlap diagonally: between them both straight
      // positions cover a wall. The second set puts the gap across both edges.
      const W = 12;
      const H = 11;
      for (const a of [
        { x: 4, y: 4 },
        { x: dx > 0 ? W - 1 : 0, y: dy > 0 ? H - 1 : 0 },
      ]) {
        const b = { x: a.x + dx, y: a.y + dy };
        const holes = [...cells(shotBox(a)), ...cells(shotBox(b))];
        const keys = new Set(holes.map((c) => `${mod(c.x, W)},${mod(c.y, H)}`));
        const maze = createGrid(W, H, ({ x, y }) =>
          keys.has(`${x},${y}`) ? "open" : "wall",
        );
        expect(fits(maze, b)).toBe(true);
        const flight = fly(maze, shotAt(a, dx, dy), []);
        expect(flight).toEqual({ path: [a], hits: [], ended: true });
        expect(maze.cells).toEqual(
          createGrid(W, H, ({ x, y }) =>
            keys.has(`${x},${y}`) ? "open" : "wall",
          ).cells,
        );
      }
    },
  );

  it("moves several shots independently of each other", () => {
    // In lanes of their own, so they never meet.
    const shots = [
      shotAt({ x: 5, y: 3 }, 0, 1),
      shotAt({ x: 12, y: 37 }, 0, -1),
      shotAt({ x: 20, y: 10 }, 0, 1),
      shotAt({ x: 28, y: 30 }, 0, -1),
      shotAt({ x: 34, y: 20 }, 0, 1),
    ];
    const flights = shots.map((s) => fly(room, s, []));
    const longest = Math.max(...flights.map((f) => f.path.length));

    let together: readonly Shot[] = shots;
    for (let tick = 1; tick < longest + 5; tick++) {
      const result = moveShots(room, together, []);
      expect(result.hits).toEqual([]);
      together = result.shots;
      const expected = flights
        .filter((f) => tick < f.path.length)
        .map((f) => `${f.path[tick].x},${f.path[tick].y}`)
        .sort();
      expect(
        together.map((s) => `${s.x},${s.y}`).sort(),
        `tick ${tick}`,
      ).toEqual(expected);
    }
    expect(together).toEqual([]);
  });

  it("does not change the maze, shots or targets it is given", () => {
    const maze = createGrid(40, 40, ({ x, y }) =>
      x === 0 || y === 0 ? "wall" : "open",
    );
    const shots = [
      shotAt({ x: 5, y: 5 }, 1, 0),
      shotAt({ x: 2, y: 2 }, -1, -1),
    ];
    const targets = [{ x: 8, y: 4, width: 4, height: 4 }];
    const before = structuredClone({ maze, shots, targets });
    moveShots(maze, shots, targets);
    expect({ maze, shots, targets }).toEqual(before);
  });
});

describe("2.5 Bullets: a shot hits an entity when it enters a cell of its footprint", () => {
  // Footprints of the entities in 2.10: ghost (and shot) 2 x 2, Mazerat 4 x 2, nest 4 x 4.
  const SIZES: [name: string, width: number, height: number][] = [
    ["2 x 2", 2, 2],
    ["4 x 2", 4, 2],
    ["4 x 4", 4, 4],
  ];
  const start = { x: 19, y: 19 };

  // A target whose footprint the shot first enters at its k-th step, by the cell of the shot's
  // footprint that leads in its direction: by a corner cell for a diagonal shot.
  function ahead(
    dx: number,
    dy: number,
    k: number,
    width: number,
    height: number,
  ): Box {
    const lead = {
      x: start.x + k * dx + (dx > 0 ? 1 : 0),
      y: start.y + k * dy + (dy > 0 ? 1 : 0),
    };
    return {
      x: dx < 0 ? lead.x - width + 1 : lead.x,
      y: dy < 0 ? lead.y - height + 1 : lead.y,
      width,
      height,
    };
  }

  const cases = DIRECTIONS.flatMap(([name, dx, dy]) =>
    SIZES.map(
      ([size, width, height]) => [name, size, dx, dy, width, height] as const,
    ),
  );

  it.each(cases)(
    "flying %s, it hits a %s target at any distance and never passes it",
    (_name, _size, dx, dy, width, height) => {
      for (let k = 1; k <= 12; k++) {
        const target = ahead(dx, dy, k, width, height);
        const expected = checkShot(room, shotAt(start, dx, dy), [target]);
        // The test's own check: the target is entered at the k-th step.
        expect(expected.hit).toBe(0);
        expect(expected.path).toHaveLength(k);
      }
    },
  );

  it.each(cases)(
    "flying %s, it hits a %s target beside its line exactly when a cell overlaps",
    (_name, _size, dx, dy, width, height) => {
      // Slides the target across the shot's line, one cell at a time, from well clear of it
      // on one side to well clear on the other.
      const target = ahead(dx, dy, 6, width, height);
      const across = dy === 0 ? { x: 0, y: 1 } : { x: 1, y: 0 };
      let hits = 0;
      let misses = 0;
      for (let offset = -7; offset <= 7; offset++) {
        const moved = {
          ...target,
          x: target.x + offset * across.x,
          y: target.y + offset * across.y,
        };
        if (overlaps(room, shotBox(start), moved) || !clear(room, moved))
          continue;
        const expected = checkShot(room, shotAt(start, dx, dy), [moved]);
        if (expected.hit === null) misses++;
        else hits++;
      }
      // The test's own check: the sweep has both hits and near misses.
      expect(hits).toBeGreaterThan(0);
      expect(misses).toBeGreaterThan(1);
    },
  );

  it.each(STRAIGHT)(
    "flying %s, it passes a target that is next to its line but not on it",
    (_name, dx, dy) => {
      // A 4 x 2 target right beside the shot's two cells, on either side.
      for (const side of [-1, 1]) {
        const target: Box =
          dx !== 0
            ? {
                x: start.x + 5 * dx,
                y: side < 0 ? start.y - 2 : start.y + SHOT,
                width: 4,
                height: 2,
              }
            : {
                x: side < 0 ? start.x - 4 : start.x + SHOT,
                y: start.y + 5 * dy,
                width: 4,
                height: 2,
              };
        const expected = checkShot(room, shotAt(start, dx, dy), [target]);
        expect(expected.hit).toBeNull();
      }
    },
  );

  it.each(DIAGONALS)(
    "flying %s, it passes a target just beside the cells it sweeps",
    (_name, dx, dy) => {
      // A 2 x 2 target the shot would hit, moved sideways out of its way: by 2 cells it still
      // overlaps a cell the shot sweeps, by 3 it is just beside them.
      const lead = ahead(dx, dy, 5, 2, 2);
      for (const target of [
        { ...lead, x: lead.x + 2 * dx },
        { ...lead, y: lead.y + 2 * dy },
      ]) {
        expect(checkShot(room, shotAt(start, dx, dy), [target]).hit).toBe(0);
      }
      for (const target of [
        { ...lead, x: lead.x + 3 * dx },
        { ...lead, y: lead.y + 3 * dy },
      ]) {
        const expected = checkShot(room, shotAt(start, dx, dy), [target]);
        expect(expected.hit).toBeNull();
      }
    },
  );

  it.each(DIRECTIONS)(
    "flying %s, it hits only the nearer of two targets in its way",
    (_name, dx, dy) => {
      const near = ahead(dx, dy, 3, 2, 2);
      const far = ahead(dx, dy, 8, 4, 4);
      expect(checkShot(room, shotAt(start, dx, dy), [near, far]).hit).toBe(0);
      expect(checkShot(room, shotAt(start, dx, dy), [far, near]).hit).toBe(1);
    },
  );

  it.each(DIRECTIONS)(
    "flying %s, it does not hit a target behind it",
    (_name, dx, dy) => {
      const behind = ahead(-dx, -dy, 4, 4, 4);
      const expected = checkShot(room, shotAt(start, dx, dy), [behind]);
      expect(expected.hit).toBeNull();
    },
  );

  it.each(DIRECTIONS)(
    "flying %s, a wall in front of a target stops it and a target in front of a wall is hit",
    (_name, dx, dy) => {
      const target = ahead(dx, dy, 8, 2, 2);
      // A wall line across the shot's way, 3 cells beyond the place where it starts.
      const blocking = createGrid(40, 40, ({ x, y }) =>
        x === 0 ||
        y === 0 ||
        (dx !== 0 && x === start.x + (dx > 0 ? SHOT + 3 : -4)) ||
        (dx === 0 && y === start.y + (dy > 0 ? SHOT + 3 : -4))
          ? "wall"
          : "open",
      );
      const stopped = checkShot(blocking, shotAt(start, dx, dy), [target]);
      expect(stopped.hit).toBeNull();
      expect(stopped.path).toHaveLength(4);

      // The same wall line beyond the target.
      const beyond = createGrid(40, 40, ({ x, y }) =>
        x === 0 ||
        y === 0 ||
        (dx !== 0 && x === start.x + (dx > 0 ? SHOT + 12 : -13)) ||
        (dx === 0 && y === start.y + (dy > 0 ? SHOT + 12 : -13))
          ? "wall"
          : "open",
      );
      expect(checkShot(beyond, shotAt(start, dx, dy), [target]).hit).toBe(0);
    },
  );

  it("hits a target whose footprint wraps over an edge", () => {
    const W = 30;
    const H = 24;
    const open = createGrid(W, H, () => "open");
    // A 4 x 2 target over the right edge (columns 28, 29, 0, 1), shot at from either side.
    const target = { x: W - 2, y: 10, width: 4, height: 2 };
    expect(checkShot(open, shotAt({ x: 20, y: 10 }, 1, 0), [target]).hit).toBe(
      0,
    );
    expect(checkShot(open, shotAt({ x: 8, y: 11 }, -1, 0), [target]).hit).toBe(
      0,
    );
    // A 4 x 4 target over the bottom-right corner, shot at diagonally.
    const corner = { x: W - 2, y: H - 2, width: 4, height: 4 };
    expect(checkShot(open, shotAt({ x: 10, y: 4 }, 1, 1), [corner]).hit).toBe(
      0,
    );
    expect(checkShot(open, shotAt({ x: 10, y: 9 }, -1, -1), [corner]).hit).toBe(
      0,
    );
  });

  it("counts a hit for every shot that hits, also on the same target", () => {
    const target = { x: 18, y: 18, width: 4, height: 4 };
    const shots = [
      shotAt({ x: 5, y: 19 }, 1, 0),
      shotAt({ x: 33, y: 20 }, -1, 0),
      shotAt({ x: 19, y: 5 }, 0, 1),
    ];
    const others = [{ x: 30, y: 30, width: 2, height: 2 }, target];
    const hits: number[] = [];
    let flying: readonly Shot[] = shots;
    for (let tick = 0; tick < 100 && flying.length > 0; tick++) {
      const result = moveShots(room, flying, others);
      hits.push(...result.hits);
      flying = result.shots;
    }
    expect(flying).toEqual([]);
    expect(hits).toEqual([1, 1, 1]);
  });

  it("a shot that hits disappears while the others fly on", () => {
    const target = { x: 10, y: 5, width: 2, height: 2 };
    const hitter = shotAt({ x: 5, y: 5 }, 1, 0);
    const passer = shotAt({ x: 5, y: 30 }, 1, 0);
    const alone = fly(room, passer, []);
    let flying: readonly Shot[] = [hitter, passer];
    let hitAt = -1;
    for (let tick = 1; tick < alone.path.length; tick++) {
      const result = moveShots(room, flying, [target]);
      flying = result.shots;
      if (result.hits.length > 0) {
        expect(result.hits).toEqual([0]);
        hitAt = tick;
      }
      expect(flying.map((s) => ({ x: s.x, y: s.y }))).toContainEqual(
        alone.path[tick],
      );
    }
    expect(hitAt).toBeGreaterThan(0);
    expect(flying).toHaveLength(1);
  });
});
