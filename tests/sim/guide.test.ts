import { describe, expect, it } from "vitest";
import { cellAt, type Grid, type Point } from "../../src/core/grid";
import { createRng, nextFloat, type Rng } from "../../src/core/rng";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
} from "../../src/core/state";
import {
  COLS,
  ROWS,
  HEIGHT,
  WIDTH,
  joinsAway,
  joinsOf,
  key,
  neighbour,
  opposite,
  room,
  roomCell,
  roomOfCell,
  SIDES,
  sidesOf,
  startIn,
  type Room,
} from "../guide-maze";
// Namespace import, so that a missing export fails these tests one by one.
import * as guide from "../../src/core/guide";
import { keysFor } from "../aim";

// Spec 2.10 (Rooms), 3.3, 6.2 and 9.1 WP 25: over many seeds and positions, the 6.2 guide
// invariant holds: whenever a maze guide is found, the guide room has 3 or 4 open sides, its exit
// is one of them, and the room beyond the exit is one join closer to the target's room than the
// guide room is. And the rooms form a tree. See tests/unit/guide.test.ts for the API.
//
// Spec 3D-7, 3D-11 (Invariants) and 3D-12.1 WP 20: it holds at digits 1 to 5 with the targets of
// 3D-7, the nests and, with none left, the Mazerats and ghosts; and there is no guide at 6 to 9.
// 6.3 rule 2, WP 20: these tests checked a guide at the letters A to E at any digit, and none with
// no nest left.
//
// Besides the invariant, each guide found (or not found) is checked against the rules of 3.3
// worked out here from the maze cells: the target, the path, the guide room and when there is
// none.

type Axis = -1 | 0 | 1;

function draw(rng: Rng, n: number): [number, Rng] {
  const [f, next] = nextFloat(rng);
  return [Math.floor(f * n), next];
}

function fits(maze: Grid, p: Point, width: number, height: number): boolean {
  for (let dy = 0; dy < height; dy++) {
    for (let dx = 0; dx < width; dx++) {
      if (cellAt(maze, { x: p.x + dx, y: p.y + dy }) === "wall") return false;
    }
  }
  return true;
}

// The room of the cell 2 right and 2 down from a position (3.3).
function roomAt(p: Point): Room {
  return roomOfCell({ x: p.x + 2, y: p.y + 2 });
}

// Spec 3D-7, Target: the rooms of what the guide may lead to, in order: the nests' while one is
// standing, else the Mazerats' and then the ghosts'.
function targetRooms(state: GameState): Room[] {
  if (state.nests.length > 0) return state.nests.map(roomAt);
  return [
    ...state.mazerats.map((m) => roomOfCell({ x: m.x + 2, y: m.y + 1 })),
    ...state.ghosts.map((g) => roomOfCell({ x: g.x + 1, y: g.y + 1 })),
  ];
}

// The joins of a maze, and the number of joins to each room from a room, kept once worked out.
interface Rooms {
  readonly joins: Map<string, Room[]>;
  readonly from: (rm: Room) => Map<string, number>;
}

function roomsOf(maze: Grid): Rooms {
  const joins = joinsOf(maze);
  const cache = new Map<string, Map<string, number>>();
  return {
    joins,
    from(rm) {
      let d = cache.get(key(rm));
      if (d === undefined) {
        d = joinsAway(joins, rm);
        cache.set(key(rm), d);
      }
      return d;
    },
  };
}

// The rooms from `from` to `to` (the one path in a tree), both included.
function pathTo(rooms: Rooms, from: Room, to: Room): Room[] {
  const dist = rooms.from(to);
  const path = [from];
  let at = from;
  while (key(at) !== key(to)) {
    const d = dist.get(key(at)) as number;
    const next = (rooms.joins.get(key(at)) ?? []).find(
      (n) => dist.get(key(n)) === d - 1,
    );
    if (next === undefined) throw new Error("no path");
    path.push(next);
    at = next;
  }
  return path;
}

