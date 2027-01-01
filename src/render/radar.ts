import type { Point } from "../core/grid";
import type { GameState } from "../core/state";
import { shortest } from "./view";

// Spec 3D-9: the radar's range, how near Mazerats are grouped on both axes, and how near a close
// threat is, in cells, each inclusive.
const RANGE = 40;
const GROUP = 8;
const CLOSE = 12;

// Spec 3D-9 and 3, design principle 3: the palette's colours for the radar.
const DISC = "#05070d";
const RING = "#3a5bd9";
const ARROW = "#e8eef5";
const COLOURS = { nest: "#f03c3c", mazerat: "#3ddc5a", ghost: "#24a844" };

export interface RadarDot {
  readonly kind: "nest" | "mazerat" | "ghost";
  /** Pixels from the radar's centre, x to the right and y down. */
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

// Spec 3D-9, Look: the radar's diameter, 20% of the viewport's height in whole pixels rounded
// down, and r₀, one cell on the radar.
export function radarSize(viewportHeight: number): {
  diameter: number;
  r0: number;
} {
  const diameter = Math.floor(viewportHeight / 5);
  return { diameter, r0: diameter / 80 };
}

// Spec 3D-9: the dots of a radar `diameter` pixels across for `state`, seen from the Vermazer's
// centre `centre` facing `heading`, heading-up and not mirrored. Offsets go to footprint centres,
// the short way round; anything beyond 40 cells is left out before grouping.
export function radarDots(
  state: GameState,
  centre: Point,
  heading: number,
  diameter: number,
): RadarDot[] {
  const { width, height } = state.maze;
  const r0 = diameter / 80;
  const a = (heading * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const offset = (p: Point, half: number, halfY = half): Point => ({
    x: shortest(centre.x, p.x + half, width),
    y: shortest(centre.y, p.y + halfY, height),
  });
  const within = (o: Point, d: number) => o.x * o.x + o.y * o.y <= d * d;
  const dot = (kind: RadarDot["kind"], o: Point, radius: number) => ({
    kind,
    x: (-o.x * sin + o.y * cos) * r0,
    y: -(o.x * cos + o.y * sin) * r0,
    radius,
  });
  const inRange = (points: Point[]) => points.filter((o) => within(o, RANGE));

  const rats = inRange(state.mazerats.map((m) => offset(m, 2, 1)));
  const close = rats.filter((o) => within(o, CLOSE));
  // Offsets within the range differ by at most 80 cells, less than half the maze, so their plain
  // differences are already the wrapped ones.
  let groups: Point[][] = [];
  for (const o of rats.filter((p) => !within(p, CLOSE))) {
    const near = groups.filter((g) =>
      g.some(
        (p) => Math.abs(p.x - o.x) <= GROUP && Math.abs(p.y - o.y) <= GROUP,
      ),
    );
    groups = [...groups.filter((g) => !near.includes(g)), [o, ...near.flat()]];
  }
  const mean = (g: Point[]): Point => ({
    x: g.reduce((sum, p) => sum + p.x, 0) / g.length,
    y: g.reduce((sum, p) => sum + p.y, 0) / g.length,
  });

  return [
    ...inRange(state.nests.map((n) => offset(n, 2))).map((o) =>
      dot("nest", o, 2 * r0),
    ),
    ...close.map((o) => dot("mazerat", o, r0)),
    ...groups.map((g) => dot("mazerat", mean(g), r0 * Math.sqrt(g.length))),
    ...inRange(state.ghosts.map((g) => offset(g, 1))).map((o) =>
      dot("ghost", o, r0),
    ),
  ];
}

// Spec 3D-9, Look: draws the radar on `canvas`, `diameter` CSS pixels across: a disc at opacity
// 0.8 with a ring, the dots, and the Vermazer as a fixed arrow in the centre pointing up.
export function drawRadar(
  canvas: HTMLCanvasElement,
  dots: readonly RadarDot[],
  diameter: number,
): void {
  const scale = window.devicePixelRatio;
  const pixels = Math.round(diameter * scale);
  // A zoom can change the diameter while the backing store's size stays the same.
  canvas.style.width = `${diameter}px`;
  canvas.style.height = `${diameter}px`;
  if (canvas.width !== pixels) {
    canvas.width = pixels;
    canvas.height = pixels;
  }
  const context = canvas.getContext("2d");
  if (context === null) return;
  const half = diameter / 2;
  const r0 = diameter / 80;
  context.setTransform(scale, 0, 0, scale, half * scale, half * scale);
  context.clearRect(-half, -half, diameter, diameter);
  const circle = (radius: number) => {
    context.beginPath();
    context.arc(0, 0, radius, 0, 2 * Math.PI);
  };
  circle(half);
  context.globalAlpha = 0.8;
  context.fillStyle = DISC;
  context.fill();
  context.globalAlpha = 1;
  // Dots near the range limit reach past the disc, so its round edge cuts them, not the canvas's.
  context.save();
  context.clip();
  for (const { kind, x, y, radius } of dots) {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fillStyle = COLOURS[kind];
    context.fill();
  }
  context.restore();
  circle(half - 0.5);
  context.strokeStyle = RING;
  context.lineWidth = 1;
  context.stroke();
  // The arrow is as long as the Vermazer's footprint, 4 cells.
  context.beginPath();
  context.moveTo(0, -2 * r0);
  context.lineTo(1.5 * r0, 2 * r0);
  context.lineTo(0, r0);
  context.lineTo(-1.5 * r0, 2 * r0);
  context.closePath();
  context.fillStyle = ARROW;
  context.fill();
}
