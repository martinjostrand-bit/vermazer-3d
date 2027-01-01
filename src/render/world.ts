import * as THREE from "three";
import { mazeGuide, STEPS, type Side } from "../core/guide";
import { wrap, type Box, type Point } from "../core/grid";
import { BLOCK_H, BLOCK_W } from "../core/maze";
import { createRng, nextFloat, type Rng } from "../core/rng";
import type { GameState } from "../core/state";

// Spec 3D-6, World: the floor grid and the sky. Map cells (x, y) are world (x, z), world y is up,
// the floor is at y = 0, and one unit is one cell, as in the renderer (scene.ts).

// Spec 3D-6, Floor grid: the wall-edge blue, its opacities, the lift above the floor, and the
// reach of 60 cells (Wrap-around).
const GRID_COLOUR = 0x3a5bd9;
const FAINT = 0.2;
const STRONG = 0.35;
const LIFT = 0.01;
const REACH = 60;

// Spec 3D-6, Sky: the stars, their colours, sizes, opacities and lowest elevation.
const STAR_COUNT = 400;
const STAR_COLOURS = [0xaebdcc, 0xe8eef5];
const STAR_SIZES = [1, 1.5, 2];
const LOWEST_OPACITY = 0.3;
const LOWEST_ELEVATION = 3;
const SKY_SEED = 0x5ea5;
// Past the fog's 60 cells, so that walls in view hide the stars behind them, and inside the
// camera's far plane at 70 (scene.ts).
const SKY_RADIUS = 65;

// Spec 3D-7, Maze guide: the strip's and arrow's colour and opacity, and the strip's width.
const GUIDE_COLOUR = 0x35e0ff;
const GUIDE_OPACITY = 0.6;
const GUIDE_WIDTH = 0.25;

// Spec 3D-7, Maze guide: the arrow's corners in order around it, each as cells behind its tip and
// to its side: the head 2 long and 3 wide at its base, then the shaft 2 long and 1 wide.
const ARROW: readonly (readonly [number, number])[] = [
  [0, 0],
  [2, 1.5],
  [2, 0.5],
  [4, 0.5],
  [4, -0.5],
  [2, -0.5],
  [2, -1.5],
];

// The floor and its marks are drawn in this order among the see-through parts of the scene, as
// the sky, the grid and the guide write no depth.
const SKY_ORDER = -3;
const GRID_ORDER = -2;
const GUIDE_ORDER = -1;

function gridMaterial(opacity: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color: GRID_COLOUR,
    transparent: true,
    opacity,
    depthWrite: false,
  });
}

// Spec 3D-6, Floor grid: the lines along the cell edges within 60 cells of `at` on both axes,
// taken from its cell, so that the grid is the same anywhere in that cell. The maze's width and
// height are multiples of 4, so the strong lines keep their places across its edges.
export function floorGrid(at: Point): THREE.Object3D {
  const x0 = Math.floor(at.x);
  const y0 = Math.floor(at.y);
  const lines: [number[], number[]] = [[], []];
  const linesAt = (n: number): number[] => lines[n % 4 === 0 ? 1 : 0];
  for (let i = -REACH; i <= REACH + 1; i++) {
    const [c, r] = [x0 + i, y0 + i];
    linesAt(c).push(c, LIFT, y0 - REACH, c, LIFT, y0 + REACH + 1);
    linesAt(r).push(x0 - REACH, LIFT, r, x0 + REACH + 1, LIFT, r);
  }
  const grid = new THREE.Group();
  [FAINT, STRONG].forEach((opacity, i) => {
    const segments = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(lines[i], 3),
      ),
      gridMaterial(opacity),
    );
    segments.renderOrder = GRID_ORDER;
    grid.add(segments);
  });
  return grid;
}

export interface Star {
  readonly heading: number;
  readonly elevation: number;
  readonly size: number;
  readonly colour: number;
  readonly opacity: number;
}

// Spec 3D-6, Sky: the stars from a fixed seed, spread evenly over the sky above 3°.
export function stars(): Star[] {
  let rng: Rng = createRng(SKY_SEED);
  const draw = (): number => {
    const [value, next] = nextFloat(rng);
    rng = next;
    return value;
  };
  const low = Math.sin((LOWEST_ELEVATION * Math.PI) / 180);
  return Array.from({ length: STAR_COUNT }, () => ({
    heading: draw() * 360,
    elevation: (Math.asin(low + draw() * (1 - low)) * 180) / Math.PI,
    size: STAR_SIZES[Math.floor(draw() * STAR_SIZES.length)],
    colour: STAR_COLOURS[Math.floor(draw() * STAR_COLOURS.length)],
    opacity: LOWEST_OPACITY + draw() * (1 - LOWEST_OPACITY),
  }));
}

