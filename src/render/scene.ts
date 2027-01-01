import * as THREE from "three";
import { wrap, type Grid, type Point } from "../core/grid";
import type { GameState } from "../core/state";
import {
  burstParts,
  burstSwellModel,
  explosionParts,
  flashModel,
  glowModel,
  mazeratExplosionParts,
  plasmaMaterial,
  wallBlastParts,
  wallEdgeColour,
  type Cube,
  type CubePlace,
  type DeathFrame,
  type Drop,
  type Fade,
  type Ring,
} from "./effects";
import { faceOf, type Faces } from "./faces";
import {
  ghostModel,
  mazeratModel,
  mazeratShotModel,
  nestModel,
  vermazerModel,
  vermazerShotModel,
} from "./models";
import { figuresView, verticalFov, wallsNear } from "./view";
import {
  arrowGeometry,
  floorGrid,
  guideArrow,
  guideModel,
  guideStrip,
  skyModel,
} from "./world";
import { throughWalls } from "./xray";

// Spec 3D-6: the palette's colours for the world.
const BACKGROUND = 0x05070d;
const FLOOR = 0x0b0e17;
const WALL = 0x3d6ee8;

// Spec 3D-6: wall blocks are 4 cells tall; fog starts at 30 cells and hides everything from 60.
const WALL_HEIGHT = 4;
const FOG_NEAR = 30;
const FOG_FAR = 60;

// The most wall cells `wallsNear` can list: a square 121 cells wide.
const MOST_WALLS = 121 * 121;

// Figures whose footprint's top-left corner is farther than this from the camera on an axis are
// not drawn: they are hidden by the fog (3D-6), even the largest, 4 cells wide.
const FIGURE_REACH = FOG_FAR + 4;

// Spec 3D-6: the nest's core flashes, shown and hidden for this many ms in turn.
const FLASH_MS = 200;

// Spec 3D-6, Figures and Dissolve: half the Vermazer model's box on each axis from its centre,
// and half a cube's side.
const MODEL_BOX = { along: 0.5, up: 1.5, across: 2 };
const CUBE_HALF = 0.25;

// The floor is one plane, large enough to reach 60 cells past every edge of the maze.
const FLOOR_SIZE = 1000;

// The positions of a wall block's 12 edges, as pairs of points, for a block at the origin.
const EDGES = new THREE.EdgesGeometry(
  new THREE.BoxGeometry(1, WALL_HEIGHT, 1),
).getAttribute("position").array;

// Spec 3D-6: the fog goes by the distance from the camera, so that it hides everything from 60
// cells at the edges of the view too. Three.js's own fog goes by the depth along the view.
// The distance is taken per fragment, as it is not linear across a face.
THREE.ShaderChunk.fog_pars_vertex = `
#ifdef USE_FOG
  varying vec3 vFogPosition;
#endif`;
THREE.ShaderChunk.fog_vertex = `
#ifdef USE_FOG
  vFogPosition = mvPosition.xyz;
#endif`;
THREE.ShaderChunk.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogNear;
  uniform float fogFar;
  varying vec3 vFogPosition;
#endif`;
THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  float fogFactor = smoothstep(fogNear, fogFar, length(vFogPosition));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;

// An effect that began at frame time `start`, at the top-left corner of its figure's footprint.
export interface Effect extends Point {
  readonly start: number;
}

