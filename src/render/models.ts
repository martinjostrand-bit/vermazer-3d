import * as THREE from "three";

// Spec 3D-6, Figures: the low-poly, flat-shaded models of the figures. Each is in its figure's
// own coordinates, with the top-left corner of its footprint (2.10) at the origin: map cells
// (x, y) are world (x, z), world y is up, the floor is at y = 0, and one unit is one cell, as in
// the renderer (scene.ts). Each call makes a new model.

// Spec 3, design principle 3: the palette's colours for the figures.
const HEAD = 0x3ddc5a;
const BAND = 0x24a844;
const DARK = 0x05070d;
const ARROW = 0x8dffa6;
const WHITE = 0xe8eef5;
const SPIKED = 0x9fdcff;
const SPHERE = 0xffd84a;
// Spec 3, Nest: the colour stages, for 0-4, 5-9, 10-14 and 15-19 hits taken.
const STAGES = [0x30d0d0, 0x40c040, 0xf08c20, 0xf03c3c];

// Spec 3D-6: a ghost is drawn at opacity 0.6.
const GHOST_OPACITY = 0.6;

// Spec 3D-6: the head's segments around, and the polar angle from its top at which its band
// starts, 0.5 cells above the floor and so 0.5 below the centre of a head of radius 1.
const HEAD_SEGMENTS = 24;
const BAND_TOP = (2 * Math.PI) / 3;
// The eyes and pupils, and their place from the head's centre facing +x: 0.3 cells up, 0.4 to
// each side, on the head's surface.
const EYE_RADIUS = 0.25;
const PUPIL_RADIUS = 0.12;
const EYE_UP = 0.3;
const EYE_SIDE = 0.4;
const EYE_AHEAD = Math.sqrt(1 - EYE_UP ** 2 - EYE_SIDE ** 2);
// The mouth's top and bottom below the head's centre and its half width; it lies just outside
// the head, so that it does not flicker against its faces.
const MOUTH_TOP = -0.15;
const MOUTH_BOTTOM = -0.25;
const MOUTH_HALF_WIDTH = 0.3;
const MOUTH_RADIUS = 1.01;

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

// Spec 3D-6: the spiked shot's body and the reach and base of its spikes, and the yellow
// sphere's radius.
const BODY_RADIUS = 0.25;
const SPIKE_REACH = 0.5;
const SPIKE_BASE = 0.08;
const SPHERE_RADIUS = 0.5;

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

// A sphere of radius `radius` centred at (x, y, z).
function sphere(
  radius: number,
  at: readonly [number, number, number],
  colour: THREE.Material,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), colour);
  mesh.position.set(...at);
  return mesh;
}

// Spec 3D-6: the Mazerat's sphere head #3ddc5a with its #24a844 band, two #e8eef5 eyes with
// #05070d pupils and a #05070d mouth facing (dx, dy), its footprint's top-left corner at (x, 0).
function head(
  x: number,
  dx: number,
  dy: number,
  colour: (c: number) => THREE.Material,
): THREE.Object3D {
  const dark = colour(DARK);
  const white = colour(WHITE);
  const mouthWidth = Math.asin(
    MOUTH_HALF_WIDTH / Math.sqrt(MOUTH_RADIUS ** 2 - MOUTH_TOP ** 2),
  );
  const mouthStart = Math.acos(MOUTH_TOP / MOUTH_RADIUS);
  // Built facing +x, where SphereGeometry's azimuth is pi, then turned to face (dx, dy).
  const face = group([
    new THREE.Mesh(
      new THREE.SphereGeometry(
        1,
        HEAD_SEGMENTS,
        8,
        0,
        2 * Math.PI,
        0,
        BAND_TOP,
      ),
      colour(HEAD),
    ),
    new THREE.Mesh(
      new THREE.SphereGeometry(
        1,
        HEAD_SEGMENTS,
        4,
        0,
        2 * Math.PI,
        BAND_TOP,
        Math.PI - BAND_TOP,
      ),
      colour(BAND),
    ),
    ...[-EYE_SIDE, EYE_SIDE].flatMap((side) => [
      sphere(EYE_RADIUS, [EYE_AHEAD, EYE_UP, side], white),
      sphere(PUPIL_RADIUS, [EYE_AHEAD + EYE_RADIUS, EYE_UP, side], dark),
    ]),
    new THREE.Mesh(
      new THREE.SphereGeometry(
        MOUTH_RADIUS,
        6,
        1,
        Math.PI - mouthWidth,
        2 * mouthWidth,
        mouthStart,
        Math.acos(MOUTH_BOTTOM / MOUTH_RADIUS) - mouthStart,
      ),
      dark,
    ),
  ]);
  face.position.set(x + 1, 1, 1);
  face.rotation.y = -Math.atan2(dy, dx);
  return face;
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
  return group([head(face, dx, dy, material), arrow(dx, dy, 3 - face, 1)]);
}

// Spec 3D-6: a ghost going (dx, dy), the Mazerat's head alone, 2 x 2 x 2, at opacity 0.6.
export function ghostModel(dx: number, dy: number): THREE.Object3D {
  return group([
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
  ]);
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
  const core = box([1.2, 1.2, 1.2], [2, 2, 2], material(WHITE));
  core.name = "core";
  return group([...beams, core]);
}

// Spec 3D-6: the directions from a regular icosahedron's centre to its 12 vertices.
function icosahedron(): THREE.Vector3[] {
  const golden = (1 + Math.sqrt(5)) / 2;
  return [-1, 1].flatMap((a) =>
    [-golden, golden].flatMap((b) =>
      [
        new THREE.Vector3(0, a, b),
        new THREE.Vector3(a, b, 0),
        new THREE.Vector3(b, 0, a),
      ].map((v) => v.normalize()),
    ),
  );
}

