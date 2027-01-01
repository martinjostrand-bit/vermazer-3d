import { describe, expect, it } from "vitest";
import { cellAt, type Grid, type Point } from "../../src/core/grid";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
} from "../../src/core/state";
import {
  BLOCK_H,
  BLOCK_W,
  HEIGHT,
  WIDTH,
  join,
  joinsAway,
  joinsOf,
  key,
  leftLine,
  neighbour,
  nestIn,
  room,
  roomCell,
  roomOfCell,
  SIDES,
  sidesOf,
  startIn,
  topLine,
  treeMaze,
  type Join,
  type Room,
  type Side,
} from "../guide-maze";
// Namespace imports, so that a missing export fails these tests one by one.
import * as guide from "../../src/core/guide";

// Spec 2.10 (Rooms), 3.3 (kept by 3D-7, with the letters, digits and targets of 3D-7), 9.1 WP 25
// and 3D-12.1 WP 20: the maze guide.
//
// 6.3 rule 2, WP 20: these tests checked a guide at the letters A to E at any digit, and none with
// no nest left, also with Mazerats or ghosts on the map.
//
// The rooms and the guide come from plain functions in src/core/guide.ts, which read the maze
// or the game state and change nothing:
//
// - `type Side = "left" | "right" | "top" | "bottom"`: a side of a room.
// - `roomOf(maze, cell)`: the room the cell belongs to (2.10), named by the room's top-left
//   open cell, wrapped into the maze. The cell may be given outside the maze; it is wrapped.
// - `openSides(maze, room)`: the open sides of the room named by its top-left open cell
//   (2.10), in any order.
// - `mazeGuide(state)`: the guide of 3.3 and 3D-7, or undefined when there is none (the Vermazer
//   out of play, no nest, Mazerat or ghost left, no branching room on the path before the target's
//   room, or a digit 6 to 9): `{ target, path, room, exit }`, the target's index, the rooms
//   from the Vermazer's room to the target's room (both included, each named by its top-left
//   open cell), the guide room and the side through which the path leaves it. The index is in
//   `state.nests` while a nest is standing, and in `[...state.mazerats, ...state.ghosts]` when
//   none is left.
//
// The block grid is the generated maze's: see tests/guide-maze.ts.

type Axis = -1 | 0 | 1;

const NEVER = Number.MAX_SAFE_INTEGER; // a nest's wait that never runs out

function sorted(sides: readonly string[]): string[] {
  return [...sides].sort();
}

// Where a game's Mazerats and ghosts are.
interface Enemies {
  readonly mazerats?: readonly Point[];
  readonly ghosts?: readonly Point[];
}

// A game at `skill` in `maze`, with the Vermazer at `at` facing right (3D-3), in play, nests
// that never spawn at `nests`, Mazerats and ghosts that stay where `enemies` has them, and nothing
// else.
function game(
  maze: Grid,
  at: Point,
  nests: readonly Point[],
  skill = "A1",
  { mazerats = [], ghosts = [] }: Enemies = {},
): GameState {
  const base = createGame(1, skill);
  return {
    ...base,
    maze,
    vermazer: { ...base.vermazer, x: at.x, y: at.y, heading: 0 },
    nests: nests.map((p) => ({ x: p.x, y: p.y, hits: 0, wait: NEVER })),
    mazerats: mazerats.map((p, id) => ({
      ...{ x: p.x, y: p.y, dx: 1, dy: 0, turn: 1, wait: NEVER, id },
    })),
    ghosts: ghosts.map((p, i) => ({
      ...{ x: p.x, y: p.y, dx: 1, dy: 0, turn: 1, wait: NEVER },
      ...{ straight: false, id: mazerats.length + i },
    })),
    shots: [],
    mazeratShots: [],
  };
}

// The same with no nest left.
function hunt(maze: Grid, at: Point, enemies: Enemies): GameState {
  return game(maze, at, [], "A1", enemies);
}

// The guide, with its rooms as block columns and rows.
function found(state: GameState) {
  const g = guide.mazeGuide(state);
  if (g === undefined) return undefined;
  const path: readonly Point[] = g.path;
  return {
    target: g.target,
    path: path.map((p) => key(roomOfCell(p))),
    room: key(roomOfCell(g.room)),
    exit: g.exit,
    // The API names a room by its top-left open cell.
    named: [...path, g.room].every((p: Point) => {
      const rm = roomOfCell(p);
      const cell = roomCell(rm);
      return p.x === cell.x && p.y === cell.y;
    }),
  };
}

function keys(...rooms: Room[]): string[] {
  return rooms.map(key);
}

// A maze whose room `rm` has exactly the open sides `sides`, and nothing else fixed.
function roomWith(rm: Room, sides: readonly Side[]): Grid {
  return treeMaze(
    sides.map((s) => ({ from: rm, side: s })),
    [rm],
  );
}

// ===========================================================================================