// A game's frame: its figures as drawn `alpha` of a tick after the tick that made `current`,
// `previous` being the state one tick before it (3D-6, Motion), at frame time `ms`, with the
// explosions of its destroyed nests, the bursts of its ghosts going (dx, dy), the wall blasts at
// its shots' wall contacts facing (dx, dy) and the explosions of its Mazerats at their face halves
// (3D-6, Effects), whether X-ray is on and the wall surfaces' opacity (3D-10), and the walls
// turned see-through by the death and respawn view (3D-6, Effects), and the faces of its Mazerats
// and ghosts (3D-6, Blinking and mouth).
export interface GameFrame {
  readonly previous: GameState;
  readonly current: GameState;
  readonly alpha: number;
  readonly ms: number;
  readonly explosions: readonly Effect[];
  readonly bursts: readonly (Effect & { dx: number; dy: number })[];
  readonly wallBlasts: readonly (Effect & { dx: number; dy: number })[];
  readonly mazeratExplosions: readonly Effect[];
  readonly xray: boolean;
  readonly wallOpacity: number;
  readonly seeThrough: readonly Fade[];
  readonly faces: Faces;
}

// Spec 3D-6, Wrap-around: `at` in the copy of the maze nearest the camera at `view`.
function nearest(maze: Grid, view: Point, at: Point): Point {
  return {
    x: at.x + maze.width * Math.round((view.x - at.x) / maze.width),
    y: at.y + maze.height * Math.round((view.y - at.y) / maze.height),
  };
}

// The material of an effect's part, which fades, so it is transparent.
function fading(colour: number, opacity: number): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    color: colour,
    flatShading: true,
    transparent: true,
    opacity,
  });
}

// A flat ring on the floor about (x, z), pulled in front of the floor it lies on.
function ringMesh(
  ring: Ring,
  x: number,
  z: number,
  material: THREE.Material = fading(ring.colour, ring.opacity),
): THREE.Mesh {
  const geometry = new THREE.RingGeometry(
    ring.radius - ring.width / 2,
    ring.radius + ring.width / 2,
    64,
  );
  geometry.rotateX(-Math.PI / 2);
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -1;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, ring.height, z);
  return mesh;
}

// The angle is clockwise seen from above, and Three.js turns anticlockwise about y.
function cubeMesh(cube: Cube, x: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(cube.size, cube.size, cube.size),
    fading(cube.colour, cube.opacity),
  );
  mesh.position.set(x + cube.x, cube.height, z + cube.y);
  mesh.rotation.y = (-cube.angle * Math.PI) / 180;
  return mesh;
}

function dropMesh(drop: Drop, x: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(drop.radius, 12, 8),
    fading(drop.colour, drop.opacity),
  );
  mesh.position.set(x + drop.x, drop.height, z + drop.y);
  return mesh;
}

// Spec 3D-6, Plasma: a glowing sphere about (x, z) with its halo turned to face `camera`.
function glowMesh(
  glow: Drop,
  x: number,
  z: number,
  camera: THREE.Camera,
): THREE.Object3D {
  const model = glowModel(glow.radius, glow.colour, glow.opacity);
  model.position.set(x + glow.x, glow.height, z + glow.y);
  model.getObjectByName("halo")?.quaternion.copy(camera.quaternion);
  return model;
}

// Frees the GPU memory of parts that are made again, as effects are each frame.
function dispose(object: THREE.Object3D): void {
  object.traverse((part) => {
    if (part instanceof THREE.Mesh || part instanceof THREE.LineSegments) {
      (part.geometry as THREE.BufferGeometry).dispose();
      (part.material as THREE.Material).dispose();
    }
  });
}

// Spec 3D-6, Dissolve: one of the model's cubes, a model at heading 0 with the cube's centre at
// its origin, clipped by the cube's faces between it and the other cubes, so that it shows the
// part of the model inside it. The faces on the model's outside clip nothing, as its deeper
// layers reach beyond them. `local` are the clipping planes about the cube's centre, and
// `planes` the same in the world, which its materials clip by.
interface Piece {
  readonly piece: THREE.Object3D;
  readonly materials: readonly THREE.Material[];
  readonly local: readonly THREE.Plane[];
  readonly planes: readonly THREE.Plane[];
}

