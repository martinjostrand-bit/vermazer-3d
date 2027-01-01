import { describe, expect, it } from "vitest";
import { createGrid, type Grid, type Point } from "../../src/core/grid";
import { TICK_MS } from "../../src/core/loop";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as page from "../../src/page";
import { figuresView } from "../../src/render/view";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-6 (Effects: Plasma, Wall blast, Mazerat explosion), 3D-11 (Modules), 3D-3 (Firing),
// 2.4, 2.5 and 3D-12.1 WP 15c: the game state keeps, as view-only data, the wall contacts of the
// Vermazer's shots and the Mazerats killed by any shot on the latest tick, as it keeps bursts
// (3, A ghost's burst). The rules never read them (see tests/sim/plasma.test.ts).
//
// - `state.wallContacts`: one `{ x, y, dx, dy }` for each Vermazer's shot blocked by a wall on
//   the latest tick, stopping or bouncing (3D-3), in the shots' order. (x, y) is the point on the
//   face of the nearest wall cell on the blocked axis, in map cells: on that axis the face's
//   coordinate (a whole number: c for a wall column c met moving east, c + 1 moving west, and
//   likewise on y), on the other axis the shot's centre when that axis is blocked (after the x
//   part of the move, for a y block). (dx, dy) is the face's facing, out of it toward where the
//   shot came from: (−1, 0) for a face met moving east, (1, 0) moving west, (0, −1) moving south,
//   (0, 1) moving north. A shot blocked on both axes in one tick has one contact, at the corner
//   point of the two faces, facing diagonally out of it (both dx and dy ±1). Mazerats' shots
//   make none. Coordinates are compared modulo the maze's size (2.1, wrap-around). The blast
//   itself is drawn 0.05 cells out from this point (tests/unit/plasma.test.ts).
// - `state.mazeratsKilled`: the top-left corner of the face half (2.4: its right half when it
//   goes down-left, left or up-left, else its left half; 2 x 2 cells) of each Mazerat killed by a
//   shot, the Vermazer's or a Mazerat's, on the latest tick, at its position on that tick, in the
//   Mazerats' order, wrapped into the maze. A Mazerat whose hit leaves a ghost (a hit only on its
//   spear half with ghosts on, 2.4) is not in it, and a ghost killed by a shot is never in it.
//   The Mazerat explosion is centred on that face half (3D-6), and the Mazerat's model is not
//   drawn from that tick on.
// - Both are empty in a new game and on every tick on which nothing of the kind happened.
// - `advanceGame` (src/page.ts, see tests/unit/page.test.ts) also returns `wallContacts` and
//   `mazeratsKilled`: those of all the ticks it ran, in order, since the page reads each tick's
//   view-only data, as it does the bursts.

type Shot = GameState["shots"][number];
type Mazerat = GameState["mazerats"][number];
type Ghost = GameState["ghosts"][number];
type MazeratShot = GameState["mazeratShots"][number];

interface Contact {
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
}

const PLACES = 9; // decimal places positions are compared to
const NEVER = Number.MAX_SAFE_INTEGER; // a nest's or Mazerat's wait that never runs out
const SIZE = 240; // the test fields are SIZE x SIZE cells

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

// A SIZE x SIZE field whose walls are where `wall` says.
function field(wall: (p: Point) => boolean = () => false): Grid {
  return createGrid(SIZE, SIZE, (p) => (wall(p) ? "wall" : "open"));
}

// Walls: a band of wall columns or rows, all the way across the field.
const COLUMNS_150 = field(({ x }) => x >= 150 && x <= 155);
const COLUMNS_25 = field(({ x }) => x >= 25 && x <= 30);
const ROWS_150 = field(({ y }) => y >= 150 && y <= 155);
const ROWS_25 = field(({ y }) => y >= 25 && y <= 30);
const COLUMN_0 = field(({ x }) => x === 0);
// Two bands crossing, with inside corners at (150, 150) and at (31, 31).
const CORNERS = field(
  ({ x, y }) =>
    (x >= 150 && x <= 155) ||
    (y >= 150 && y <= 155) ||
    (x >= 25 && x <= 30) ||
    (y >= 25 && y <= 30),
);
const OPEN = field();