describe("2.10 Sizes: the room a cell belongs to", () => {
  const maze = createGame(3, "A1").maze;

  it("the wall lines lie where the tests expect them: every crossing is a wall", () => {
    for (let c = 0; c < 16; c++) {
      for (let r = 0; r < 20; r++) {
        const rm = room(c, r);
        expect(
          cellAt(maze, { x: leftLine(rm), y: topLine(rm) }),
          `crossing of room ${key(rm)}`,
        ).toBe("wall");
      }
    }
  });

  it("an open cell belongs to the room it is in", () => {
    const rm = room(5, 7);
    const at = roomCell(rm);
    for (const [dx, dy] of [
      [0, 0],
      [14, 0],
      [0, 10],
      [14, 10],
      [7, 5],
    ]) {
      expect(guide.roomOf(maze, { x: at.x + dx, y: at.y + dy })).toEqual(at);
    }
  });

  it("a cell on a room's left or top wall line, and the crossing at its top-left corner, belong to that room", () => {
    const rm = room(5, 7);
    const at = roomCell(rm);
    const x0 = leftLine(rm);
    const y0 = topLine(rm);
    expect(guide.roomOf(maze, { x: x0, y: y0 + 4 })).toEqual(at);
    expect(guide.roomOf(maze, { x: x0 + 9, y: y0 })).toEqual(at);
    expect(guide.roomOf(maze, { x: x0, y: y0 })).toEqual(at);
  });

  it("a cell on a room's right or bottom wall line belongs to the next room that way, and the crossing at its bottom-right corner to the room down and right", () => {
    const rm = room(5, 7);
    const x0 = leftLine(rm);
    const y0 = topLine(rm);
    expect(guide.roomOf(maze, { x: x0 + BLOCK_W, y: y0 + 4 })).toEqual(
      roomCell(room(6, 7)),
    );
    expect(guide.roomOf(maze, { x: x0 + 9, y: y0 + BLOCK_H })).toEqual(
      roomCell(room(5, 8)),
    );
    expect(guide.roomOf(maze, { x: x0 + BLOCK_W, y: y0 + BLOCK_H })).toEqual(
      roomCell(room(6, 8)),
    );
    // The crossing at the top-right corner is the right room's; at the bottom-left, the lower
    // room's.
    expect(guide.roomOf(maze, { x: x0 + BLOCK_W, y: y0 })).toEqual(
      roomCell(room(6, 7)),
    );
    expect(guide.roomOf(maze, { x: x0, y: y0 + BLOCK_H })).toEqual(
      roomCell(room(5, 8)),
    );
  });

  it("across the maze edges: a room whose cells wrap round is the same room on both sides of the edge, named by its wrapped top-left open cell", () => {
    // The last column and row of blocks wrap round both edges.
    const corner = room(15, 19);
    const at = roomCell(corner);
    const x0 = leftLine(corner);
    const y0 = topLine(corner);
    expect(at.x).toBeGreaterThan(WIDTH - BLOCK_W);
    expect(at.y).toBeGreaterThan(HEIGHT - BLOCK_H);
    for (const p of [
      { x: WIDTH - 1, y: HEIGHT - 1 },
      { x: 0, y: 0 },
      { x: (x0 + 15) % WIDTH, y: (y0 + 11) % HEIGHT },
      { x: x0, y: y0 },
    ]) {
      expect(guide.roomOf(maze, p), `cell (${p.x}, ${p.y})`).toEqual(at);
    }
    // The cell right of x = 255 is x = 0; below y = 239 is y = 0.
    expect(guide.roomOf(maze, { x: WIDTH, y: HEIGHT })).toEqual(at);
    expect(guide.roomOf(maze, { x: -1, y: -1 })).toEqual(at);
    // The cells on the right wall line of the last column, past the edge, are the first
    // column's; on the bottom wall line of the last row, the first row's.
    expect(guide.roomOf(maze, { x: (x0 + BLOCK_W) % WIDTH, y: 0 })).toEqual(
      roomCell(room(0, 19)),
    );
    expect(guide.roomOf(maze, { x: 0, y: (y0 + BLOCK_H) % HEIGHT })).toEqual(
      roomCell(room(15, 0)),
    );
  });

  it("every cell of the maze belongs to exactly one room, its block's, and each room has 16 x 12 cells", () => {
    const counts = new Map<string, number>();
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const got = guide.roomOf(maze, { x, y });
        const want = roomCell(roomOfCell({ x, y }));
        if (got.x !== want.x || got.y !== want.y) {
          expect(got, `cell (${x}, ${y})`).toEqual(want);
        }
        const k = `${got.x},${got.y}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    expect(counts.size).toBe(320);
    for (const n of counts.values()) expect(n).toBe(BLOCK_W * BLOCK_H);
  });

  it("does not depend on the walls: the same cell is in the same room in any maze", () => {
    const other = createGame(11, "A1").maze;
    for (const p of [
      { x: 10, y: 10 },
      { x: 8, y: 6 },
      { x: 100, y: 200 },
      { x: 255, y: 5 },
    ]) {
      expect(guide.roomOf(other, p)).toEqual(guide.roomOf(maze, p));
    }
  });
});

describe("2.10 Sizes: a room's open sides", () => {
  it("a side is open when its whole wall segment is open, in hand-built rooms with 0 to 4 open sides", () => {
    const rm = room(6, 9);
    const choices: Side[][] = [
      ["left"],
      ["right"],
      ["top"],
      ["bottom"],
      ["left", "right"],
      ["top", "bottom"],
      ["left", "top"],
      ["right", "bottom", "top"],
      ["left", "right", "bottom"],
      ["left", "right", "top", "bottom"],
    ];
    for (const sides of choices) {
      const maze = roomWith(rm, sides);
      expect(
        sorted(guide.openSides(maze, roomCell(rm))),
        `room with ${sides.join(", ")} open`,
      ).toEqual(sorted(sides));
    }
  });

  it("across the maze edges, in a room whose cells wrap round and its neighbours past the edges", () => {
    const corner = room(15, 19);
    const maze = roomWith(corner, ["right", "bottom", "left"]);
    expect(sorted(guide.openSides(maze, roomCell(corner)))).toEqual(
      sorted(["right", "bottom", "left"]),
    );
    expect(guide.openSides(maze, roomCell(room(0, 19)))).toContain("left");
    expect(guide.openSides(maze, roomCell(room(15, 0)))).toContain("top");
  });

  it("agrees with the maze cells for every room of generated mazes", () => {
    for (const seed of [1, 2, 3, 99, 2026]) {
      const maze = createGame(seed, "A1").maze;
      for (let c = 0; c < 16; c++) {
        for (let r = 0; r < 20; r++) {
          const rm = room(c, r);
          const got = sorted(guide.openSides(maze, roomCell(rm)));
          const want = sorted(sidesOf(maze, rm));
          if (got.join() !== want.join()) {
            expect(got, `seed ${seed}, room ${key(rm)}`).toEqual(want);
          }
        }
      }
    }
  });
});

// ===========================================================================================

describe("3D-7 Maze guide: the exit for each of the four sides", () => {
  const V = room(5, 5);

  it("in a room with 4 open sides, the target in the next room each way gives that exit, with the Vermazer's room as the guide room", () => {
    const maze = roomWith(V, SIDES);
    for (const side of SIDES) {
      const n = neighbour(V, side);
      const g = found(game(maze, startIn(V), [nestIn(n)]));
      expect(g, `target ${side}`).toEqual({
        target: 0,
        path: keys(V, n),
        room: key(V),
        exit: side,
        named: true,
      });
    }
  });

  it("in a room with 3 open sides, for each closed side, the target through each open side gives that exit", () => {
    for (const closed of SIDES) {
      const open = SIDES.filter((s) => s !== closed);
      const maze = roomWith(V, open);
      for (const side of open) {
        const n = neighbour(V, side);
        const g = found(game(maze, startIn(V), [nestIn(n)]));
        expect(g, `${closed} closed, target ${side}`).toEqual({
          target: 0,
          path: keys(V, n),
          room: key(V),
          exit: side,
          named: true,
        });
      }
    }
  });

  it("across the maze edges: from a room whose cells wrap round, with the Vermazer's footprint across both edges", () => {
    const corner = room(15, 19);
    const maze = roomWith(corner, ["right", "bottom", "left"]);
    const at = startIn(corner);
    // The cell 2 right and 2 down from the Vermazer is past both edges.
    expect(at.x + 2).toBeGreaterThanOrEqual(WIDTH);
    expect(at.y + 2).toBeGreaterThanOrEqual(HEIGHT);
    for (const side of ["right", "bottom", "left"] as const) {
      const n = neighbour(corner, side);
      expect(found(game(maze, at, [nestIn(n)])), `target ${side}`).toEqual({
        target: 0,
        path: keys(corner, n),
        room: key(corner),
        exit: side,
        named: true,
      });
    }
  });
});

describe("3D-7 Maze guide: which nest is the target", () => {
  const V = room(5, 5);

  it("the nest the fewest joins away, not the nearest in cells", () => {
    // V has its bottom side closed, so the nest in the room just below is at least 3 joins
    // away; the nest two rooms to the right is 2 joins away.
    const maze = treeMaze(
      [
        join(5, 5, "left"),
        join(5, 5, "right"),
        join(5, 5, "top"),
        join(6, 5, "right"),
      ],
      [V, room(6, 5)],
    );
    const joins = joinsOf(maze);
    const below = room(5, 6);
    const right2 = room(7, 5);
    expect(joinsAway(joins, V).get(key(below))).toBeGreaterThan(2);
    expect(joinsAway(joins, V).get(key(right2))).toBe(2);
    const g = found(game(maze, startIn(V), [nestIn(below), nestIn(right2)]));
    expect(g?.target).toBe(1);
    expect(g?.path).toEqual(keys(V, room(6, 5), right2));
    expect(g?.exit).toBe("right");
  });

  it("on a tie, the first in the order the nests were placed", () => {
    const maze = roomWith(V, SIDES);
    const up = room(5, 4);
    const left = room(4, 5);
    const first = found(game(maze, startIn(V), [nestIn(up), nestIn(left)]));
    expect(first?.target).toBe(0);
    expect(first?.exit).toBe("top");
    const swapped = found(game(maze, startIn(V), [nestIn(left), nestIn(up)]));
    expect(swapped?.target).toBe(0);
    expect(swapped?.exit).toBe("left");
    // A third nest farther away changes nothing, wherever it is in the order.
    const far = room(5, 3);
    const three = found(
      game(maze, startIn(V), [nestIn(far), nestIn(left), nestIn(up)]),
    );
    expect(three?.target).toBe(1);
    expect(three?.exit).toBe("left");
  });

  it("only nests still standing count: with the nearest gone, the next is the target", () => {
    // V opens every way; the room above it opens only down and up, so room (5, 3) is 2 joins
    // away.
    const maze = treeMaze(
      [
        join(5, 5, "left"),
        join(5, 5, "right"),
        join(5, 5, "top"),
        join(5, 5, "bottom"),
        join(5, 4, "top"),
      ],
      [V, room(5, 4)],
    );
    expect(joinsAway(joinsOf(maze), V).get(key(room(5, 3)))).toBe(2);
    const near = nestIn(room(6, 5));
    const farther = nestIn(room(5, 3));
    expect(found(game(maze, startIn(V), [farther, near]))?.target).toBe(1);
    const gone = found(game(maze, startIn(V), [farther]));
    expect(gone?.target).toBe(0);
    expect(gone?.exit).toBe("top");
  });

  it("a nest's room is the room of the cell 2 right and 2 down from its position", () => {
    // A corridor along row 5: rooms 3 to 7 joined left to right; room 4 also opens up.
    const maze = corridor();
    const V4 = room(4, 5);
    const at = startIn(V4);
    const wall6 = leftLine(room(6, 5));
    const y = nestIn(room(6, 5)).y;
    // A nest across the doorway into room 6: its cell 2 right is on room 6's left wall line.
    const in6 = found(game(maze, at, [{ x: wall6 - 2, y }]));
    expect(in6?.path).toEqual(keys(V4, room(5, 5), room(6, 5)));
    // One cell further left, its cell 2 right is the last open column of room 5.
    const in5 = found(game(maze, at, [{ x: wall6 - 3, y }]));
    expect(in5?.path).toEqual(keys(V4, room(5, 5)));
    // A nest across the doorway between the Vermazer's room and room 5: in room 5 there is a
    // guide; in the Vermazer's room there is none.
    const wall5 = leftLine(room(5, 5));
    expect(found(game(maze, at, [{ x: wall5 - 2, y }]))?.path).toEqual(
      keys(V4, room(5, 5)),
    );
    expect(found(game(maze, at, [{ x: wall5 - 3, y }]))).toBeUndefined();
  });
});

// A corridor along row 5: rooms 2 to 6 each joined to the next, rooms 2 and 6 also joined to
// their outer neighbours, and room 4 opening up as well: rooms 2, 3, 5 and 6 have 2 open sides
// and room 4 has 3.
function corridor(extra: readonly Join[] = []): Grid {
  return treeMaze(
    [
      join(1, 5, "right"),
      join(2, 5, "right"),
      join(3, 5, "right"),
      join(4, 5, "right"),
      join(5, 5, "right"),
      join(6, 5, "right"),
      join(4, 5, "top"),
      ...extra,
    ],
    [room(2, 5), room(3, 5), room(4, 5), room(5, 5), room(6, 5)],
  );
}

describe("3D-7 Maze guide: the guide room", () => {
  it("is the first room on the path with 3 or 4 open sides, before the target's room", () => {
    const maze = corridor();
    for (const n of [2, 3, 5, 6]) {
      expect(sidesOf(maze, room(n, 5)).length, `room ${n}`).toBe(2);
    }
    expect(sorted(sidesOf(maze, room(4, 5)))).toEqual(
      sorted(["left", "right", "top"]),
    );
    const V = room(2, 5);
    const g = found(game(maze, startIn(V), [nestIn(room(7, 5))]));
    expect(g).toEqual({
      target: 0,
      path: keys(V, room(3, 5), room(4, 5), room(5, 5), room(6, 5), room(7, 5)),
      room: key(room(4, 5)),
      exit: "right",
      named: true,
    });
  });

  it("a room with 4 open sides is a guide room too", () => {
    const maze = treeMaze(
      [
        join(1, 5, "right"),
        join(2, 5, "right"),
        join(3, 5, "right"),
        join(3, 5, "top"),
        join(3, 5, "bottom"),
        join(4, 5, "right"),
      ],
      [room(2, 5), room(3, 5), room(4, 5)],
    );
    expect(sidesOf(maze, room(3, 5))).toHaveLength(4);
    const g = found(game(maze, startIn(room(2, 5)), [nestIn(room(5, 5))]));
    expect(g?.room).toBe(key(room(3, 5)));
    expect(g?.exit).toBe("right");
  });

  it("includes the Vermazer's room: in a branching room the guide is that room", () => {
    const maze = corridor();
    const V = room(4, 5);
    const g = found(game(maze, startIn(V), [nestIn(room(7, 5))]));
    expect(g?.room).toBe(key(V));
    expect(g?.exit).toBe("right");
    expect(g?.path).toEqual(keys(V, room(5, 5), room(6, 5), room(7, 5)));
    // And the other way along the corridor.
    const back = found(game(maze, startIn(V), [nestIn(room(1, 5))]));
    expect(back?.room).toBe(key(V));
    expect(back?.exit).toBe("left");
  });

  it("a dead end (1 open side) is not a branching room", () => {
    const maze = treeMaze(
      [
        join(2, 5, "right"),
        join(3, 5, "right"),
        join(3, 5, "top"),
        join(4, 5, "right"),
      ],
      [room(2, 5), room(3, 5), room(4, 5)],
    );
    expect(sidesOf(maze, room(2, 5))).toEqual(["right"]);
    const g = found(game(maze, startIn(room(2, 5)), [nestIn(room(5, 5))]));
    expect(g?.room).toBe(key(room(3, 5)));
    expect(g?.exit).toBe("right");
  });

  it("excludes the target's room: a target in the first branching room gives no guide", () => {
    const maze = corridor();
    expect(
      found(game(maze, startIn(room(2, 5)), [nestIn(room(4, 5))])),
    ).toBeUndefined();
    // Nor does a target in a room before it.
    expect(
      found(game(maze, startIn(room(2, 5)), [nestIn(room(3, 5))])),
    ).toBeUndefined();
  });

  it("the Vermazer's room is the room of the cell 2 right and 2 down from its position", () => {
    const maze = corridor();
    const target = [nestIn(room(7, 5))];
    const y = startIn(room(3, 5)).y;
    const wall4 = leftLine(room(4, 5));
    // Across the doorway into room 4: the cell 2 right is on room 4's left wall line.
    expect(found(game(maze, { x: wall4 - 2, y }, target))?.path[0]).toBe(
      key(room(4, 5)),
    );
    expect(found(game(maze, { x: wall4 - 3, y }, target))?.path[0]).toBe(
      key(room(3, 5)),
    );
    // Across room 4's top doorway: the cell 2 down is on room 4's top wall line.
    const top4 = topLine(room(4, 5));
    const x = startIn(room(4, 5)).x;
    expect(found(game(maze, { x, y: top4 - 2 }, target))?.path[0]).toBe(
      key(room(4, 5)),
    );
    const above = found(game(maze, { x, y: top4 - 3 }, target));
    expect(above?.path.slice(0, 2)).toEqual(keys(room(4, 4), room(4, 5)));
  });
});

describe("3D-7 Maze guide: no guide", () => {
  const maze = corridor();
  const V = room(4, 5);
  const nests = [nestIn(room(7, 5))];

  it("a guide is found in the game these cases start from", () => {
    expect(found(game(maze, startIn(V), nests))?.room).toBe(key(V));
  });

  it("while the Vermazer is out of play", () => {
    const base = game(maze, startIn(V), nests);
    for (const respawn of [1, 60, 120]) {
      expect(guide.mazeGuide({ ...base, respawn })).toBeUndefined();
      expect(guide.mazeGuide({ ...base, respawn, lives: 0 })).toBeUndefined();
    }
    expect(
      guide.mazeGuide({ ...base, respawn: 1, lives: 0, gameOver: true }),
    ).toBeUndefined();
  });

  it("when no nest, Mazerat or ghost is left", () => {
    const far = nestIn(room(7, 5));
    expect(
      found(hunt(maze, startIn(V), { mazerats: [far] })),
      "guard: with a Mazerat left",
    ).toBeDefined();
    expect(guide.mazeGuide(hunt(maze, startIn(V), {}))).toBeUndefined();
  });

  it("when no nest is left and the Vermazer is out of play", () => {
    const far = nestIn(room(7, 5));
    for (const enemies of [{ mazerats: [far] }, { ghosts: [far] }]) {
      const base = hunt(maze, startIn(V), enemies);
      expect(found(base), "guard: in play").toBeDefined();
      for (const respawn of [1, 60, 120]) {
        expect(guide.mazeGuide({ ...base, respawn })).toBeUndefined();
      }
    }
  });

  it("when no nest is left and the nearest Mazerat or ghost is in the Vermazer's room, also with others farther away", () => {
    const own = { x: startIn(V).x + 6, y: startIn(V).y };
    const far = nestIn(room(7, 5));
    const at = startIn(V);
    expect(
      found(hunt(maze, at, { mazerats: [far], ghosts: [far] })),
      "guard: with only those farther away",
    ).toBeDefined();
    for (const enemies of [
      { mazerats: [own] },
      { ghosts: [own] },
      { mazerats: [far, own] },
      { mazerats: [far], ghosts: [far, own] },
    ]) {
      expect(
        guide.mazeGuide(hunt(maze, at, enemies)),
        JSON.stringify(enemies),
      ).toBeUndefined();
    }
  });

  it("when no nest is left and the path to the Mazerat or ghost has no branching room before its room", () => {
    // From room 2, room 4 is the first branching room.
    const at = startIn(room(2, 5));
    const beyond = nestIn(room(5, 5));
    for (const kind of ["mazerats", "ghosts"]) {
      expect(
        found(hunt(maze, at, { [kind]: [beyond] }))?.room,
        `guard: ${kind} beyond it`,
      ).toBe(key(room(4, 5)));
      for (const c of [3, 4]) {
        expect(
          guide.mazeGuide(hunt(maze, at, { [kind]: [nestIn(room(c, 5))] })),
          `${kind} in room ${c}`,
        ).toBeUndefined();
      }
    }
  });

  it("when the target is in the Vermazer's room, also with other nests farther away", () => {
    const own = { x: startIn(V).x + 6, y: startIn(V).y };
    expect(roomOfCell({ x: own.x + 2, y: own.y + 2 })).toEqual(V);
    expect(guide.mazeGuide(game(maze, startIn(V), [own]))).toBeUndefined();
    expect(
      guide.mazeGuide(game(maze, startIn(V), [...nests, own])),
    ).toBeUndefined();
  });

  it("when the path has no branching room before the target's room", () => {
    // Room 4 opens only left and right here: every room on the path has 2 open sides.
    const straight = treeMaze(
      [
        join(1, 5, "right"),
        join(2, 5, "right"),
        join(3, 5, "right"),
        join(4, 5, "right"),
        join(5, 5, "right"),
        join(6, 5, "right"),
      ],
      [room(2, 5), room(3, 5), room(4, 5), room(5, 5), room(6, 5)],
    );
    expect(
      guide.mazeGuide(
        game(straight, startIn(room(2, 5)), [nestIn(room(6, 5))]),
      ),
    ).toBeUndefined();
  });
});

describe("3D-7 Maze guide: with a nest standing, the nest is the target", () => {
  // V opens every way, and the room above it only down and up, so the nest in room (5, 3) is 2
  // joins away.
  const V = room(5, 5);
  const maze = treeMaze(
    [...SIDES.map((s) => ({ from: V, side: s })), join(5, 4, "top")],
    [V, room(5, 4)],
  );
  const nest = nestIn(room(5, 3));
  const toNest = {
    target: 0,
    path: keys(V, room(5, 4), room(5, 3)),
    room: key(V),
    exit: "top",
    named: true,
  };

  it("also when a Mazerat or a ghost is nearer, or in the Vermazer's room", () => {
    const own = { x: startIn(V).x + 6, y: startIn(V).y };
    for (const enemies of [
      { mazerats: [nestIn(room(6, 5))] },
      { ghosts: [nestIn(room(4, 5))] },
      { mazerats: [own], ghosts: [own] },
    ]) {
      expect(
        found(game(maze, startIn(V), [nest], "A1", enemies)),
        JSON.stringify(enemies),
      ).toEqual(toNest);
    }
  });

  it("and when that nest is in the Vermazer's room there is no guide, not one to a Mazerat", () => {
    const enemies = { mazerats: [nestIn(room(6, 5))] };
    const state = game(maze, startIn(V), [nestIn(V)], "A1", enemies);
    expect(guide.mazeGuide(state)).toBeUndefined();
  });

  it("until the last nest is gone: then the guide leads to the Mazerat", () => {
    const enemies = { mazerats: [nestIn(room(6, 5))] };
    const state = game(maze, startIn(V), [nest], "A1", enemies);
    expect(found(state)).toEqual(toNest);
    expect(found({ ...state, nests: [] })).toEqual({
      target: 0,
      path: keys(V, room(6, 5)),
      room: key(V),
      exit: "right",
      named: true,
    });
  });
});

describe("3D-7 Maze guide: with no nest left, which Mazerat or ghost is the target", () => {
  const V = room(5, 5);
  const open = roomWith(V, SIDES);

  it("a Mazerat, or a ghost, in the next room each way gives that exit", () => {
    for (const side of SIDES) {
      const n = neighbour(V, side);
      for (const kind of ["mazerats", "ghosts"]) {
        expect(
          found(hunt(open, startIn(V), { [kind]: [nestIn(n)] })),
          `${kind} ${side}`,
        ).toEqual({
          target: 0,
          path: keys(V, n),
          room: key(V),
          exit: side,
          named: true,
        });
      }
    }
  });

  it("the one the fewest joins away, not the nearest in cells", () => {
    // As for nests above: the room just below V is at least 3 joins away, and the room two to
    // the right 2 joins away.
    const maze = treeMaze(
      [
        join(5, 5, "left"),
        join(5, 5, "right"),
        join(5, 5, "top"),
        join(6, 5, "right"),
      ],
      [V, room(6, 5)],
    );
    const joins = joinsAway(joinsOf(maze), V);
    expect(joins.get(key(room(5, 6)))).toBeGreaterThan(2);
    expect(joins.get(key(room(7, 5)))).toBe(2);
    const below = nestIn(room(5, 6));
    const right2 = nestIn(room(7, 5));
    // Each with the index of the one two rooms to the right, in the Mazerats and then the ghosts.
    for (const [enemies, target] of [
      [{ mazerats: [below, right2] }, 1],
      [{ ghosts: [below, right2] }, 1],
      [{ mazerats: [below], ghosts: [right2] }, 1],
      [{ mazerats: [right2], ghosts: [below] }, 0],
    ] as const) {
      const g = found(hunt(maze, startIn(V), enemies));
      const what = JSON.stringify(enemies);
      expect(g?.target, what).toBe(target);
      expect(g?.path, what).toEqual(keys(V, room(6, 5), room(7, 5)));
      expect(g?.exit, what).toBe("right");
    }
  });

  it("on a tie, a Mazerat before a ghost", () => {
    const up = nestIn(room(5, 4));
    const left = nestIn(room(4, 5));
    const a = found(hunt(open, startIn(V), { mazerats: [up], ghosts: [left] }));
    expect(a?.target).toBe(0);
    expect(a?.exit).toBe("top");
    const b = found(hunt(open, startIn(V), { mazerats: [left], ghosts: [up] }));
    expect(b?.target).toBe(0);
    expect(b?.exit).toBe("left");
    // Also when an earlier Mazerat is farther away than both.
    const far = nestIn(room(5, 15));
    const c = found(
      hunt(open, startIn(V), { mazerats: [far, left], ghosts: [up] }),
    );
    expect(c?.target).toBe(1);
    expect(c?.exit).toBe("left");
  });

  it("then, on a tie, the first in the game state's order", () => {
    const up = nestIn(room(5, 4));
    const left = nestIn(room(4, 5));
    const far = nestIn(room(5, 15));
    for (const kind of ["mazerats", "ghosts"]) {
      const first = found(hunt(open, startIn(V), { [kind]: [up, left] }));
      expect(first?.target, kind).toBe(0);
      expect(first?.exit, kind).toBe("top");
      const swapped = found(hunt(open, startIn(V), { [kind]: [left, up] }));
      expect(swapped?.target, kind).toBe(0);
      expect(swapped?.exit, kind).toBe("left");
      const three = found(hunt(open, startIn(V), { [kind]: [far, left, up] }));
      expect(three?.target, kind).toBe(1);
      expect(three?.exit, kind).toBe("left");
    }
  });

  it("follows a Mazerat or a ghost into another room, and changes target when another comes nearer", () => {
    const up = nestIn(room(5, 4));
    const left = nestIn(room(4, 5));
    const far = nestIn(room(5, 15));
    for (const kind of ["mazerats", "ghosts"]) {
      const exitFor = (...at: Point[]) => {
        const g = found(hunt(open, startIn(V), { [kind]: at }));
        return g && [g.target, g.exit];
      };
      expect(exitFor(left), kind).toEqual([0, "left"]);
      expect(exitFor(up), `${kind}, moved`).toEqual([0, "top"]);
      expect(exitFor(left, far), kind).toEqual([0, "left"]);
      expect(exitFor(far, up), `${kind}, both moved`).toEqual([1, "top"]);
    }
  });
});

describe("3D-7 Maze guide: the rooms of a Mazerat and a ghost whose footprints lie across a wall line", () => {
  const maze = corridor();
  const V4 = room(4, 5);

  // The path to the one Mazerat or ghost at `at`, from the start position of room `from`.
  function pathTo(kind: string, from: Room, at: Point): string[] | undefined {
    return found(hunt(maze, startIn(from), { [kind]: [at] }))?.path;
  }

  it.each([
    ["mazerats", 2],
    ["ghosts", 1],
  ])(
    "%s: the room of the cell %i right, in the doorway on a room's left wall line",
    (kind, right) => {
      const wall6 = leftLine(room(6, 5));
      const y = nestIn(room(6, 5)).y;
      expect(pathTo(kind, V4, { x: wall6 - right, y })).toEqual(
        keys(V4, room(5, 5), room(6, 5)),
      );
      expect(pathTo(kind, V4, { x: wall6 - right - 1, y })).toEqual(
        keys(V4, room(5, 5)),
      );
      // In the doorway out of the Vermazer's room there is a guide from that column on.
      const wall5 = leftLine(room(5, 5));
      expect(pathTo(kind, V4, { x: wall5 - right, y })).toEqual(
        keys(V4, room(5, 5)),
      );
      expect(pathTo(kind, V4, { x: wall5 - right - 1, y })).toBeUndefined();
    },
  );

  it.each(["mazerats", "ghosts"])(
    "%s: the room of the cell 1 down, in the doorway on a room's top wall line",
    (kind) => {
      const top4 = topLine(V4);
      const { x } = nestIn(V4);
      const from = room(2, 5);
      // The cell 1 down is the last open row of room (4, 4), and the cell 2 down on the wall line.
      expect(pathTo(kind, from, { x, y: top4 - 2 })).toEqual(
        keys(from, room(3, 5), V4, room(4, 4)),
      );
      // One down, it is on room 4's top wall line: room 4, the first branching room.
      expect(pathTo(kind, from, { x, y: top4 - 1 })).toBeUndefined();
    },
  );

  it("across the maze's edges, in a room whose cells wrap round", () => {
    const corner = room(15, 19);
    const open = roomWith(corner, SIDES);
    // At the last column and row, the cell right and down is past both edges, still in the corner
    // room; the footprint in the doorway into the next room that way is not.
    const wall = leftLine(room(0, 19));
    const top = topLine(room(15, 0));
    const at = startIn(corner);
    for (const [kind, right] of [
      ["mazerats", 2],
      ["ghosts", 1],
    ] as const) {
      const edge = { x: WIDTH - 1, y: HEIGHT - 1 };
      expect(
        found(hunt(open, at, { [kind]: [edge] })),
        `${kind} in the Vermazer's room`,
      ).toBeUndefined();
      const inRow = { x: wall - right, y: nestIn(room(0, 19)).y % HEIGHT };
      expect(
        found(hunt(open, at, { [kind]: [inRow] }))?.exit,
        `${kind} in the right doorway`,
      ).toBe("right");
      const inColumn = { x: nestIn(room(15, 0)).x, y: top - 1 };
      expect(
        found(hunt(open, at, { [kind]: [inColumn] }))?.exit,
        `${kind} in the bottom doorway`,
      ).toBe("bottom");
    }
  });
});

