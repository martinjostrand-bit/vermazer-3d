import * as THREE from "three";

// Spec 3D-6, Figures: the low-poly, flat-shaded models of the figures. Each is in its figure's
// own coordinates, with the top-left corner of its footprint (2.10) at the origin: map cells
// (x, y) are world (x, z), world y is up, the floor is at y = 0, and one unit is one cell, as in
// the renderer (scene.ts). Each call makes a new model.

// Spec 3, design principle 3: the palette's colours for the figures.
const HEAD = 0x3ddc5a;
const BAND = 0x24a844;
const EYES = 0x05070d;
const ARROW = 0x8dffa6;
const FLASH = 0xe8eef5;
const STAR = 0x9fdcff;
const SPHERE = 0xffd84a;
// Spec 3, Nest: the colour stages, for 0-4, 5-9, 10-14 and 15-19 hits taken.
const STAGES = [0x30d0d0, 0x40c040, 0xf08c20, 0xf03c3c];

// Spec 3D-6: a ghost is drawn at opacity 0.6.
const GHOST_OPACITY = 0.6;

// The head's lower band; the eyes' height above the floor, their size, and their depth across
// the head's face, half of which stands out of it.
const BAND_HEIGHT = 0.5;
const EYE_Y = 1.2;
const EYE_WIDTH = 0.4;
const EYE_HEIGHT = 0.25;
const EYE_DEPTH = 0.1;
// How far each eye's centre is from the middle of its face, for two eyes on one face.
const EYE_APART = 0.45;

// The arrow, pointing along +x with its centre at the origin, in cells: after the Mazerat's
// arrow of 3 at twice the head's scale, so that it fills more of its 2 x 2 cells; and the
// prism's height.
const ARROW_SHAPE: readonly [number, number][] = [
  [-0.8, -0.12],
  [0, -0.12],
  [-0.16, -0.52],
  [0.8, 0],
  [-0.16, 0.52],
  [0, 0.12],
  [-0.8, 0.12],
];
const ARROW_HEIGHT = 0.4;

// The thickness of the beams of a nest's frame.
const BEAM = 0.25;

// Spec 3D-6: shots are 1 cell above the floor.
const SHOT_Y = 1;

// Spec 3, Shots: the shots' reference frame spans 0-100 over their 2 x 2 cells; the circle's
// radius in it is 30.
const REFERENCE = 2 / 100;
const SPHERE_RADIUS = 30 * REFERENCE;

function material(colour: number): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color: colour, flatShading: true });
}

// A box of the given size whose centre is at (x, y, z).
function box(
  size: readonly [number, number, number],
  at: readonly [number, number, number],
  colour: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), colour);
  mesh.position.set(...at);
  return mesh;
}

// The places of the two eyes on a 2 x 2 x 2 head facing (dx, dy), from the head's centre on the
// floor plane, and the axis their face is across: on the face toward a straight direction, or
// one on each of the two faces toward a diagonal.
function eyeSpots(dx: number, dy: number): [number, number, "x" | "z"][] {
  if (dy === 0) {
    return [
      [dx, -EYE_APART, "x"],
      [dx, EYE_APART, "x"],
    ];
  }
  if (dx === 0) {
    return [
      [-EYE_APART, dy, "z"],
      [EYE_APART, dy, "z"],
    ];
  }
  return [
    [dx, dy / 2, "x"],
    [dx / 2, dy, "z"],
  ];
}

// Spec 3D-6: the Mazerat's head, a 2 x 2 x 2 box #3ddc5a with a #24a844 lower band and two
// #05070d eyes facing (dx, dy), its footprint's top-left corner at (x, 0).
function head(
  x: number,
  dx: number,
  dy: number,
  colour: (c: number) => THREE.Material,
): THREE.Object3D[] {
  const eyes = colour(EYES);
  return [
    box([2, BAND_HEIGHT, 2], [x + 1, BAND_HEIGHT / 2, 1], colour(BAND)),
    box(
      [2, 2 - BAND_HEIGHT, 2],
      [x + 1, (2 + BAND_HEIGHT) / 2, 1],
      colour(HEAD),
    ),
    ...eyeSpots(dx, dy).map(([ex, ez, across]) =>
      box(
        across === "x"
          ? [EYE_DEPTH, EYE_HEIGHT, EYE_WIDTH]
          : [EYE_WIDTH, EYE_HEIGHT, EYE_DEPTH],
        [x + 1 + ex, EYE_Y, 1 + ez],
        eyes,
      ),
    ),
  ];
}

// Spec 3D-6: an arrow-shaped prism #8dffa6 pointing in direction (dx, dy), with its centre at
// (x, z) on the floor plane, 1 cell above the floor.
function arrow(dx: number, dy: number, x: number, z: number): THREE.Mesh {
  const angle = Math.atan2(dy, dx);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const shape = new THREE.Shape(
    ARROW_SHAPE.map(
      ([u, v]) => new THREE.Vector2(u * c - v * s, u * s + v * c),
    ),
  );
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: ARROW_HEIGHT,
    bevelEnabled: false,
  });
  // The shape's (x, y) becomes the floor plane's (x, z), and its depth goes down from the top.
  geometry.rotateX(Math.PI / 2);
  geometry.translate(x, SHOT_Y + ARROW_HEIGHT / 2, z);
  return new THREE.Mesh(geometry, material(ARROW));
}