const V = { x: 100, y: 80 }; // the Vermazer, clear of every wall above

interface Setup {
  readonly skill?: string;
  readonly maze?: Grid;
  readonly vermazer?: Point & { readonly heading?: number };
  readonly nests?: readonly Point[];
  readonly shots?: readonly Shot[];
  readonly mazerats?: readonly Mazerat[];
  readonly ghosts?: readonly Ghost[];
  readonly mazeratShots?: readonly MazeratShot[];
}

// A game at `skill` (A1 if not given) in `maze` (the open field if not given), with the Vermazer
// at `vermazer` (V facing heading 0 if not given) in play, and only what the setup names. Nests
// are copies of a new game's nest whose wait never runs out.
function arena(setup: Setup = {}): GameState {
  const game = createGame(1, setup.skill ?? "A1");
  return {
    ...game,
    maze: setup.maze ?? OPEN,
    vermazer: { ...game.vermazer, heading: 0, ...(setup.vermazer ?? V) },
    nests: (setup.nests ?? []).map((h) => ({
      ...game.nests[0],
      x: h.x,
      y: h.y,
      hits: 0,
      wait: NEVER,
    })),
    mazerats: setup.mazerats ?? [],
    ghosts: setup.ghosts ?? [],
    shots: setup.shots ?? [],
    mazeratShots: setup.mazeratShots ?? [],
    respawn: 0,
  };
}

function rad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

// A Vermazer's shot at (x, y) along `heading`, with `bounces` bounces left.
function shotAt(x: number, y: number, heading: number, bounces = 0): Shot {
  return {
    x,
    y,
    dx: Math.cos(rad(heading)),
    dy: Math.sin(rad(heading)),
    bounces,
    number: 1,
  };
}

// A Mazerat at (x, y) going (dx, dy) that does not step on these ticks.
function mazerat(
  x: number,
  y: number,
  dx: -1 | 0 | 1,
  dy: -1 | 0 | 1,
  id: number,
): Mazerat {
  return { x, y, dx, dy, turn: 1, wait: 1000, id };
}

function contactsOf(state: GameState): Contact[] {
  return state.wallContacts.map(({ x, y, dx, dy }) => ({ x, y, dx, dy }));
}

function killsOf(state: GameState): Point[] {
  return state.mazeratsKilled.map(({ x, y }) => ({ x, y }));
}

function expectContact(
  maze: Grid,
  actual: Contact | undefined,
  expected: Contact,
  what: string,
): void {
  expect(actual, what).toBeDefined();
  if (actual === undefined) return;
  // The same place modulo the maze's size, the short way round.
  const off = (a: number, b: number, size: number) => {
    const d = mod(a - b, size);
    return Math.min(d, size - d);
  };
  expect(
    off(actual.x, expected.x, maze.width),
    `${what}: x is ${actual.x}, expected ${expected.x}`,
  ).toBeCloseTo(0, PLACES);
  expect(
    off(actual.y, expected.y, maze.height),
    `${what}: y is ${actual.y}, expected ${expected.y}`,
  ).toBeCloseTo(0, PLACES);
  expect(actual.dx, `${what}: dx`).toBe(expected.dx);
  expect(actual.dy, `${what}: dy`).toBe(expected.dy);
}

function expectKills(actual: readonly Point[], expected: readonly Point[]) {
  expect(actual.map((p) => ({ x: mod(p.x, SIZE), y: mod(p.y, SIZE) }))).toEqual(
    expected,
  );
}

describe("3D-6 Effects: Plasma, the view-only fields in a new game", () => {
  it.each([
    [1, "A1"],
    [42, "M5"],
    [2026, "Z9"],
    [7, "D3"],
  ])(
    "a new game (seed %d, %s) has no wall contacts and no Mazerats killed",
    (seed, skill) => {
      const game = createGame(seed, skill);
      expect(game.wallContacts).toEqual([]);
      expect(game.mazeratsKilled).toEqual([]);
    },
  );
});

