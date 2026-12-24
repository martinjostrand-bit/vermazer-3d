import { cellAt, wrap, type Grid, type Point } from "../core/grid";
import { openSides, roomOf } from "../core/guide";
import { BLOCK_H, BLOCK_W, WALL_X, WALL_Y } from "../core/maze";
import { startHeading, type GameState, type Slide } from "../core/state";

// Spec 3D-6: the camera is 2 cells above the floor, with a horizontal field of view of 90
// degrees, and everything within 60 cells of it is drawn.
const CAMERA_HEIGHT = 2;
const REACH = 60;

// Spec 3D-3: the Vermazer's centre is 2 cells right and down from its position.
const HALF = 2;

// Where the camera is, in map cells (x toward increasing columns, y toward increasing rows),
// and the heading it looks along, in degrees as the core's.
export interface CameraView {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly heading: number;
}

// The offset from a to b on an axis that wraps after `size`, the short way round.
export function shortest(a: number, b: number, size: number): number {
  const d = (((b - a) % size) + size) % size;
  return d > size / 2 ? d - size : d;
}

// Spec 3D-6, Camera: at the Vermazer's centre, interpolated `alpha` of a tick from `previous`
// to `current` the short way across a maze edge, but not on the tick of a start or respawn;
// at the heading of the last tick plus the mouse turn `pendingTurn` not yet given to a tick
// (3D-4, Mouse turning).
export function cameraView(
  previous: GameState,
  current: GameState,
  alpha: number,
  pendingTurn = 0,
): CameraView {
  const now = current.vermazer;
  const jumped =
    current.ticks === 0 || (previous.respawn > 0 && current.respawn === 0);
  const from = jumped ? now : previous.vermazer;
  const { width, height } = current.maze;
  return {
    x: from.x + HALF + alpha * shortest(from.x, now.x, width),
    y: from.y + HALF + alpha * shortest(from.y, now.y, height),
    height: CAMERA_HEIGHT,
    heading: now.heading + pendingTurn,
  };
}

// Spec 3D-6, Motion: where the figures are drawn `alpha` of a tick after the tick that made
// `current`, `previous` being the state one tick before it: the top-left corners of their
// footprints, one for each Mazerat, ghost, Mazerat's shot and Vermazer's shot of `current`, in
// its order. Those on the grid slide evenly from the cell of their last step to their cell,
// arriving when their next step is due (3, Motion); the Vermazer's shots are interpolated from
// their places in `previous`, matched by number. Both go the short way across a maze edge; a
// figure with no slide, or a shot new in `current`, is drawn where it is.
export function figuresView(
  previous: GameState,
  current: GameState,
  alpha: number,
): {
  mazerats: Point[];
  ghosts: Point[];
  mazeratShots: Point[];
  shots: Point[];
} {
  const { width, height } = current.maze;
  const between = (from: Point, to: Point, f: number): Point => ({
    x: from.x + f * shortest(from.x, to.x, width),
    y: from.y + f * shortest(from.y, to.y, height),
  });
  const sliding = (at: Point, slide: Slide | undefined): Point =>
    slide === undefined
      ? { x: at.x, y: at.y }
      : between(slide.from, at, (slide.age + alpha) / slide.ticks);
  const { motion } = current;
  return {
    mazerats: current.mazerats.map((m, i) => sliding(m, motion.mazerats[i])),
    ghosts: current.ghosts.map((g, i) => sliding(g, motion.ghosts[i])),
    mazeratShots: current.mazeratShots.map((s, i) =>
      sliding(s, motion.mazeratShots[i]),
    ),
    shots: current.shots.map((shot) => {
      const before = previous.shots.find((s) => s.number === shot.number);
      return between(before ?? shot, shot, alpha);
    }),
  };
}

// Spec 3D-6: the vertical field of view, in degrees, that gives a horizontal one of 90 degrees
// on a viewport `aspect` = width / height wide.
export function verticalFov(aspect: number): number {
  return (2 * Math.atan(1 / aspect) * 180) / Math.PI;
}

// Spec 3D-6, Wrap-around: the top-left corners of the wall cells within 60 cells of a camera at
// `at` on both axes, each in the copy of the maze nearest the camera. That square holds every
// wall cell with any part within 60 cells, and no cell twice, as the maze is wider and higher
// than 121 cells.
export function wallsNear(maze: Grid, at: Point): Point[] {
  const cells: Point[] = [];
  const left = Math.floor(at.x) - REACH;
  const top = Math.floor(at.y) - REACH;
  for (let y = top; y <= top + 2 * REACH; y++) {
    for (let x = left; x <= left + 2 * REACH; x++) {
      if (cellAt(maze, { x, y }) === "wall") cells.push({ x, y });
    }
  }
  return cells;
}

// Spec 3D-5, Splash screen: the drift moves at 2 cells/s and turns at 90 degrees/s.
const DRIFT_SPEED = 2 / 1000; // cells per ms
const DRIFT_TURN = 90 / 1000; // degrees per ms

// The sides of a room in the order of the headings 0, 90, 180 and 270, and a step that way.
const SIDES = ["right", "bottom", "left", "top"] as const;
const AHEAD: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

// Straight, right, left and back: the quarter turns clockwise to each side, and the degrees
// turned to face it, a turn back clockwise.
const CHOICES = [
  [0, 0],
  [1, 90],
  [3, -90],
  [2, 180],
] as const;

// Spec 3D-5, Splash screen: the drift's camera `ms` milliseconds after it began, through `maze`.
// It starts 2 cells high at the centre of the room of block (0, 0), facing that room's start
// heading (3D-3), and moves in straight lines between the centres of joined rooms. At each
// room's centre it picks the next room by its open sides, in the order straight, right, left,
// back, and turns toward it, standing, before moving on.
export function driftView(maze: Grid, ms: number): CameraView {
  let place: Point = {
    x: WALL_X + 1 + (BLOCK_W - 1) / 2,
    y: WALL_Y + 1 + (BLOCK_H - 1) / 2,
  };
  let facing = startHeading(maze, place) / 90;
  let left = ms;
  const view = (at: Point, heading: number): CameraView => ({
    ...wrap(maze, at),
    height: CAMERA_HEIGHT,
    heading: (heading + 360) % 360,
  });
  for (;;) {
    const open = openSides(maze, roomOf(maze, place));
    const choice = CHOICES.find(([by]) =>
      open.includes(SIDES[(facing + by) % 4]),
    );
    // A room with no open side is not in a generated maze, whose rooms form a tree.
    if (choice === undefined) return view(place, facing * 90);
    const [by, turn] = choice;
    const turning = Math.abs(turn) / DRIFT_TURN;
    if (left < turning) {
      return view(place, facing * 90 + (turn * left) / turning);
    }
    left -= turning;
    facing = (facing + by) % 4;
    const step = AHEAD[facing];
    const cells = step.x === 0 ? BLOCK_H : BLOCK_W;
    const moving = cells / DRIFT_SPEED;
    const moved = Math.min(left, moving) * DRIFT_SPEED;
    const next = { x: place.x + step.x * moved, y: place.y + step.y * moved };
    if (left < moving) return view(next, facing * 90);
    left -= moving;
    place = wrap(maze, next);
  }
}
