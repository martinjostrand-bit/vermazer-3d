import {
  cellAt,
  overlaps,
  wrap,
  type Box,
  type Grid,
  type Point,
} from "./grid";

// Spec 2.10: a shot covers SHOT_SIZE x SHOT_SIZE cells; its position is the top-left corner.
export const SHOT_SIZE = 2;

// Spec 2.5: a bouncing shot draws N, from 1 to MOST_BOUNCES, when it is fired.
export const MOST_BOUNCES = 8;

// Spec 3D-3: cells a Vermazer's shot moves per tick.
const SPEED = 0.6;

// Spec 3D-3: a shot blocked on an axis within this many degrees of head-on stops.
const HEAD_ON = 10;

export interface Shot {
  readonly x: number;
  readonly y: number;
  /** A Mazerat's shot: -1, 0 or 1 per axis (2.5). A Vermazer's shot: its unit direction
   * (cos θ, sin θ) with the parts its bounces reversed (3D-3). */
  readonly dx: number;
  readonly dy: number;
  /** Spec 2.5: the bounces it has left; none when not given. */
  readonly bounces?: number;
  /** Spec 2.5: it has bounced, so it can hit the Vermazer. */
  readonly bounced?: boolean;
  /** Spec 2.5: the ticks since a Mazerat's shot appeared, which time its steps; 0 when not
   * given. */
  readonly age?: number;
  /** Spec 3: a Vermazer's shot's number among its shots fired in the game, from 1, for drawing
   * it. The rules never read it. */
  readonly number?: number;
}

// Spec 3D-6, Wall blast: where a Vermazer's shot was blocked by a wall, on the face it met, and
// the way the face looks out, (±1, 0), (0, ±1) or both ±1 at a corner.
export interface WallContact {
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
}

export function shotBox(shot: Point): Box {
  return { x: shot.x, y: shot.y, width: SHOT_SIZE, height: SHOT_SIZE };
}

// Spec 2.4 and 2.10: a Mazerat's shot appears just outside its footprint, in the firing
// direction: over the footprint's middle two columns or rows when fired straight, touching the
// matching corner when fired diagonally. Undefined when no direction is given or a cell there
// is a wall.
export function fireShot(
  maze: Grid,
  from: Box,
  dx: -1 | 0 | 1,
  dy: -1 | 0 | 1,
): Shot | undefined {
  if (dx === 0 && dy === 0) return undefined;
  const at = wrap(maze, {
    x: from.x + spawnOffset(dx, from.width),
    y: from.y + spawnOffset(dy, from.height),
  });
  return onWall(maze, at) ? undefined : { ...at, dx, dy };
}

// Spec 3D-3: the Vermazer's shot along `heading`, in degrees, from its footprint `from`: its
// centre is the Vermazer's centre plus t · (cos θ, sin θ), t = 3 / max(|cos θ|, |sin θ|), so
// the footprints share at most an edge. On the axis the heading leans to most that is 3 cells
// exactly. Undefined when the shot's footprint there overlaps a wall cell.
export function aimShot(
  maze: Grid,
  from: Point,
  heading: number,
): Shot | undefined {
  const angle = (heading * Math.PI) / 180;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const t = 3 / Math.max(Math.abs(dx), Math.abs(dy));
  const along = Math.abs(dx) >= Math.abs(dy);
  const at = wrap(maze, {
    x: from.x + 1 + (along ? 3 * Math.sign(dx) : t * dx),
    y: from.y + 1 + (along ? t * dy : 3 * Math.sign(dy)),
  });
  return onWall(maze, at) ? undefined : { ...at, dx, dy };
}

// Spec 2.5: whether a Mazerat's shot steps on the `age`-th tick after it appears: on ticks 1,
// 3, 5, 6, 8, 10, 11, ..., 2, 2 and 1 ticks apart in a repeating cycle.
export function stepsOn(age: number): boolean {
  return age > 0 && ((age - 1) % 5) % 2 === 0;
}

function spawnOffset(d: -1 | 0 | 1, size: number): number {
  if (d < 0) return -SHOT_SIZE;
  return d > 0 ? size : (size - SHOT_SIZE) / 2;
}