function modelPiece(cube: CubePlace): Piece {
  const model = vermazerModel(0);
  // At heading 0 the model's along is world x and its across world z, its centre at (2, 2).
  model.position.set(-2 - cube.along, -cube.height, -2 - cube.across);
  const axes: [THREE.Vector3, number, number][] = [
    [new THREE.Vector3(1, 0, 0), cube.along, MODEL_BOX.along],
    [new THREE.Vector3(0, 1, 0), cube.height - MODEL_BOX.up, MODEL_BOX.up],
    [new THREE.Vector3(0, 0, 1), cube.across, MODEL_BOX.across],
  ];
  // A plane keeps what is on the side its normal points to.
  const local = axes.flatMap(([axis, at, bound]) =>
    [1, -1]
      .filter((side) => Math.abs(at + side * CUBE_HALF) < bound)
      .map(
        (side) =>
          new THREE.Plane(axis.clone().multiplyScalar(-side), CUBE_HALF),
      ),
  );
  const planes = local.map((plane) => plane.clone());
  const materials: THREE.Material[] = [];
  model.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const material = part.material as THREE.Material;
    if (materials.includes(material)) return;
    material.clippingPlanes = planes;
    material.transparent = true;
    materials.push(material);
  });
  return { piece: new THREE.Group().add(model), materials, local, planes };
}