describe("3D-6 Effects: Wall blast, a contact where a Vermazer's shot stops at a wall (3D-3)", () => {
  // With bouncing off (A1) a blocked shot disappears where it stood (3D-3).
  it.each([
    [
      "east",
      COLUMNS_150,
      shotAt(147.7, 40.3, 0),
      { x: 150, y: 41.3, dx: -1, dy: 0 },
    ],
    [
      "west",
      COLUMNS_25,
      shotAt(31.3, 40.3, 180),
      { x: 31, y: 41.3, dx: 1, dy: 0 },
    ],
    [
      "south",
      ROWS_150,
      shotAt(60.3, 147.7, 90),
      { x: 61.3, y: 150, dx: 0, dy: -1 },
    ],
    [
      "north",
      ROWS_25,
      shotAt(60.3, 31.3, 270),
      { x: 61.3, y: 31, dx: 0, dy: 1 },
    ],
  ] as const)(
    "moving %s, at the face of the nearest wall cell, facing out of it",
    (_, maze, shot, expected) => {
      const after = step(arena({ maze, shots: [shot] }), NO_INPUT);
      // Guard: the shot stopped at the wall.
      expect(after.shots).toEqual([]);
      const contacts = contactsOf(after);
      expect(contacts).toHaveLength(1);
      expectContact(maze, contacts[0], expected, "the contact");
    },
  );

  it("moving south at 60°, the x part of the move is made before the y block: the contact is at the shot's centre after it, though the shot disappears where it stood", () => {
    const shot = shotAt(60.3, 147.7, 60);
    const after = step(arena({ maze: ROWS_150, shots: [shot] }), NO_INPUT);
    expect(after.shots).toEqual([]);
    const contacts = contactsOf(after);
    expect(contacts).toHaveLength(1);
    expectContact(
      ROWS_150,
      contacts[0],
      { x: 60.3 + 0.6 * Math.cos(rad(60)) + 1, y: 150, dx: 0, dy: -1 },
      "the contact",
    );
  });

  it("head-on with bounces left (G1), it stops and makes a contact all the same", () => {
    const after = step(
      arena({
        skill: "G1",
        maze: COLUMNS_150,
        shots: [shotAt(147.7, 40.3, 0, 5)],
      }),
      NO_INPUT,
    );
    expect(after.shots).toEqual([]);
    const contacts = contactsOf(after);
    expect(contacts).toHaveLength(1);
    expectContact(
      COLUMNS_150,
      contacts[0],
      { x: 150, y: 41.3, dx: -1, dy: 0 },
      "the contact",
    );
  });

  it("across the maze's edges: at wall column 0 met moving east from column 238, and moving west from column 1", () => {
    const east = step(
      arena({ maze: COLUMN_0, shots: [shotAt(238.3, 40.3, 0)] }),
      NO_INPUT,
    );
    expect(east.shots).toEqual([]);
    expect(contactsOf(east)).toHaveLength(1);
    expectContact(
      COLUMN_0,
      contactsOf(east)[0],
      { x: 0, y: 41.3, dx: -1, dy: 0 },
      "moving east",
    );
    const west = step(
      arena({ maze: COLUMN_0, shots: [shotAt(1.3, 40.3, 180)] }),
      NO_INPUT,
    );
    expect(west.shots).toEqual([]);
    expect(contactsOf(west)).toHaveLength(1);
    expectContact(
      COLUMN_0,
      contactsOf(west)[0],
      { x: 1, y: 41.3, dx: 1, dy: 0 },
      "moving west",
    );
  });

  it("two shots blocked on one tick make a contact each, in the shots' order", () => {
    const after = step(
      arena({
        maze: COLUMNS_150,
        shots: [
          { ...shotAt(147.7, 40.3, 0), number: 1 },
          { ...shotAt(147.9, 60.5, 0), number: 2 },
        ],
      }),
      NO_INPUT,
    );
    const contacts = contactsOf(after);
    expect(contacts).toHaveLength(2);
    expectContact(
      COLUMNS_150,
      contacts[0],
      { x: 150, y: 41.3, dx: -1, dy: 0 },
      "the first",
    );
    expectContact(
      COLUMNS_150,
      contacts[1],
      { x: 150, y: 61.5, dx: -1, dy: 0 },
      "the second",
    );
  });
});

