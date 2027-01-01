import * as THREE from "three";
import { PLAIN_FACE, type Face } from "./faces";

// Spec 3D-6, Figures: the low-poly, flat-shaded models of the figures. Each is in its figure's
// own coordinates, with the top-left corner of its footprint (2.10) at the origin: map cells
// (x, y) are world (x, z), world y is up, the floor is at y = 0, and one unit is one cell, as in
// the renderer (scene.ts). Each call makes a new model.

// Spec 3, design principle 3: the palette's colours for the figures.
const HEAD = 0x3ddc5a;
const FACET = 0x24a844;
const DARK = 0x05070d;
const GLINT = 0xb8ffc8;
const ARROW = 0x8dffa6;
const WHITE = 0xe8eef5;
const SPIKED = 0x9fdcff;
const SPHERE = 0xffd84a;
// Spec 3, Nest: the colour stages, for 0-4, 5-9, 10-14 and 15-19 hits taken.
const STAGES = [0x30d0d0, 0x40c040, 0xf08c20, 0xf03c3c];

// Spec 3D-6: a ghost is drawn at opacity 0.6.
const GHOST_OPACITY = 0.6;

// Spec 3D-6: one unit of the head's sprite is 0.02 cells, so the head is 1.8 cells tall. The
// facet reaches 0.01 cells beyond the head's ends, the eyes and mouth 0.02 cells out of its front
// and the glints and teeth 0.04; an open mouth is 6 units deeper.
const HEAD_UNIT = 0.02;
const HEAD_TALL = 90 * HEAD_UNIT;
const FACET_OUT = 0.01;
const FACE_OUT = 0.02;
const FACE_TOP = 0.04;
const MOUTH_DROP = 6;
// Spec 3D-6: the centre of the Mazerat's arrow, from 0.1 to 0.5 cells above the floor.
const MAZERAT_ARROW_Y = 0.3;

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

// Spec 3D-6: an arrow-shaped prism #8dffa6 pointing in direction (dx, dy), with its centre at
// (x, z) on the floor plane, `height` cells above the floor.
function arrow(
  dx: number,
  dy: number,
  x: number,
  z: number,
  height: number,
): THREE.Mesh {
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
  geometry.translate(x, height + ARROW_HEIGHT / 2, z);
  return new THREE.Mesh(geometry, material(ARROW));
}

function group(parts: THREE.Object3D[]): THREE.Group {
  const model = new THREE.Group();
  model.add(...parts);
  return model;
}

// Spec 3D-6: a shape of the head's sprite, in its units (x 0-100 across, y 0-90 down from its
// top), as a prism from `from` to `to` cells along the direction from the head's centre, which
// is at the origin facing +x.
function headPart(
  points: readonly [number, number][],
  from: number,
  to: number,
  colour: THREE.Material,
): THREE.Mesh {
  const geometry = new THREE.ExtrudeGeometry(
    new THREE.Shape(
      points.map(
        ([x, y]) =>
          new THREE.Vector2(-1 + x * HEAD_UNIT, HEAD_TALL / 2 - y * HEAD_UNIT),
      ),
    ),
    { depth: to - from, bevelEnabled: false },
  );
  // The shape's (x, y) becomes (across, up), (z, y) here, and its depth runs along -x.
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(to, 0, 0);
  return new THREE.Mesh(geometry, colour);
}

// Spec 3D-6 and 3 (Mazerat): the head of 3 #3ddc5a with its shade facet, standing upright across
// (dx, dy) and facing it, centred on the 2 x 2 cells whose top-left corner is at (x, 0), with its
// eyes and glints unless they are shut, and its mouth open or shut.
function head(
  x: number,
  dx: number,
  dy: number,
  { eyesShut, mouthOpen }: Face,
  colour: (c: number) => THREE.Material,
): THREE.Object3D {
  const [dark, glint, white] = [DARK, GLINT, WHITE].map(colour);
  const drop = mouthOpen ? MOUTH_DROP : 0;
  const front = (points: [number, number][], out: number, c: THREE.Material) =>
    headPart(points, 1, 1 + out, c);
  const eyes = [
    front(
      [
        [16, 28],
        [44, 37],
        [44, 50],
        [16, 45],
      ],
      FACE_OUT,
      dark,
    ),
    front(
      [
        [84, 28],
        [56, 37],
        [56, 50],
        [84, 45],
      ],
      FACE_OUT,
      dark,
    ),
    ...[37, 59].map((left) =>
      front(
        [
          [left, 40],
          [left + 4, 40],
          [left + 4, 46],
          [left, 46],
        ],
        FACE_TOP,
        glint,
      ),
    ),
  ];
  const upper = [27, 39, 53, 65].map((left): [number, number][] => [
    [left, 58],
    [left + 8, 58],
    [left + 4, 66],
  ]);
  const lower = [33, 55].map((left): [number, number][] => [
    [left, 74 + drop],
    [left + 6, 67 + drop],
    [left + 12, 74 + drop],
  ]);
  const model = group([
    headPart(roundedRect(0, 0, 100, 90, 8), -1, 1, colour(HEAD)),
    headPart(
      roundedRect(-0.5, 65.5, 101, 24.5, 6.5),
      -1 - FACET_OUT,
      1 + FACET_OUT,
      colour(FACET),
    ),
    ...(eyesShut ? [] : eyes),
    front(roundedRect(24, 58, 52, 16 + drop, 2), FACE_OUT, dark),
    ...[...upper, ...lower].map((tooth) => front(tooth, FACE_TOP, white)),
  ]);
  model.position.set(x + 1, HEAD_TALL / 2, 1);
  model.rotation.y = -Math.atan2(dy, dx);
  return model;
}

// Spec 3D-6 and 2.4: a Mazerat going (dx, dy), 4 x 2 cells and 1.8 tall, with `face`: its head on
// its face half, the right half when it goes down-left, left or up-left, else the left half, and
// its arrow in its spear half, low enough not to hide the face.
export function mazeratModel(
  dx: number,
  dy: number,
  face: Face = PLAIN_FACE,
): THREE.Object3D {
  const x = dx < 0 ? 2 : 0;
  return group([
    head(x, dx, dy, face, material),
    arrow(dx, dy, 3 - x, 1, MAZERAT_ARROW_Y),
  ]);
}

// Spec 3D-6: a ghost going (dx, dy), the Mazerat's head alone on its 2 x 2 cells, at opacity 0.6,
// with its eyes shut or not; its mouth never opens.
export function ghostModel(
  dx: number,
  dy: number,
  { eyesShut }: { readonly eyesShut: boolean } = PLAIN_FACE,
): THREE.Object3D {
  return group([
    head(
      0,
      dx,
      dy,
      { eyesShut, mouthOpen: false },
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
  return group([arrow(dx, dy, 1, 1, SHOT_Y)]);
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