// Checks the guide of `state` against 6.2, 3.3 and 3D-7. Returns whether one was found.
function checkGuide(state: GameState, rooms: Rooms, what: string): boolean {
  const g = guide.mazeGuide(state);
  const digitOn = Number(state.skill[1]) <= 5;
  const targets = targetRooms(state);
  if (!digitOn || state.respawn > 0 || targets.length === 0) {
    expect(g, `${what}: no guide`).toBeUndefined();
    return false;
  }
  // Spec 3D-3 and 3D-7: the room of the Vermazer's grid position.
  const from = roomAt({
    x: Math.round(state.vermazer.x),
    y: Math.round(state.vermazer.y),
  });
  const distances = targets.map(
    (rm) => rooms.from(rm).get(key(from)) as number,
  );
  const best = Math.min(...distances);
  const target = distances.indexOf(best);
  const targetRoom = targets[target];
  const path = pathTo(rooms, from, targetRoom);
  const branching = path
    .slice(0, -1)
    .findIndex((rm) => sidesOf(state.maze, rm).length >= 3);
  if (branching < 0) {
    expect(g, `${what}: no branching room before the target's`).toBeUndefined();
    return false;
  }
  expect(g, `${what}: a guide`).toBeDefined();
  if (g === undefined) return false;

  // Spec 6.2: the invariant.
  const guideRoom = roomOfCell(g.room);
  expect(
    g.room,
    `${what}: the guide room named by its top-left open cell`,
  ).toEqual(roomCell(guideRoom));
  const sides = sidesOf(state.maze, guideRoom);
  expect(
    sides.length,
    `${what}: the guide room's open sides`,
  ).toBeGreaterThanOrEqual(3);
  expect(sides, `${what}: the exit is an open side`).toContain(g.exit);
  const toTarget = rooms.from(targets[g.target]);
  expect(
    toTarget.get(key(neighbour(guideRoom, g.exit))),
    `${what}: the room beyond the exit is one join closer to the target's room`,
  ).toBe((toTarget.get(key(guideRoom)) as number) - 1);

  // Spec 3.3 and 3D-7: the rules behind it.
  expect(g.target, `${what}: the target`).toBe(target);
  expect(
    g.path.map((p) => key(roomOfCell(p))),
    `${what}: the path`,
  ).toEqual(path.map(key));
  expect(key(guideRoom), `${what}: the guide room`).toBe(key(path[branching]));
  expect(
    key(neighbour(guideRoom, g.exit)),
    `${what}: the exit leads along the path`,
  ).toBe(key(path[branching + 1]));
  return true;
}

describe("2.10 Sizes: the rooms form a tree", () => {
  it("for 100 seeds: open sides match on both rooms of each join, 319 joins join all 320 rooms", () => {
    let rng = createRng(20261211);
    for (let i = 0; i < 100; i++) {
      let seed: number;
      [seed, rng] = draw(rng, 2 ** 32);
      const { maze } = createGame(seed, "A1");
      let joins = 0;
      const graph = new Map<string, Room[]>();
      for (let c = 0; c < COLS; c++) {
        for (let r = 0; r < ROWS; r++) {
          const rm = room(c, r);
          const open = guide.openSides(maze, roomCell(rm));
          graph.set(
            key(rm),
            open.map((s) => neighbour(rm, s)),
          );
          for (const side of SIDES) {
            const other = guide.openSides(maze, roomCell(neighbour(rm, side)));
            expect(
              other.includes(opposite(side)),
              `seed ${seed}, room ${key(rm)} ${side}`,
            ).toBe(open.includes(side));
          }
          joins += open.filter((s) => s === "right" || s === "bottom").length;
        }
      }
      expect(joins, `seed ${seed}`).toBe(COLS * ROWS - 1);
      expect(joinsAway(graph, room(0, 0)).size, `seed ${seed}`).toBe(
        COLS * ROWS,
      );
    }
  }, 60_000);
});