describe("3D-6 Effects: Wall blast, a contact on each bounce (3D-3)", () => {
  // With bouncing on (G1) and bounces left, a shot 30° off a wall bounces (3D-3).
  it.each([
    [
      "east",
      COLUMNS_150,
      shotAt(147.7, 40.3, 30, 3),
      { x: 150, y: 41.3, dx: -1, dy: 0 },
    ],
    [
      "west",
      COLUMNS_25,
      shotAt(31.3, 40.3, 150, 3),
      { x: 31, y: 41.3, dx: 1, dy: 0 },
    ],
    [
      "south",
      ROWS_150,
      shotAt(60.3, 147.7, 60, 3),
      { x: 60.3 + 0.6 * Math.cos(rad(60)) + 1, y: 150, dx: 0, dy: -1 },
    ],
    [
      "north",
      ROWS_25,
      shotAt(60.3, 31.3, 300, 3),
      { x: 60.3 + 0.6 * Math.cos(rad(300)) + 1, y: 31, dx: 0, dy: 1 },
    ],
  ] as const)(
    "bouncing off a wall met moving %s, at the touched face, facing out of it",
    (_, maze, shot, expected) => {
      const after = step(arena({ skill: "G1", maze, shots: [shot] }), NO_INPUT);
      // Guard: the shot bounced and flies on.
      expect(after.shots).toHaveLength(1);
      const contacts = contactsOf(after);
      expect(contacts).toHaveLength(1);
      expectContact(maze, contacts[0], expected, "the contact");
    },
  );

  it("a shot bouncing along a corridor makes one contact on each bounce tick, at the face it touched, none between, and one where it stops", () => {
    // A corridor 400 cells long, open from row 1 to row 8, with walls on rows 0 and 9. The shot
    // at heading 30 bounces between them; the Vermazer stands far ahead of it.
    const corridor = createGrid(400, 10, ({ y }) =>
      y === 0 || y === 9 ? "wall" : "open",
    );
    let state = arena({
      skill: "G1",
      maze: corridor,
      vermazer: { x: 300, y: 3 },
      shots: [shotAt(10, 2.15, 30, 8)],
    });
    let bounces = 0;
    let stopped = false;
    for (let tick = 1; tick <= 400 && !stopped; tick++) {
      const before = state;
      state = step(state, NO_INPUT);
      const was = before.shots[0];
      const now = state.shots[0];
      const contacts = contactsOf(state);
      const what = `tick ${tick}`;
      const south = was.dy > 0;
      const face = { y: south ? 9 : 1, dx: 0, dy: south ? -1 : 1 };
      if (now === undefined) {
        // Stopped at the wall with no bounces left, the x part of its move made.
        stopped = true;
        expect(contacts, what).toHaveLength(1);
        expectContact(
          corridor,
          contacts[0],
          { ...face, x: was.x + 0.6 * was.dx + 1 },
          what,
        );
      } else if (Math.sign(now.dy) !== Math.sign(was.dy)) {
        bounces++;
        expect(contacts, what).toHaveLength(1);
        expectContact(corridor, contacts[0], { ...face, x: now.x + 1 }, what);
      } else {
        expect(contacts, what).toEqual([]);
      }
    }
    // Guard: it bounced 8 times, then stopped.
    expect(bounces).toBe(8);
    expect(stopped).toBe(true);
  });

  it("a shot that bounces and then hits a Mazerat at its new place on the same tick makes a contact and a kill", () => {
    const after = step(
      arena({
        skill: "G1",
        maze: COLUMNS_150,
        shots: [shotAt(147.7, 39.8, 30, 3)],
        mazerats: [mazerat(144, 42, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    // Guard: the shot hit the Mazerat.
    expect(after.shots).toEqual([]);
    expect(after.mazerats).toEqual([]);
    const contacts = contactsOf(after);
    expect(contacts).toHaveLength(1);
    expectContact(
      COLUMNS_150,
      contacts[0],
      { x: 150, y: 40.8, dx: -1, dy: 0 },
      "the contact",
    );
    expectKills(killsOf(after), [{ x: 144, y: 42 }]);
  });
});

describe("3D-6 Effects: Wall blast, one contact where a shot is blocked on both axes at a corner", () => {
  it.each([
    [
      "south-east",
      shotAt(147.7, 147.7, 45, 3),
      { x: 150, y: 150, dx: -1, dy: -1 },
    ],
    ["north-west", shotAt(31.3, 31.3, 225, 3), { x: 31, y: 31, dx: 1, dy: 1 }],
    [
      "south-west",
      shotAt(31.3, 147.7, 135, 3),
      { x: 31, y: 150, dx: 1, dy: -1 },
    ],
    [
      "north-east",
      shotAt(147.7, 31.3, 315, 3),
      { x: 150, y: 31, dx: -1, dy: 1 },
    ],
  ] as const)(
    "moving %s into an inside corner, bouncing twice: at the corner point of the two faces, facing diagonally out of it",
    (_, shot, expected) => {
      const after = step(
        arena({ skill: "G1", maze: CORNERS, shots: [shot] }),
        NO_INPUT,
      );
      // Guard: it bounced on both axes and flies back the way it came.
      expect(after.shots).toHaveLength(1);
      expect(Math.sign(after.shots[0].dx)).toBe(-Math.sign(shot.dx));
      expect(Math.sign(after.shots[0].dy)).toBe(-Math.sign(shot.dy));
      const contacts = contactsOf(after);
      expect(contacts).toHaveLength(1);
      expectContact(CORNERS, contacts[0], expected, "the contact");
    },
  );

  it("a shot with one bounce left bounces on x and stops on y: one contact, at the corner", () => {
    const after = step(
      arena({
        skill: "G1",
        maze: CORNERS,
        shots: [shotAt(147.7, 147.7, 45, 1)],
      }),
      NO_INPUT,
    );
    expect(after.shots).toEqual([]);
    const contacts = contactsOf(after);
    expect(contacts).toHaveLength(1);
    expectContact(
      CORNERS,
      contacts[0],
      { x: 150, y: 150, dx: -1, dy: -1 },
      "the contact",
    );
  });

  it("a shot that stops on x is not tried on y: one contact, on the x face only", () => {
    // A1: no bounces, so it disappears at its x block.
    const after = step(
      arena({ maze: CORNERS, shots: [shotAt(147.7, 147.7, 45)] }),
      NO_INPUT,
    );
    expect(after.shots).toEqual([]);
    const contacts = contactsOf(after);
    expect(contacts).toHaveLength(1);
    expectContact(
      CORNERS,
      contacts[0],
      { x: 150, y: 148.7, dx: -1, dy: 0 },
      "the contact",
    );
  });
});

describe("3D-6 Effects: Wall blast, no contact without a Vermazer's shot blocked by a wall", () => {
  it("a Mazerat's shot that disappears at a wall makes none", () => {
    const after = step(
      arena({
        maze: COLUMNS_150,
        mazeratShots: [{ x: 148, y: 40, dx: 1, dy: 0, age: 0 }],
      }),
      NO_INPUT,
    );
    // Guard: it stepped into the wall and disappeared.
    expect(after.mazeratShots).toEqual([]);
    expect(contactsOf(after)).toEqual([]);
  });

  it("a shot flying freely makes none", () => {
    const after = step(arena({ shots: [shotAt(40.3, 40.3, 20)] }), NO_INPUT);
    expect(after.shots).toHaveLength(1);
    expect(contactsOf(after)).toEqual([]);
  });

  it("a shot that hits a Mazerat makes none", () => {
    const after = step(
      arena({
        maze: COLUMNS_150,
        shots: [shotAt(140.5, 40, 0)],
        mazerats: [mazerat(140, 40, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(contactsOf(after)).toEqual([]);
  });

  it("firing flush against a wall fires no shot and makes none", () => {
    const begin = arena({
      maze: COLUMNS_150,
      vermazer: { x: 146, y: 40, heading: 0 },
    });
    const after = step(begin, { ...NO_INPUT, fire: true });
    // Guard: no shot was fired.
    expect(after.shots).toEqual([]);
    expect(after.shotsFired).toBe(begin.shotsFired);
    expect(contactsOf(after)).toEqual([]);
  });

  it("the contacts are set on their tick and empty on the next", () => {
    const blocked = step(
      arena({ maze: COLUMNS_150, shots: [shotAt(147.7, 40.3, 0)] }),
      NO_INPUT,
    );
    expect(contactsOf(blocked)).toHaveLength(1);
    const next = step(blocked, NO_INPUT);
    expect(contactsOf(next)).toEqual([]);
    expect(contactsOf(step(next, NO_INPUT))).toEqual([]);
  });
});

describe("3D-6 Effects: Mazerat explosion, a Mazerat killed by a shot (2.4, 2.5)", () => {
  it("one killed by a Vermazer's shot: its face half, and its model gone from that tick", () => {
    const before = arena({
      nests: [{ x: 200, y: 200 }],
      shots: [shotAt(60.5, 30, 90)],
      mazerats: [mazerat(60, 30, 1, 0, 1), mazerat(100, 120, 0, 1, 2)],
    });
    const after = step(before, NO_INPUT);
    expectKills(killsOf(after), [{ x: 60, y: 30 }]);
    // Its model is not drawn from that tick on: only the other Mazerat is.
    expect(after.mazerats.map((m) => m.id)).toEqual([2]);
    const drawn = figuresView(before, after, 0.5);
    expect(drawn.mazerats).toHaveLength(1);
    expect(drawn.mazerats[0]).toEqual({ x: 100, y: 120 });
  });

  it.each([
    ["right", 1, 0, { x: 60, y: 30 }],
    ["up-right", 1, -1, { x: 60, y: 30 }],
    ["down", 0, 1, { x: 60, y: 30 }],
    ["up", 0, -1, { x: 60, y: 30 }],
    ["left", -1, 0, { x: 62, y: 30 }],
    ["down-left", -1, 1, { x: 62, y: 30 }],
    ["up-left", -1, -1, { x: 62, y: 30 }],
  ] as const)(
    "one facing %s at (60, 30) hit on its left half: centred on its face half, at %o",
    (_, dx, dy, face) => {
      const after = step(
        arena({
          shots: [shotAt(60, 30, 90)],
          mazerats: [mazerat(60, 30, dx, dy, 1)],
        }),
        NO_INPUT,
      );
      expect(after.mazerats).toEqual([]);
      expectKills(killsOf(after), [face]);
    },
  );

  it("one facing left hit on its right half (the face half) and one facing right hit on its right half (the spear half, ghosts off): each at its face half", () => {
    const left = step(
      arena({
        shots: [shotAt(62.5, 30, 90)],
        mazerats: [mazerat(60, 30, -1, 0, 1)],
      }),
      NO_INPUT,
    );
    expectKills(killsOf(left), [{ x: 62, y: 30 }]);
    const right = step(
      arena({
        shots: [shotAt(62.5, 30, 90)],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expectKills(killsOf(right), [{ x: 60, y: 30 }]);
  });

  it("one facing left whose face half is across the maze's right edge: wrapped into the maze", () => {
    const after = step(
      arena({
        shots: [shotAt(238, 30, 90)],
        mazerats: [mazerat(238, 30, -1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(killsOf(after)).toHaveLength(1);
    expect(mod(killsOf(after)[0].x, SIZE)).toBe(0);
    expect(killsOf(after)[0].y).toBe(30);
  });

  it("one killed by a Mazerat's shot", () => {
    const after = step(
      arena({
        mazeratShots: [{ x: 60, y: 30, dx: 0, dy: 1, age: 0 }],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expectKills(killsOf(after), [{ x: 60, y: 30 }]);
  });

  it("one hit by two shots on one tick is killed once", () => {
    const after = step(
      arena({
        shots: [
          { ...shotAt(60, 30, 90), number: 1 },
          { ...shotAt(62, 30, 90), number: 2 },
        ],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expectKills(killsOf(after), [{ x: 60, y: 30 }]);
  });

  it("two killed on one tick, in the Mazerats' order", () => {
    const after = step(
      arena({
        shots: [
          { ...shotAt(60, 50, 90), number: 1 },
          { ...shotAt(60, 30, 90), number: 2 },
        ],
        mazerats: [mazerat(60, 30, 1, 0, 1), mazerat(60, 50, -1, 0, 2)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expectKills(killsOf(after), [
      { x: 60, y: 30 },
      { x: 62, y: 50 },
    ]);
  });

  it("the Mazerats killed are set on their tick and empty on the next", () => {
    const killed = step(
      arena({
        nests: [{ x: 200, y: 200 }],
        shots: [shotAt(60, 30, 90)],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(killsOf(killed)).toHaveLength(1);
    const next = step(killed, NO_INPUT);
    expect(killsOf(next)).toEqual([]);
    expect(killsOf(step(next, NO_INPUT))).toEqual([]);
  });
});

describe("3D-6 Effects: Mazerat explosion, none for a hit that leaves a ghost or for a ghost (2.4)", () => {
  it("with ghosts on (D1), a Vermazer's shot only on the spear half leaves a ghost and no explosion", () => {
    const after = step(
      arena({
        skill: "D1",
        shots: [shotAt(62.5, 30, 90)],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    // Guard: the Mazerat became a ghost on its face half.
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts.map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 60, y: 30 },
    ]);
    expect(killsOf(after)).toEqual([]);
  });

  it("with ghosts on (D1), a Mazerat facing left hit only on its spear half (the left) leaves a ghost and no explosion", () => {
    const after = step(
      arena({
        skill: "D1",
        shots: [shotAt(59.5, 30, 90)],
        mazerats: [mazerat(60, 30, -1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts.map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 62, y: 30 },
    ]);
    expect(killsOf(after)).toEqual([]);
  });

  it("with ghosts on (D1), a Mazerat's shot only on the spear half leaves a ghost and no explosion", () => {
    const after = step(
      arena({
        skill: "D1",
        mazeratShots: [{ x: 62, y: 30, dx: 0, dy: 1, age: 0 }],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts).toHaveLength(1);
    expect(killsOf(after)).toEqual([]);
  });

  it("with ghosts on (D1), a hit on the face half explodes, with no ghost", () => {
    const after = step(
      arena({
        skill: "D1",
        shots: [shotAt(60, 30, 90)],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts).toEqual([]);
    expectKills(killsOf(after), [{ x: 60, y: 30 }]);
  });

  it("with ghosts off (A1), the same spear-half hit explodes, centred on the face half", () => {
    const after = step(
      arena({
        shots: [shotAt(62.5, 30, 90)],
        mazerats: [mazerat(60, 30, 1, 0, 1)],
      }),
      NO_INPUT,
    );
    expect(after.mazerats).toEqual([]);
    expect(after.ghosts).toEqual([]);
    expectKills(killsOf(after), [{ x: 60, y: 30 }]);
  });

  it("a ghost killed by a Vermazer's shot has no explosion", () => {
    const ghost: Ghost = {
      x: 60,
      y: 30,
      dx: 1,
      dy: 0,
      turn: 1,
      straight: false,
      wait: 1000,
      id: 1,
    };
    const after = step(
      arena({ skill: "D1", shots: [shotAt(60.5, 30.5, 90)], ghosts: [ghost] }),
      NO_INPUT,
    );
    // Guard: the ghost was hit.
    expect(after.ghosts).toEqual([]);
    expect(after.shots).toEqual([]);
    expect(killsOf(after)).toEqual([]);
  });

  it("a ghost killed by a Mazerat's shot has no explosion", () => {
    const ghost: Ghost = {
      x: 60,
      y: 30,
      dx: 1,
      dy: 0,
      turn: 1,
      straight: false,
      wait: 1000,
      id: 1,
    };
    const after = step(
      arena({
        skill: "D1",
        mazeratShots: [{ x: 60, y: 30, dx: 0, dy: 1, age: 0 }],
        ghosts: [ghost],
      }),
      NO_INPUT,
    );
    expect(after.ghosts).toEqual([]);
    expect(killsOf(after)).toEqual([]);
  });
});

describe("3D-6 Effects: Plasma, the page reads the view-only fields of every tick it runs (4.3)", () => {
  const FRAME_OF_FOUR = 4.5 * TICK_MS;

  // A game kept from being won by a nest that never spawns: on its first tick a shot stops at
  // the wall and another kills a Mazerat; on its third tick a second shot stops at the wall.
  function busy(): GameState {
    return arena({
      maze: COLUMNS_150,
      nests: [{ x: 200, y: 200 }],
      shots: [
        { ...shotAt(147.7, 40.3, 0), number: 1 },
        { ...shotAt(60, 30, 90), number: 2 },
        { ...shotAt(146.5, 60.3, 0), number: 3 },
      ],
      mazerats: [mazerat(60, 30, 1, 0, 1)],
    });
  }

  it("a frame of four ticks gives the contacts and kills of all four, in order, though its last tick has none", () => {
    const result = page.advanceGame(busy(), NO_INPUT, 0, FRAME_OF_FOUR);
    // Guard: four ticks ran, and the last (the fourth) kept none.
    expect(result.state.ticks).toBe(busy().ticks + 4);
    expect(result.state.wallContacts).toEqual([]);
    expect(result.state.mazeratsKilled).toEqual([]);
    const contacts = result.wallContacts.map(({ x, y, dx, dy }): Contact => ({
      x,
      y,
      dx,
      dy,
    }));
    expect(contacts).toHaveLength(2);
    expectContact(
      COLUMNS_150,
      contacts[0],
      { x: 150, y: 41.3, dx: -1, dy: 0 },
      "on the first tick",
    );
    expectContact(
      COLUMNS_150,
      contacts[1],
      { x: 150, y: 61.3, dx: -1, dy: 0 },
      "on the third tick",
    );
    expectKills(
      result.mazeratsKilled.map(({ x, y }) => ({ x, y })),
      [{ x: 60, y: 30 }],
    );
  });

  it("a frame that runs no tick gives none", () => {
    const result = page.advanceGame(busy(), NO_INPUT, 0, 0.5 * TICK_MS);
    expect(result.wallContacts).toEqual([]);
    expect(result.mazeratsKilled).toEqual([]);
  });

  it("frames of one tick each give each tick's own", () => {
    const input: InputState = NO_INPUT;
    const first = page.advanceGame(busy(), input, 0, TICK_MS);
    expect(first.wallContacts).toHaveLength(1);
    expect(first.mazeratsKilled).toHaveLength(1);
    const second = page.advanceGame(
      first.state,
      input,
      first.carriedMs,
      TICK_MS,
    );
    expect(second.wallContacts).toEqual([]);
    expect(second.mazeratsKilled).toEqual([]);
    const third = page.advanceGame(
      second.state,
      input,
      second.carriedMs,
      TICK_MS,
    );
    expect(third.wallContacts).toHaveLength(1);
    expect(third.mazeratsKilled).toEqual([]);
  });
});