// Spec 3D-6, a spiked sphere #9fdcff centred at the origin: its body, and 12 cones whose bases'
// centres are on the body's surface, pointing to an icosahedron's vertices, 0.5 cells out.
function spikedSphere(): THREE.Object3D[] {
  const colour = material(SPIKED);
  const up = new THREE.Vector3(0, 1, 0);
  const length = SPIKE_REACH - BODY_RADIUS;
  return [
    sphere(BODY_RADIUS, [0, 0, 0], colour),
    ...icosahedron().map((direction) => {
      const cone = new THREE.ConeGeometry(SPIKE_BASE, length, 8);
      cone.translate(0, BODY_RADIUS + length / 2, 0);
      cone.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(up, direction),
      );
      return new THREE.Mesh(cone, colour);
    }),
  ];
}

// Spec 3D-6 and 3 (Shots): the Vermazer's shot with the number `number` among its shots fired in
// the game, from 1, centred on its 2 x 2 cells, 1 cell above the floor: the 1st, 3rd, 5th ... a
// spiked sphere #9fdcff, and the 2nd, 4th ... a sphere #ffd84a.
export function vermazerShotModel(number: number): THREE.Object3D {
  const shape = group(
    number % 2 === 1
      ? spikedSphere()
      : [sphere(SPHERE_RADIUS, [0, 0, 0], material(SPHERE))],
  );
  shape.position.set(1, SHOT_Y, 1);
  return group([shape]);
}

// Spec 3D-6: a Mazerat's shot going (dx, dy), its arrow prism #8dffa6 centred on its 2 x 2
// cells, 1 cell above the floor.
export function mazeratShotModel(dx: number, dy: number): THREE.Object3D {
  return group([arrow(dx, dy, 1, 1)]);
}

// Spec 3, Vermazer: its colours, besides the white and the pupils' dark.
const SHADE = 0xaebdcc;
const ACCENT = 0x35e0ff;

// Spec 3D-6: the sprite's x 0-132 spans 4 cells across and its y 0-134 spans 3 cells, from 3
// cells above the floor down to it; each shape is 1 cell deep, a shape lying on another 0.04
// deeper than it.
const ACROSS_UNIT = 4 / 132;
const UP_UNIT = 3 / 134;
const DEPTH = 1;
const LAYER = 0.04;
const CENTRE_HEIGHT = 1.5;

// The points of a rounded rectangle in sprite units, its corners as quarter circles.
function roundedRect(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): [number, number][] {
  const corners: [number, number, number][] = [
    [x + width - radius, y + height - radius, 0],
    [x + radius, y + height - radius, 90],
    [x + radius, y + radius, 180],
    [x + width - radius, y + radius, 270],
  ];
  return corners.flatMap(([cx, cy, from]) =>
    [0, 1, 2, 3].map((k): [number, number] => {
      const a = ((from + 30 * k) * Math.PI) / 180;
      return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)];
    }),
  );
}

// A sprite shape extruded `layers` layers deeper than 1 cell, centred on the model's centre: the
// sprite seen from behind, as the camera sees it, so its x runs to the Vermazer's right.
function sprite(
  points: readonly [number, number][],
  layers: number,
  colour: THREE.Material,
): THREE.Mesh {
  const depth = DEPTH + LAYER * layers;
  const geometry = new THREE.ExtrudeGeometry(
    new THREE.Shape(
      points.map(
        ([x, y]) =>
          new THREE.Vector2(
            -2 + x * ACROSS_UNIT,
            3 - CENTRE_HEIGHT - y * UP_UNIT,
          ),
      ),
    ),
    { depth, bevelEnabled: false },
  );
  // The shape's (x, y) becomes (across, up), (z, y) here, and its depth runs along the heading, x.
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(depth / 2, 0, 0);
  return new THREE.Mesh(geometry, colour);
}

// Spec 3D-6 and 3 (Vermazer): the Vermazer at heading `heading` (3D-3), its sprite without
// eyebrows, its eyes open and looking ahead, standing upright across its heading and turned about
// its centre, 1.5 cells above its footprint's centre.
export function vermazerModel(heading: number): THREE.Object3D {
  const [white, shade, dark, accent] = [WHITE, SHADE, DARK, ACCENT].map(
    material,
  );
  const shapes = [0, 72].flatMap((x) => [
    sprite(roundedRect(x, 0, 60, 50, 8), 0, white),
    sprite(roundedRect(x, 36, 60, 14, 4), 1, shade),
    sprite(roundedRect(x + 24, 8, 12, 34, 3), 2, dark),
    sprite(
      [
        [x + 26, 11],
        [x + 30, 11],
        [x + 30, 19],
        [x + 26, 19],
      ],
      3,
      accent,
    ),
  ]);
  const body = [
    sprite(
      [
        [0, 98],
        [62, 62],
        [62, 134],
      ],
      0,
      white,
    ),
    sprite(
      [
        [132, 98],
        [70, 62],
        [70, 134],
      ],
      0,
      white,
    ),
    sprite(
      [
        [0, 98],
        [62, 98],
        [62, 134],
      ],
      1,
      shade,
    ),
    sprite(
      [
        [132, 98],
        [70, 98],
        [70, 134],
      ],
      1,
      shade,
    ),
    sprite(roundedRect(63, 74, 6, 48, 2), 0, accent),
  ];
  const model = group([...shapes, ...body]);
  model.position.set(2, CENTRE_HEIGHT, 2);
  model.rotation.y = (-heading * Math.PI) / 180;
  return group([model]);
}