// Spec 3D-6 and 3D-11: draws the maze with Three.js on WebGL, on `canvas`, from the camera of
// the death and respawn view's frame with its Vermazer model, and a game's figures when given
// one. Map cells (x, y) are world (x, z), with y up, so the map seen from above is not mirrored.
// Returns the function that draws a frame.
export function createRenderer(
  canvas: HTMLCanvasElement,
): (maze: Grid, view: DeathFrame, game?: GameFrame) => void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.localClippingEnabled = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.1, FOG_FAR + 10);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  scene.fog = new THREE.Fog(BACKGROUND, FOG_NEAR, FOG_FAR);
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE),
    new THREE.MeshLambertMaterial({ color: FLOOR }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(128, 0, 120);
  scene.add(floor);

  // Spec 3D-6, Sky: centred on the camera in every frame, so that it turns with the view only.
  const sky = skyModel();
  scene.add(sky);

  // Spec 3D-6, Floor grid: made again when the camera enters another cell.
  let grid = new THREE.Object3D();
  let gridFor = "";
  function placeGrid(view: Point): void {
    const cell = `${Math.floor(view.x)},${Math.floor(view.y)}`;
    if (cell === gridFor) return;
    gridFor = cell;
    scene.remove(grid);
    dispose(grid);
    grid = floorGrid(view);
    scene.add(grid);
  }

  // Spec 3D-7, Maze guide: one strip and one arrow, placed for each frame of a game.
  const guide = guideModel();
  const arrowModel = guideModel();
  scene.add(guide, arrowModel);
  function placeGuide(maze: Grid, view: Point, game?: GameFrame): void {
    const strip = game && guideStrip(game.current);
    const arrow = game && guideArrow(game.current);
    guide.visible = strip !== undefined;
    arrowModel.visible = arrow !== undefined;
    if (strip === undefined || arrow === undefined) return;
    const at = nearest(maze, view, strip);
    guide.position.set(at.x, 0, at.y);
    guide.scale.set(strip.width, 1, strip.height);
    guide.material.color.setHex(strip.colour);
    guide.material.opacity = strip.opacity;
    const tip = nearest(maze, view, arrow);
    arrowModel.position.set(tip.x, 0, tip.y);
    arrowModel.geometry.dispose();
    arrowModel.geometry = arrowGeometry(arrow.outline);
    arrowModel.material.color.setHex(arrow.colour);
    arrowModel.material.opacity = arrow.opacity;
  }

  // Pushed back a little, so that the edge lines are not hidden by the faces they lie on.
  const wallSurface = new THREE.MeshLambertMaterial({
    color: WALL,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const block = new THREE.BoxGeometry(1, WALL_HEIGHT, 1);
  const blocks = new THREE.InstancedMesh(block, wallSurface, MOST_WALLS);
  blocks.frustumCulled = false;
  scene.add(blocks);
  const edges = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial(),
  );
  scene.add(edges);

  // The walls are placed again when the camera enters another cell or the maze changes; each
  // is found by its cell in the maze, for the see-through walls.
  let placedFor = "";
  let placedMaze: Grid | undefined;
  let walls: Point[] = [];
  const wallIndex = new Map<string, number>();
  // The blocks taken out for see-through walls, by index; all are put back when placed again.
  let hidden: number[] = [];
  const placeBlock = (i: number): void => {
    const { x, y } = walls[i];
    blocks.setMatrixAt(
      i,
      new THREE.Matrix4().makeTranslation(x + 0.5, WALL_HEIGHT / 2, y + 0.5),
    );
  };
  function placeWalls(maze: Grid, view: Point): void {
    const cell = `${Math.floor(view.x)},${Math.floor(view.y)}`;
    if (cell === placedFor && maze === placedMaze) return;
    placedFor = cell;
    placedMaze = maze;
    walls = wallsNear(maze, view);
    wallIndex.clear();
    hidden = [];
    const points = new Float32Array(walls.length * EDGES.length);
    walls.forEach(({ x, y }, i) => {
      const at = wrap(maze, { x, y });
      wallIndex.set(`${at.x},${at.y}`, i);
      placeBlock(i);
      for (let j = 0; j < EDGES.length; j += 3) {
        points[i * EDGES.length + j] = EDGES[j] + x + 0.5;
        points[i * EDGES.length + j + 1] = EDGES[j + 1] + WALL_HEIGHT / 2;
        points[i * EDGES.length + j + 2] = EDGES[j + 2] + y + 0.5;
      }
    });
    blocks.count = walls.length;
    blocks.instanceMatrix.needsUpdate = true;
    edges.geometry.dispose();
    edges.geometry = new THREE.BufferGeometry().setAttribute(
      "position",
      new THREE.BufferAttribute(points, 3),
    );
  }

  // Spec 3D-6, Death and respawn view, and 3D-10, Look: a see-through wall is taken out of the
  // blocks and drawn on its own at its opacity, writing no depth; its edges stay solid.
  const seeThrough = new THREE.Group();
  scene.add(seeThrough);
  const noBlock = new THREE.Matrix4().makeScale(0, 0, 0);
  function placeSeeThrough(fades: readonly Fade[], opacity: number): void {
    for (const part of seeThrough.children) {
      ((part as THREE.Mesh).material as THREE.Material).dispose();
    }
    seeThrough.clear();
    for (const i of hidden) placeBlock(i);
    const changed = hidden.length > 0 || fades.length > 0;
    hidden = [];
    for (const fade of fades) {
      const i = wallIndex.get(`${fade.x},${fade.y}`);
      if (i === undefined) continue;
      hidden.push(i);
      blocks.setMatrixAt(i, noBlock);
      const surface = wallSurface.clone();
      surface.transparent = true;
      surface.depthWrite = false;
      surface.opacity = Math.min(opacity, fade.opacity);
      const mesh = new THREE.Mesh(block, surface);
      mesh.position.set(walls[i].x + 0.5, WALL_HEIGHT / 2, walls[i].y + 0.5);
      seeThrough.add(mesh);
    }
    if (changed) blocks.instanceMatrix.needsUpdate = true;
  }

  // The figures' models, kept by kind and used again from frame to frame; those not used in a
  // frame are hidden.
  const models = new Map<string, THREE.Object3D[]>();
  function placeFigures(maze: Grid, view: Point, game?: GameFrame): void {
    for (const list of models.values()) {
      for (const model of list) model.visible = false;
    }
    if (game === undefined) return;
    const used = new Map<string, number>();
    // The model of kind `kind`, made by `make` if none is free, with its footprint's top-left
    // corner at `at` in the copy of the maze nearest the camera (3D-6, Wrap-around).
    const place = (
      kind: string,
      make: () => THREE.Object3D,
      at: Point,
    ): THREE.Object3D | undefined => {
      const { x, y: z } = nearest(maze, view, at);
      if (
        Math.abs(x - view.x) > FIGURE_REACH ||
        Math.abs(z - view.y) > FIGURE_REACH
      ) {
        return undefined;
      }
      const list = models.get(kind) ?? [];
      models.set(kind, list);
      const n = used.get(kind) ?? 0;
      used.set(kind, n + 1);
      if (n === list.length) {
        list.push(make());
        scene.add(list[n]);
      }
      list[n].position.set(x, 0, z);
      list[n].visible = true;
      return list[n];
    };
    const { previous, current, alpha, ms, xray } = game;
    // Spec 3D-10, Through walls: while X-ray is on, a Mazerat, ghost or nest is placed twice, as
    // itself and as its copy drawn through the walls.
    const figure = (
      kind: string,
      make: () => THREE.Object3D,
      at: Point,
    ): THREE.Object3D[] =>
      [
        place(kind, make, at),
        xray
          ? place(`${kind} through walls`, () => throughWalls(make()), at)
          : undefined,
      ].filter((model) => model !== undefined);
    const drawn = figuresView(previous, current, alpha);
    const lit = Math.floor(ms / FLASH_MS) % 2 === 0;
    for (const { x, y, hits } of current.nests) {
      const stage = Math.floor(hits / 5);
      const nests = figure(`nest ${stage}`, () => nestModel(hits), { x, y });
      for (const nest of nests) {
        const core = nest.getObjectByName("core");
        if (core) core.visible = lit;
      }
    }
    current.mazerats.forEach(({ dx, dy, id }, i) => {
      const face = faceOf(game.faces, id);
      figure(
        `mazerat ${dx} ${dy} ${face.eyesShut} ${face.mouthOpen}`,
        () => mazeratModel(dx, dy, face),
        drawn.mazerats[i],
      );
    });
    current.ghosts.forEach(({ dx, dy, id }, i) => {
      const face = faceOf(game.faces, id);
      figure(
        `ghost ${dx} ${dy} ${face.eyesShut}`,
        () => ghostModel(dx, dy, face),
        drawn.ghosts[i],
      );
    });
    current.mazeratShots.forEach(({ dx, dy }, i) => {
      place(
        `mazerat shot ${dx} ${dy}`,
        () => mazeratShotModel(dx, dy),
        drawn.mazeratShots[i],
      );
    });
    current.shots.forEach(({ number = 1 }, i) => {
      place(
        `shot ${number % 2}`,
        () => vermazerShotModel(number),
        drawn.shots[i],
      );
    });
  }

  // Spec 3D-6, Effects: their parts are made again each frame, as they change shape as they go;
  // few are drawn at once, so they are not culled by distance, and the fog hides those far off.
  const effects = new THREE.Group();
  scene.add(effects);
  function placeEffects(maze: Grid, view: Point, game?: GameFrame): void {
    for (const part of effects.children) dispose(part);
    effects.clear();
    if (game === undefined) return;
    for (const explosion of game.explosions) {
      const parts = explosionParts(game.ms - explosion.start);
      if (parts === undefined) continue;
      const at = nearest(maze, view, explosion);
      const [x, z] = [at.x + 2, at.y + 2];
      effects.add(ringMesh(parts.ring, x, z));
      for (const cube of parts.cubes) effects.add(cubeMesh(cube, x, z));
      if (parts.flash !== undefined) {
        const flash = flashModel(parts.flash.radius);
        flash.position.set(x, parts.flash.height, z);
        effects.add(flash);
      }
    }
    for (const burst of game.bursts) {
      const parts = burstParts(game.ms - burst.start);
      if (parts === undefined) continue;
      const at = nearest(maze, view, burst);
      if (parts.swell !== undefined) {
        const swell = burstSwellModel(burst.dx, burst.dy, parts.swell.scale);
        swell.position.set(at.x, 0, at.y);
        effects.add(swell);
      }
      if (parts.ring !== undefined) {
        effects.add(ringMesh(parts.ring, at.x + 1, at.y + 1));
      }
      for (const drop of parts.drops) {
        effects.add(dropMesh(drop, at.x + 1, at.y + 1));
      }
    }
    for (const blast of game.wallBlasts) {
      const parts = wallBlastParts(game.ms - blast.start, blast.dx, blast.dy);
      if (parts === undefined) continue;
      const at = nearest(maze, view, blast);
      for (const glow of [parts.glow, ...parts.sparks]) {
        effects.add(glowMesh(glow, at.x, at.y, camera));
      }
    }
    for (const explosion of game.mazeratExplosions) {
      const parts = mazeratExplosionParts(game.ms - explosion.start);
      if (parts === undefined) continue;
      const at = nearest(maze, view, explosion);
      const [x, z] = [at.x + 1, at.y + 1];
      const { colour, opacity } = parts.ring;
      effects.add(ringMesh(parts.ring, x, z, plasmaMaterial(colour, opacity)));
      for (const glow of [parts.glow, ...parts.spheres]) {
        effects.add(glowMesh(glow, x, z, camera));
      }
    }
  }

  // Spec 3D-6, Dissolve: the model's cubes, made once each and used again.
  const pieces = new Map<string, Piece>();
  function placeModel(maze: Grid, view: DeathFrame): void {
    for (const { piece } of pieces.values()) piece.visible = false;
    if (view.cubes.length === 0) return;
    const centre = nearest(maze, view.camera, view.model);
    const heading = (view.model.heading * Math.PI) / 180;
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    for (const cube of view.cubes) {
      if (cube.scale === 0) continue;
      const key = `${cube.across} ${cube.along} ${cube.height}`;
      let made = pieces.get(key);
      if (made === undefined) {
        made = modelPiece(cube);
        pieces.set(key, made);
        scene.add(made.piece);
      }
      const { piece, materials, local, planes } = made;
      piece.visible = true;
      piece.position.set(
        centre.x + cube.along * c - cube.across * s,
        cube.height,
        centre.y + cube.along * s + cube.across * c,
      );
      piece.rotation.y = -heading;
      piece.scale.setScalar(cube.scale);
      piece.updateMatrixWorld();
      local.forEach((plane, i) =>
        planes[i].copy(plane).applyMatrix4(piece.matrixWorld),
      );
      for (const material of materials) material.opacity = cube.opacity;
    }
  }

  return (maze, view, game) => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x !== width || size.y !== height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.fov = verticalFov(camera.aspect);
      camera.updateProjectionMatrix();
    }
    // The camera is placed first, as the plasma's halos turn to face it.
    const { camera: eye, target } = view;
    camera.position.set(eye.x, eye.height, eye.y);
    camera.lookAt(target.x, target.height, target.y);
    sky.position.copy(camera.position);
    placeGrid(eye);
    placeGuide(maze, eye, game);
    placeWalls(maze, eye);
    placeFigures(maze, eye, game);
    placeEffects(maze, eye, game);
    placeModel(maze, view);
    edges.material.color.setHex(wallEdgeColour(game?.current.skill));
    // Spec 3D-10, Look: see-through walls write no depth, so that the walls behind them show too;
    // the edges stay solid.
    const opacity = game?.wallOpacity ?? 1;
    if (wallSurface.transparent !== opacity < 1) {
      wallSurface.transparent = opacity < 1;
      wallSurface.depthWrite = opacity === 1;
      wallSurface.needsUpdate = true;
    }
    wallSurface.opacity = opacity;
    placeSeeThrough(game?.seeThrough ?? [], opacity);
    renderer.render(scene, camera);
  };
}
