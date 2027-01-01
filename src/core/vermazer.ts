import { fits, wrap, type Box, type Grid, type Point } from "./grid";
import type { InputState } from "./state";

// Spec 3D-3: cells moved per tick, at normal speed and with fast held.
const SPEED = 1 / 3;
const FAST_SPEED = 1 / 2;

// Spec 2.10: the Vermazer covers VERMAZER_SIZE x VERMAZER_SIZE cells; its position is the
// top-left corner.
export const VERMAZER_SIZE = 4;

// Spec 3D-3: the position is real, in cells; the heading is in degrees, 0 <= heading < 360,
// 0 east (increasing x), 90 south (increasing y), clockwise.
export interface Vermazer {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

export function vermazerBox(vermazer: Point): Box {
  return {
    x: vermazer.x,
    y: vermazer.y,
    width: VERMAZER_SIZE,
    height: VERMAZER_SIZE,
  };
}

// Spec 3D-3: the grid position, (round(x), round(y)) with Math.round, wrapped into the maze.
export function gridPosition(maze: Grid, vermazer: Point): Point {
  return wrap(maze, { x: Math.round(vermazer.x), y: Math.round(vermazer.y) });
}

// Spec 3D-3: the heading turns by `turn`, then the Vermazer moves by the move vector one axis at
// a time, x first, stopping flush against a wall its footprint would overlap on that axis, and
// wraps around the edges. `touched` is the direction of the move on the first axis on which the
// footprint would have overlapped a wall, (±1, 0) or (0, ±1), or undefined when it touched none.
export function moveVermazer(
  maze: Grid,
  vermazer: Vermazer,
  input: InputState,
): { vermazer: Vermazer; touched: Point | undefined } {
  const heading = turned(vermazer.heading, input.turn);
  const ahead = (heading * Math.PI) / 180;
  const right = ((heading + 90) * Math.PI) / 180;
  let vx = input.forward * Math.cos(ahead) + input.strafe * Math.cos(right);
  let vy = input.forward * Math.sin(ahead) + input.strafe * Math.sin(right);
  if (input.forward !== 0 && input.strafe !== 0) {
    vx /= Math.SQRT2;
    vy /= Math.SQRT2;
  }
  const speed = input.fast ? FAST_SPEED : SPEED;
  const rows = span(vermazer.y);
  const x = moveAxis(
    vermazer.x,
    vx * speed,
    (c) => !fits(maze, { x: c, y: rows.at, width: 1, height: rows.length }),
  );
  const columns = span(x.to);
  const y = moveAxis(
    vermazer.y,
    vy * speed,
    (r) =>
      !fits(maze, { x: columns.at, y: r, width: columns.length, height: 1 }),
  );
  const touched = x.touched
    ? { x: Math.sign(vx), y: 0 }
    : y.touched
      ? { x: 0, y: Math.sign(vy) }
      : undefined;
  return {
    vermazer: { ...wrap(maze, { x: x.to, y: y.to }), heading },
    touched,
  };
}

// Spec 3D-3: (heading + turn) mod 360. A sum just below 0 gives 360 once 360 is added, which the
// last mod makes 0.
function turned(heading: number, turn: number): number {
  return (((heading + turn) % 360) + 360) % 360;
}

// Spec 3D-3: one axis of the move, from `from` by `v`. `wallOn(line)` says whether the
// footprint has a wall cell on that line of the axis. The footprint stops flush against
// the nearest such line it newly covers: line - 4 moving up the axis, line + 1 moving down it,
// and has then touched it.
function moveAxis(
  from: number,
  v: number,
  wallOn: (line: number) => boolean,
): { to: number; touched: boolean } {
  const to = from + v;
  if (v > 0) {
    const last = Math.ceil(to + VERMAZER_SIZE) - 1;
    for (let c = Math.ceil(from + VERMAZER_SIZE); c <= last; c++) {
      if (wallOn(c)) return { to: c - VERMAZER_SIZE, touched: true };
    }
  } else if (v < 0) {
    for (let c = Math.floor(from) - 1; c >= Math.floor(to); c--) {
      if (wallOn(c)) return { to: c + 1, touched: true };
    }
  }
  return { to, touched: false };
}

// Spec 3D-3: the lines of cells a footprint from `start` shares an area with on one axis: the
// first, and how many.
function span(start: number): { at: number; length: number } {
  const at = Math.floor(start);
  return { at, length: Math.ceil(start + VERMAZER_SIZE) - at };
}