// Spec 2.1, 2.5 and 2.10: moves the Mazerats' shots on by one tick's flight. A shot whose
// footprint already covers a cell of a target's footprint (a shot fired onto a target, or a
// target that stepped onto it) disappears, and `hits` gets that target's index. Otherwise, if
// its step is due (stepsOn), it steps: a straight shot takes one straight step of one cell; a
// diagonal shot takes two, tested in turn: the horizontal one first heading up, the vertical
// one first heading down, the second from the first step's position. A shot disappears at the
// first step that would put its footprint on a wall, and when it enters a target's footprint at
// its new position, which then counts as a hit. Walls are unharmed.
export function moveShots(
  maze: Grid,
  shots: readonly Shot[],
  targets: readonly Box[],
): { shots: Shot[]; hits: number[] } {
  const flying: Shot[] = [];
  const hits: number[] = [];
  for (const given of shots) {
    const shot = { ...given, age: (given.age ?? 0) + 1 };
    const { x, y, dx, dy } = shot;
    const struck = targets.findIndex((t) => overlaps(maze, shotBox(shot), t));
    if (struck >= 0) {
      hits.push(struck);
      continue;
    }
    if (!stepsOn(shot.age)) {
      flying.push(shot);
      continue;
    }
    const first = wrap(maze, dy < 0 ? { x: x + dx, y } : { x, y: y + dy });
    if (dx !== 0 && dy !== 0 && onWall(maze, first)) continue;
    const moved = { ...shot, ...wrap(maze, { x: x + dx, y: y + dy }) };
    if (onWall(maze, moved)) continue;
    const hit = targets.findIndex((t) => overlaps(maze, shotBox(moved), t));
    if (hit >= 0) hits.push(hit);
    else flying.push(moved);
  }
  return { shots: flying, hits };
}

// Spec 3D-3: moves the Vermazer's shots on by one tick's flight. `hit(shot)` is the index of
// what a shot there hits, or -1 for nothing. A shot that already hits something disappears, and
// `hits` gets the index. Otherwise it moves 0.6 cells along its direction one axis at a time,
// x first, then y. An axis on which its footprint would overlap a wall cell is blocked: the shot
// disappears where it stood when it has no bounces left or meets the wall within 10° of
// head-on; otherwise it bounces: it keeps its place on that axis, that axis's part of its
// direction is reversed, and one bounce is used. Then it hits what it overlaps at its new place.
// Each shot blocked on an axis gives one of `contacts`, in the shots' order (3D-6, Wall blast).
// `places` are where the shots were when they hit, in the order of `hits` (3D-7, Death flash).
export function moveVermazerShots(
  maze: Grid,
  shots: readonly Shot[],
  hit: (shot: Shot) => number,
): { shots: Shot[]; hits: number[]; places: Point[]; contacts: WallContact[] } {
  const flying: Shot[] = [];
  const hits: number[] = [];
  const places: Point[] = [];
  const contacts: WallContact[] = [];
  const headOn = Math.tan((HEAD_ON * Math.PI) / 180);
  for (const shot of shots) {
    const struck = hit(shot);
    if (struck >= 0) {
      hits.push(struck);
      places.push({ x: shot.x, y: shot.y });
      continue;
    }
    let { x, y, dx, dy, bounces = 0, bounced = false } = shot;
    let stopped = false;
    let contact: WallContact | undefined;
    for (const axis of ["x", "y"] as const) {
      const next =
        axis === "x" ? { x: x + SPEED * dx, y } : { x, y: y + SPEED * dy };
      if (!onWall(maze, next)) {
        ({ x, y } = next);
        continue;
      }
      // It overlapped no wall before, so the face met is that of the one row or column it enters.
      contact =
        axis === "x"
          ? { x: faceMet(next.x, dx), y: y + 1, dx: -Math.sign(dx), dy: 0 }
          : {
              x: contact?.x ?? x + 1,
              y: faceMet(next.y, dy),
              dx: contact?.dx ?? 0,
              dy: -Math.sign(dy),
            };
      const [along, across] = axis === "x" ? [dx, dy] : [dy, dx];
      if (bounces === 0 || Math.abs(across) <= headOn * Math.abs(along)) {
        stopped = true;
        break;
      }
      if (axis === "x") dx = -dx;
      else dy = -dy;
      bounces--;
      bounced = true;
    }
    if (contact !== undefined) {
      contacts.push({ ...contact, ...wrap(maze, contact) });
    }
    if (stopped) continue;
    const moved = {
      ...shot,
      ...wrap(maze, { x, y }),
      dx,
      dy,
      bounces,
      bounced,
    };
    const at = hit(moved);
    if (at >= 0) {
      hits.push(at);
      places.push({ x: moved.x, y: moved.y });
    } else flying.push(moved);
  }
  return { shots: flying, hits, places, contacts };
}

// Spec 3D-6, Wall blast: the coordinate of the face a shot's footprint meets, moving the way `d`
// says to `next` on one axis.
function faceMet(next: number, d: number): number {
  return d > 0 ? Math.ceil(next + SHOT_SIZE) - 1 : Math.floor(next) + 1;
}

// Spec 2.10 and 3D-3: whether a shot's footprint at `at` overlaps a wall cell, that is shares
// an area greater than zero with one, with wrap-around.
function onWall(maze: Grid, at: Point): boolean {
  for (let y = Math.floor(at.y); y < at.y + SHOT_SIZE; y++) {
    for (let x = Math.floor(at.x); x < at.x + SHOT_SIZE; x++) {
      if (cellAt(maze, { x, y }) === "wall") return true;
    }
  }
  return false;
}