// Random positions in the maze where a footprint of width x height cells fits, which also fall in
// doorways.
function places(
  maze: Grid,
  start: Rng,
  count: number,
  width: number,
  height: number,
): [Point[], Rng] {
  let rng = start;
  const at: Point[] = [];
  while (at.length < count) {
    let x: number;
    let y: number;
    [x, rng] = draw(rng, WIDTH);
    [y, rng] = draw(rng, HEIGHT);
    if (fits(maze, { x, y }, width, height)) at.push({ x, y });
  }
  return [at, rng];
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

describe("6.2 Invariants: the maze guide", () => {
  it("over many seeds and positions of the Vermazer and the nests, at letters A to Z at digits 1 to 5", () => {
    let rng = createRng(25);
    let guides = 0;
    let none = 0;
    for (let i = 0; i < 20; i++) {
      let seed: number;
      [seed, rng] = draw(rng, 2 ** 32);
      const skill = `${LETTERS[(i * 5) % 26]}${1 + (i % 5)}`;
      const start = createGame(seed, skill);
      const rooms = roomsOf(start.maze);
      // Every other room's start position, then random positions where the footprint fits.
      const positions: Point[] = [];
      for (let c = 0; c < COLS; c++) {
        for (let r = (c + i) % 2; r < ROWS; r += 2) {
          positions.push(startIn(room(c, r)));
        }
      }
      let random: Point[];
      [random, rng] = places(start.maze, rng, 60, 4, 4);
      positions.push(...random);
      // The game's nests, and on every other seed only the last one or two of them.
      const nests =
        i % 2 === 0
          ? start.nests
          : start.nests.slice(-1 - (i % 4 === 1 ? 1 : 0));
      for (const p of positions) {
        const state: GameState = {
          ...start,
          nests,
          vermazer: { ...start.vermazer, x: p.x, y: p.y },
        };
        if (
          checkGuide(state, rooms, `seed ${seed} ${skill} at (${p.x}, ${p.y})`)
        ) {
          guides++;
        } else {
          none++;
        }
      }
    }
    // Both happen often.
    expect(guides).toBeGreaterThan(500);
    expect(none).toBeGreaterThan(50);
  }, 60_000);

  it("over many seeds and positions of the Vermazer, the Mazerats and the ghosts, with no nest left", () => {
    let rng = createRng(20);
    const led = { mazerat: 0, ghost: 0, none: 0 };
    for (let i = 0; i < 26; i++) {
      let seed: number;
      [seed, rng] = draw(rng, 2 ** 32);
      const skill = `${LETTERS[i]}${1 + (i % 5)}`;
      const start = createGame(seed, skill);
      const rooms = roomsOf(start.maze);
      for (let k = 0; k < 40; k++) {
        // From no Mazerat and one ghost to three of each.
        let vermazers: Point[];
        let mazerats: Point[];
        let ghosts: Point[];
        [vermazers, rng] = places(start.maze, rng, 1, 4, 4);
        [mazerats, rng] = places(start.maze, rng, k % 4, 4, 2);
        [ghosts, rng] = places(start.maze, rng, (k + 1) % 4, 2, 2);
        const [at] = vermazers;
        const own = { dx: 1, dy: 0, turn: 1, wait: 1 } as const;
        const state: GameState = {
          ...start,
          nests: [],
          vermazer: { ...start.vermazer, x: at.x, y: at.y },
          mazerats: mazerats.map((p, id) => ({ ...p, ...own, id })),
          ghosts: ghosts.map((p, id) => ({
            ...{ ...p, ...own, straight: false, id: 10 + id },
          })),
        };
        const what = `seed ${seed} ${skill} number ${k}`;
        if (!checkGuide(state, rooms, what)) led.none++;
        else if ((guide.mazeGuide(state)?.target as number) < mazerats.length) {
          led.mazerat++;
        } else led.ghost++;
      }
    }
    // All three happen often.
    expect(led.mazerat).toBeGreaterThan(200);
    expect(led.ghost).toBeGreaterThan(200);
    expect(led.none).toBeGreaterThan(20);
  }, 60_000);
});

// Plays `start` for `ticks` ticks or to its end, the Vermazer walking in directions drawn from
// `seed` and firing across them, with rests, and calls `each` with the state after every tick.
// Returns the last state.
function play(
  start: GameState,
  ticks: number,
  seed: number,
  each: (state: GameState, tick: number) => void = () => undefined,
): GameState {
  const dirs: [Axis, Axis][] = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  let state = start;
  let rng = createRng(seed * 7919);
  let dir = dirs[0];
  for (
    let tick = 1;
    tick <= ticks && !state.cleared && !state.gameOver;
    tick++
  ) {
    if (tick % 40 === 1) {
      let d: number;
      [d, rng] = draw(rng, 8);
      dir = dirs[d];
    }
    const input = keysFor(state.vermazer.heading, dir, [dir[1], dir[0]]);
    state = step(state, tick % 300 < 200 ? input : NO_INPUT);
    each(state, tick);
  }
  return state;
}

// A game at `skill` played until its nests have made some Mazerats, and then with no nest left and
// every third Mazerat a ghost, as a hit on its spear half leaves one (2.4). The game gets back the
// lives and the Vermazer it started with.
function nestsGone(seed: number, skill: string): GameState {
  const start = createGame(seed, skill);
  const played = play(start, 900, seed);
  const { lives, vermazer } = start;
  return {
    ...{ ...played, lives, vermazer, respawn: 0, gameOver: false, nests: [] },
    mazerats: played.mazerats.filter((_, i) => i % 3 !== 0),
    ghosts: [
      ...played.ghosts,
      ...played.mazerats
        .filter((_, i) => i % 3 === 0)
        .map((m) => ({ ...m, straight: false })),
    ],
  };
}

describe("6.2 Invariants: the maze guide on every tick of games", () => {
  it("at digits 1 to 5, with nests", () => {
    let guides = 0;
    for (const [seed, skill] of [
      [1, "A1"],
      [2, "B5"],
      [3, "E4"],
      [4, "D3"],
      [5, "J2"],
      [6, "F1"],
      [7, "M5"],
      [8, "Z3"],
    ] as const) {
      const start = createGame(seed, skill);
      const rooms = roomsOf(start.maze);
      // Spec 3D-7: the guide uses the room of the grid position, also on the ticks on which the
      // Vermazer's exact position is in another room (WP 06).
      play(start, 900, seed, (state, tick) => {
        if (checkGuide(state, rooms, `seed ${seed} ${skill} tick ${tick}`)) {
          guides++;
        }
      });
    }
    expect(guides).toBeGreaterThan(600);
  }, 60_000);

  it("at digits 1 to 5, with no nest left", () => {
    const led = { mazerat: 0, ghost: 0 };
    let moved = 0;
    for (const [seed, skill] of [
      [11, "D1"],
      [12, "E5"],
      [13, "I2"],
      [14, "P4"],
      [15, "T3"],
      [16, "Z5"],
    ] as const) {
      const start = nestsGone(seed, skill);
      const rooms = roomsOf(start.maze);
      let last: string | undefined;
      play(start, 900, seed, (state, tick) => {
        if (!checkGuide(state, rooms, `seed ${seed} ${skill} tick ${tick}`)) {
          last = undefined;
          return;
        }
        const g = guide.mazeGuide(state);
        if (g === undefined) return;
        if (g.target < state.mazerats.length) led.mazerat++;
        else led.ghost++;
        const end = key(roomOfCell(g.path[g.path.length - 1]));
        if (last !== undefined && last !== end) moved++;
        last = end;
      });
    }
    // It led to both, and followed them from room to room.
    expect(led.mazerat).toBeGreaterThan(300);
    expect(led.ghost).toBeGreaterThan(100);
    expect(moved).toBeGreaterThan(5);
  }, 60_000);

  it("never at digits 6 to 9, with nests and with none left", () => {
    let inPlay = 0;
    for (const [seed, skill] of [
      [21, "A6"],
      [22, "C9"],
      [23, "E7"],
      [24, "M8"],
      [25, "Z9"],
    ] as const) {
      for (const start of [createGame(seed, skill), nestsGone(seed, skill)]) {
        play(start, 300, seed, (state, tick) => {
          expect(
            guide.mazeGuide(state),
            `seed ${seed} ${skill} tick ${tick}`,
          ).toBeUndefined();
          if (state.respawn === 0) inPlay++;
        });
      }
    }
    expect(inPlay).toBeGreaterThan(1000);
  }, 60_000);

  it("changes nothing in the game state: a game is the same whether or not the guide is asked for", () => {
    for (const [seed, skill] of [
      [31, "G2"],
      [32, "Z5"],
    ] as const) {
      for (const start of [createGame(seed, skill), nestsGone(seed, skill)]) {
        const what = `seed ${seed} ${skill}, ${start.nests.length} nests`;
        let guides = 0;
        const asked = play(structuredClone(start), 600, seed, (state, tick) => {
          const copy = tick % 50 === 0 ? structuredClone(state) : undefined;
          if (guide.mazeGuide(state) !== undefined) guides++;
          if (copy !== undefined) expect(state, what).toEqual(copy);
        });
        expect(asked, what).toEqual(play(start, 600, seed));
        expect(guides, `${what}: guides found`).toBeGreaterThan(0);
      }
    }
  }, 60_000);
});