describe("3D-7 Maze guide: at every letter at digits 1 to 5 only", () => {
  const maze = corridor();
  const V = room(4, 5);
  const far = nestIn(room(7, 5));

  it.each([
    ["with a nest standing", [far], {}],
    ["with no nest left and a Mazerat", [], { mazerats: [far] }],
    ["with no nest left and a ghost", [], { ghosts: [far] }],
  ] as const)(
    "%s: one at each of A to Z at digits 1 to 5, and none at 6 to 9",
    (_name, nests, enemies) => {
      for (let i = 0; i < 26; i++) {
        for (let digit = 1; digit <= 9; digit++) {
          const skill = `${String.fromCharCode(65 + i)}${digit}`;
          const g = guide.mazeGuide(
            game(maze, startIn(V), nests, skill, enemies),
          );
          expect(g?.exit, skill).toBe(digit <= 5 ? "right" : undefined);
        }
      }
    },
  );
});

describe("3D-7 Maze guide: a pure function", () => {
  it("reads the game state and changes nothing, and gives the same guide each time", () => {
    const state = game(corridor(), startIn(room(2, 5)), [nestIn(room(7, 5))]);
    const copy = structuredClone(state);
    const first = guide.mazeGuide(state);
    expect(state).toEqual(copy);
    expect(guide.mazeGuide(state)).toEqual(first);
    // A game played on from it is the same whether or not the guide was asked for.
    let a = state;
    let b = structuredClone(state);
    for (let k = 0; k < 30; k++) {
      a = step(a, { ...NO_INPUT, forward: 1, turn: 2 });
      guide.mazeGuide(a);
      b = step(b, { ...NO_INPUT, forward: 1, turn: 2 });
    }
    expect(a).toEqual(b);
  });

  it("the same with no nest left", () => {
    const far = nestIn(room(7, 5));
    const at = startIn(room(2, 5));
    const state = hunt(corridor(), at, { mazerats: [far], ghosts: [far] });
    const copy = structuredClone(state);
    const first = guide.mazeGuide(state);
    expect(first).toBeDefined();
    expect(state).toEqual(copy);
    expect(guide.mazeGuide(state)).toEqual(first);
  });
});