function group(parts: THREE.Object3D[]): THREE.Group {
  const model = new THREE.Group();
  model.add(...parts);
  return model;
}

// Spec 3D-6 and 2.4: a Mazerat going (dx, dy), 4 x 2 cells and 2 tall: its head on its face
// half, the right half when it goes down-left, left or up-left, else the left half, and its
// arrow in its spear half.
export function mazeratModel(dx: number, dy: number): THREE.Object3D {
  const face = dx < 0 ? 2 : 0;
  return group([...head(face, dx, dy, material), arrow(dx, dy, 3 - face, 1)]);
}

// Spec 3D-6: a ghost going (dx, dy), the Mazerat's head alone, 2 x 2 x 2, at opacity 0.6.
export function ghostModel(dx: number, dy: number): THREE.Object3D {
  return group(
    head(
      0,
      dx,
      dy,
      (colour) =>
        new THREE.MeshLambertMaterial({
          color: colour,
          flatShading: true,
          transparent: true,
          opacity: GHOST_OPACITY,
        }),
    ),
  );
}

// Spec 3D-6 and 3 (Nest): a nest that has taken `hits` hits, 4 x 4 cells and 4 tall: a frame of
// the edges of a box in its colour stage, as beams, around a core cube that flashes. The core is
// named "core", so that the renderer can show and hide it.
export function nestModel(hits: number): THREE.Object3D {
  const frame = material(STAGES[Math.floor(hits / 5)]);
  const ends = [BEAM / 2, 4 - BEAM / 2];
  const beams: THREE.Object3D[] = [];
  // Along each axis, one beam at each of the 4 edges of the box that run that way.
  for (const axis of [0, 1, 2]) {
    for (const a of ends) {
      for (const b of ends) {
        const size: [number, number, number] = [BEAM, BEAM, BEAM];
        const at: [number, number, number] = [0, 0, 0];
        size[axis] = 4;
        at[axis] = 2;
        at[(axis + 1) % 3] = a;
        at[(axis + 2) % 3] = b;
        beams.push(box(size, at, frame));
      }
    }
  }
  const core = box([1.2, 1.2, 1.2], [2, 2, 2], material(FLASH));
  core.name = "core";
  return group([...beams, core]);
}

// A flat rectangle `length` x `width` in the x-y plane, its long side at `angle` degrees to the x
// axis and its centre at (x, y), in the snowflake's reference units from its centre.
function bar(
  length: number,
  width: number,
  angle: number,
  x: number,
  y: number,
): THREE.Shape {
  const a = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return new THREE.Shape(
    [
      [-length, -width],
      [length, -width],
      [length, width],
      [-length, width],
    ].map(
      ([u, v]) =>
        new THREE.Vector2(
          (x + (u * c - v * s) / 2) * REFERENCE,
          (y + (u * s + v * c) / 2) * REFERENCE,
        ),
    ),
  );
}

// Spec 3, Shots: the snowflake's three bars 88 x 10, at 90, 30 and 150 degrees, and on each of
// its six arms two branches 20 x 8, one on each side, pointing outward at 60 degrees to the arm,
// whose short side's midpoint is on the arm's centre line 26 from the centre.
function snowflake(): THREE.Shape[] {
  const shapes = [90, 30, 150].map((angle) => bar(88, 10, angle, 0, 0));
  for (let arm = 30; arm < 360; arm += 60) {
    for (const side of [-60, 60]) {
      const a = (arm * Math.PI) / 180;
      const b = ((arm + side) * Math.PI) / 180;
      shapes.push(
        bar(
          20,
          8,
          arm + side,
          26 * Math.cos(a) + 10 * Math.cos(b),
          26 * Math.sin(a) + 10 * Math.sin(b),
        ),
      );
    }
  }
  return shapes;
}

// Spec 3D-6 and 3 (Shots): the Vermazer's shot with the number `number` among its shots fired in
// the game, from 1, over its 2 x 2 cells, 1 cell above the floor: the 1st, 3rd, 5th ... a flat
// snowflake-shaped star #9fdcff, upright, and the 2nd, 4th ... a sphere #ffd84a. Its one child
// is the shape at the cells' centre, so that the renderer can turn the star to face the camera.
export function vermazerShotModel(number: number): THREE.Object3D {
  const shape =
    number % 2 === 1
      ? new THREE.Mesh(
          new THREE.ShapeGeometry(snowflake()),
          new THREE.MeshLambertMaterial({
            color: STAR,
            side: THREE.DoubleSide,
          }),
        )
      : new THREE.Mesh(
          new THREE.SphereGeometry(SPHERE_RADIUS, 12, 8),
          material(SPHERE),
        );
  shape.position.set(1, SHOT_Y, 1);
  return group([shape]);
}

// Spec 3D-6: a Mazerat's shot going (dx, dy), its arrow prism #8dffa6 centred on its 2 x 2
// cells, 1 cell above the floor.
export function mazeratShotModel(dx: number, dy: number): THREE.Object3D {
  return group([arrow(dx, dy, 1, 1)]);
}
