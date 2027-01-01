import { wrap, type Grid, type Point } from "./grid";
import { BLOCK_H, BLOCK_W, WALL_X, WALL_Y } from "./maze";
import type { GameState } from "./state";
import { gridPosition } from "./vermazer";

// Spec 2.10: a side of a room.
export type Side = "left" | "right" | "top" | "bottom";

// The way out through each side.
export const STEPS: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

// Spec 3D-7: the digits that have a maze guide, at every letter.
const GUIDE_DIGITS = "12345";

// Spec 2.10: the room `cell` belongs to, the room of its block, named by the room's top-left
// open cell, wrapped into the maze. A block is its room's open cells with the wall lines along
// its left and top sides and the crossing at its top-left corner.
export function roomOf(maze: Grid, cell: Point): Point {
  const offset = wrap(maze, { x: cell.x - WALL_X, y: cell.y - WALL_Y });
  return wrap(maze, {
    x: WALL_X + Math.floor(offset.x / BLOCK_W) * BLOCK_W + 1,
    y: WALL_Y + Math.floor(offset.y / BLOCK_H) * BLOCK_H + 1,
  });
}

// Spec 2.10: the open sides of the room named by its top-left open cell: a side is open when
// the whole wall segment between it and the next room that way is open.
export function openSides(maze: Grid, room: Point): Side[] {
  const { width, height, cells } = maze;
  // Whether the `length` cells from (x, y) on, each a step (dx, dy) from the last, are open,
  // with wrap-around. The cells are read directly: this runs for every room the guide searches.
  const open = (
    x: number,
    y: number,
    dx: number,
    dy: number,
    length: number,
  ): boolean => {
    for (let i = 0; i < length; i++) {
      const cx = (((x + dx * i) % width) + width) % width;
      const cy = (((y + dy * i) % height) + height) % height;
      if (cells[cy * width + cx] === "wall") return false;
    }
    return true;
  };
  const w = BLOCK_W - 1;
  const h = BLOCK_H - 1;
  const { x, y } = room;
  const sides: Side[] = [];
  if (open(x - 1, y, 0, 1, h)) sides.push("left");
  if (open(x + w, y, 0, 1, h)) sides.push("right");
  if (open(x, y - 1, 1, 0, w)) sides.push("top");
  if (open(x, y + h, 1, 0, w)) sides.push("bottom");
  return sides;
}

// The room next to `room` on `side`, with wrap-around.
function neighbour(maze: Grid, room: Point, side: Side): Point {
  return roomOf(maze, {
    x: room.x + STEPS[side].x * BLOCK_W,
    y: room.y + STEPS[side].y * BLOCK_H,
  });
}

// Spec 3.3 and 3D-7: the maze guide of `state`: the target (its index in `state.nests`, or with
// no nest left in the Mazerats followed by the ghosts), the path of rooms from the Vermazer's
// room to the target's, both included, the guide room and the side through which the path leaves
// it. Undefined at digits 6 to 9, while the Vermazer is out of play, with no nest, Mazerat or
// ghost left, or with no room with 3 or 4 open sides on the path before the target's room. Rooms
// are named by their top-left open cells.
export function mazeGuide(
  state: GameState,
): { target: number; path: Point[]; room: Point; exit: Side } | undefined {
  const { maze, vermazer, nests, mazerats, ghosts } = state;
  if (!GUIDE_DIGITS.includes(state.skill[1]) || state.respawn > 0) {
    return undefined;
  }
  const key = (p: Point): number => p.y * maze.width + p.x;
  // Spec 3D-3: from the Vermazer's grid position.
  const at = gridPosition(maze, vermazer);
  const from = roomOf(maze, { x: at.x + 2, y: at.y + 2 });
  const roomsAt = (figures: readonly Point[], dx: number, dy: number) =>
    figures.map(({ x, y }) => roomOf(maze, { x: x + dx, y: y + dy }));
  const rooms =
    nests.length > 0
      ? roomsAt(nests, 2, 2)
      : [...roomsAt(mazerats, 2, 1), ...roomsAt(ghosts, 1, 1)];
  const targetRooms = new Set(rooms.map(key));
  // A breadth-first search over the joined rooms, keeping how each room was reached. The rooms
  // form a tree, so the one path to a room is also the shortest. It stops once every room as
  // few joins away as the nearest target's room has been reached.
  const reached = new Map<number, { joins: number; from?: Point; side?: Side }>(
    [[key(from), { joins: 0 }]],
  );
  let nearest = targetRooms.has(key(from)) ? 0 : Infinity;
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    const joins = (reached.get(key(at))?.joins ?? 0) + 1;
    if (joins > nearest) break;
    for (const side of openSides(maze, at)) {
      const next = neighbour(maze, at, side);
      if (reached.has(key(next))) continue;
      reached.set(key(next), { joins, from: at, side });
      if (targetRooms.has(key(next))) nearest = Math.min(nearest, joins);
      queue.push(next);
    }
  }
  // The one whose room is the fewest joins away, the first in order on a tie.
  let target = -1;
  let best = Infinity;
  rooms.forEach((room, i) => {
    const joins = reached.get(key(room))?.joins ?? Infinity;
    if (joins < best) {
      best = joins;
      target = i;
    }
  });
  if (target < 0) return undefined;
  const path = [rooms[target]];
  const exits: Side[] = [];
  for (;;) {
    const step = reached.get(key(path[0]));
    if (step?.from === undefined || step.side === undefined) break;
    path.unshift(step.from);
    exits.unshift(step.side);
  }
  const branching = exits.findIndex(
    (_, i) => openSides(maze, path[i]).length >= 3,
  );
  if (branching < 0) return undefined;
  return { target, path, room: path[branching], exit: exits[branching] };
}