describe("3D-7 Maze guide: the guide moves on once the Vermazer has left the guide room", () => {
  // Along row 5: room 2 (3 open sides: left, right, top), room 3 (2), room 4 (3: left, right,
  // bottom), room 5 (2), and the target in room 6. Above room 2, room (2, 4) opens left, right
  // and down.
  const maze = treeMaze(
    [
      join(1, 5, "right"),
      join(2, 5, "right"),
      join(2, 5, "top"),
      join(3, 5, "right"),
      join(4, 5, "right"),
      join(4, 5, "bottom"),
      join(5, 5, "right"),
      join(1, 4, "right"),
      join(2, 4, "right"),
    ],
    [room(2, 5), room(3, 5), room(4, 5), room(5, 5), room(2, 4)],
  );
  const start = game(maze, startIn(room(2, 5)), [nestIn(room(6, 5))]);

  // The Vermazer walks d, on whole cells: facing d with fast held it moves 1/2 cell a tick
  // (3D-3), and after each tick it is put one whole cell on. So its room is the same whether it
  // is found from its position or its grid position (3D-7).
  function walk(dx: Axis, dy: Axis, until: (rm: Room) => boolean) {
    const seen: { room: string; guide: string | undefined }[] = [];
    const heading = dx > 0 ? 0 : dx < 0 ? 180 : dy > 0 ? 90 : 270;
    let state: GameState = {
      ...start,
      vermazer: { ...start.vermazer, heading },
    };
    for (let k = 0; k < 600; k++) {
      const v = state.vermazer;
      const rm = roomOfCell({ x: v.x + 2, y: v.y + 2 });
      const g = found(state);
      seen.push({
        room: key(rm),
        guide: g === undefined ? undefined : `${g.room} ${g.exit}`,
      });
      if (until(rm)) return seen;
      const before = state.vermazer;
      state = step(state, { ...NO_INPUT, forward: 1, fast: true });
      expect(state.respawn, "the Vermazer stays in play").toBe(0);
      const after = state.vermazer;
      expect(after.x, "half a cell on").toBeCloseTo(before.x + dx / 2, 9);
      expect(after.y, "half a cell on").toBeCloseTo(before.y + dy / 2, 9);
      state = {
        ...state,
        vermazer: { ...after, x: before.x + dx, y: before.y + dy },
      };
    }
    throw new Error("the Vermazer did not get there");
  }

  // Each room the Vermazer was in, with the guides seen while it was there.
  function byRoom(seen: { room: string; guide: string | undefined }[]) {
    const out = new Map<string, Set<string | undefined>>();
    for (const s of seen) {
      const set = out.get(s.room) ?? new Set();
      set.add(s.guide);
      out.set(s.room, set);
    }
    return [...out].map(([rm, g]) => [rm, [...g]]);
  }

  it("leaving through the exit, the guide moves to the next branching room on the path, and goes away after the last", () => {
    const seen = walk(1, 0, (rm) => rm.c === 5);
    expect(byRoom(seen)).toEqual([
      [key(room(2, 5)), [`${key(room(2, 5))} right`]],
      [key(room(3, 5)), [`${key(room(4, 5))} right`]],
      [key(room(4, 5)), [`${key(room(4, 5))} right`]],
      [key(room(5, 5)), [undefined]],
    ]);
  });

  it("taking another way, the path and the guide follow from where the Vermazer is", () => {
    const seen = walk(0, -1, (rm) => rm.r === 4);
    expect(byRoom(seen)).toEqual([
      [key(room(2, 5)), [`${key(room(2, 5))} right`]],
      [key(room(2, 4)), [`${key(room(2, 4))} bottom`]],
    ]);
  });
});