// Spec 3D-6, Sky: the stars about the origin, where the renderer puts the camera, in one set of
// points for each size, as a point's size is its material's; each star's colour and opacity are
// its vertex's.
export function skyModel(): THREE.Object3D {
  const sky = new THREE.Group();
  const all = stars();
  for (const size of STAR_SIZES) {
    const positions: number[] = [];
    const colours: number[] = [];
    for (const star of all.filter((s) => s.size === size)) {
      const h = (star.heading * Math.PI) / 180;
      const e = (star.elevation * Math.PI) / 180;
      positions.push(
        SKY_RADIUS * Math.cos(e) * Math.cos(h),
        SKY_RADIUS * Math.sin(e),
        SKY_RADIUS * Math.cos(e) * Math.sin(h),
      );
      const { r, g, b } = new THREE.Color(star.colour);
      colours.push(r, g, b, star.opacity);
    }
    const points = new THREE.Points(
      new THREE.BufferGeometry()
        .setAttribute(
          "position",
          new THREE.Float32BufferAttribute(positions, 3),
        )
        .setAttribute("color", new THREE.Float32BufferAttribute(colours, 4)),
      new THREE.PointsMaterial({
        size,
        sizeAttenuation: false,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
    );
    points.renderOrder = SKY_ORDER;
    sky.add(points);
  }
  return sky;
}

// Spec 3D-7, Maze guide: the strip on the floor across the open cells of the guide's exit, along
// the middle of its wall line, wrapped into the maze, or undefined when 3.3 finds no guide.
export function guideStrip(
  state: GameState,
): (Box & { colour: number; opacity: number }) | undefined {
  const guide = mazeGuide(state);
  if (guide === undefined) return undefined;
  const { room, exit } = guide;
  // The wall line of each side, a room's top-left open cell being one cell in from its left and
  // top wall lines.
  const lines: Record<Side, number> = {
    left: room.x - 1,
    right: room.x + BLOCK_W - 1,
    top: room.y - 1,
    bottom: room.y + BLOCK_H - 1,
  };
  const middle = lines[exit] + (1 - GUIDE_WIDTH) / 2;
  const strip =
    exit === "left" || exit === "right"
      ? { x: middle, y: room.y, width: GUIDE_WIDTH, height: BLOCK_H - 1 }
      : { x: room.x, y: middle, width: BLOCK_W - 1, height: GUIDE_WIDTH };
  return {
    ...strip,
    ...wrap(state.maze, strip),
    colour: GUIDE_COLOUR,
    opacity: GUIDE_OPACITY,
  };
}

// Spec 3D-7, Maze guide: the arrow on the floor in front of the strip, or undefined when there is
// none: its tip, 1 cell inside the guide room from the exit's wall line and wrapped into the maze,
// and its corners in order around it, as cells from the tip.
export function guideArrow(
  state: GameState,
):
  | (Point & { outline: readonly Point[]; colour: number; opacity: number })
  | undefined {
  const guide = mazeGuide(state);
  if (guide === undefined) return undefined;
  const { room, exit } = guide;
  const { x: dx, y: dy } = STEPS[exit];
  // From the middle of the room's open cells to its edge, less the 1 cell.
  const half = { x: (BLOCK_W - 1) / 2, y: (BLOCK_H - 1) / 2 };
  const tip = {
    x: room.x + half.x + dx * (half.x - 1),
    y: room.y + half.y + dy * (half.y - 1),
  };
  return {
    ...wrap(state.maze, tip),
    outline: ARROW.map(([behind, aside]) => ({
      x: -dx * behind - dy * aside,
      y: -dy * behind + dx * aside,
    })),
    colour: GUIDE_COLOUR,
    opacity: GUIDE_OPACITY,
  };
}

// Spec 3D-7, Maze guide: the arrow's surface on the floor, its tip at the origin, lifted as the
// strip. The shape's y is turned round so that the surface faces up.
export function arrowGeometry(outline: readonly Point[]): THREE.BufferGeometry {
  const shape = new THREE.Shape(
    outline.map(({ x, y }) => new THREE.Vector2(x, -y)),
  );
  return new THREE.ShapeGeometry(shape)
    .rotateX(-Math.PI / 2)
    .translate(0, LIFT, 0);
}

// Spec 3D-7, Maze guide: a square on the floor of 1 x 1 cells from the origin, to be scaled to
// the strip or given the arrow's surface, flat-shaded as other surfaces are (3D-6, Shading) and
// lifted like the grid so that the floor does not hide it.
export function guideModel(): THREE.Mesh<
  THREE.BufferGeometry,
  THREE.MeshLambertMaterial
> {
  const square = new THREE.PlaneGeometry(1, 1)
    .rotateX(-Math.PI / 2)
    .translate(0.5, LIFT, 0.5);
  const strip = new THREE.Mesh(
    square,
    new THREE.MeshLambertMaterial({
      flatShading: true,
      transparent: true,
      depthWrite: false,
    }),
  );
  strip.renderOrder = GUIDE_ORDER;
  return strip;
}
