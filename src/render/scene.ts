import * as THREE from "three";
import type { Grid, Point } from "../core/grid";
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
  type Drop,
  type Ring,
} from "./effects";
import {
  ghostModel,
  mazeratModel,
  mazeratShotModel,
  nestModel,
  vermazerShotModel,
} from "./models";
import { figuresView, verticalFov, wallsNear, type CameraView } from "./view";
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
// (3D-6, Effects), whether X-ray is on and the wall surfaces' opacity (3D-10).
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
}

// Spec 3D-6, Wrap-around: `at` in the copy of the maze nearest the camera.
function nearest(maze: Grid, view: CameraView, at: Point): Point {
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

// Frees the GPU memory of an effect's parts, which are made again each frame.
function dispose(object: THREE.Object3D): void {
  object.traverse((part) => {
    if (part instanceof THREE.Mesh) {
      (part.geometry as THREE.BufferGeometry).dispose();
      (part.material as THREE.Material).dispose();
    }
  });
}

// Spec 3D-6 and 3D-11: draws the maze in first person with Three.js on WebGL, on `canvas`, and
// a game's figures when given one. Map cells (x, y) are world (x, z), with y up, so the map seen
// from above is not mirrored. Returns the function that draws a frame.
export function createRenderer(
  canvas: HTMLCanvasElement,
): (maze: Grid, view: CameraView, game?: GameFrame) => void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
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

  // Pushed back a little, so that the edge lines are not hidden by the faces they lie on.
  const wallSurface = new THREE.MeshLambertMaterial({
    color: WALL,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const blocks = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, WALL_HEIGHT, 1),
    wallSurface,
    MOST_WALLS,
  );
  blocks.frustumCulled = false;
  scene.add(blocks);
  const edges = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial(),
  );
  scene.add(edges);

  // The walls are placed again when the camera enters another cell or the maze changes.
  let placedFor = "";
  let placedMaze: Grid | undefined;
  function placeWalls(maze: Grid, view: CameraView): void {
    const cell = `${Math.floor(view.x)},${Math.floor(view.y)}`;
    if (cell === placedFor && maze === placedMaze) return;
    placedFor = cell;
    placedMaze = maze;
    const walls = wallsNear(maze, view);
    const matrix = new THREE.Matrix4();
    const points = new Float32Array(walls.length * EDGES.length);
    walls.forEach(({ x, y }, i) => {
      matrix.makeTranslation(x + 0.5, WALL_HEIGHT / 2, y + 0.5);
      blocks.setMatrixAt(i, matrix);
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

  // The figures' models, kept by kind and used again from frame to frame; those not used in a
  // frame are hidden.
  const models = new Map<string, THREE.Object3D[]>();
  function placeFigures(maze: Grid, view: CameraView, game?: GameFrame): void {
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
    current.mazerats.forEach(({ dx, dy }, i) => {
      figure(
        `mazerat ${dx} ${dy}`,
        () => mazeratModel(dx, dy),
        drawn.mazerats[i],
      );
    });
    current.ghosts.forEach(({ dx, dy }, i) => {
      figure(`ghost ${dx} ${dy}`, () => ghostModel(dx, dy), drawn.ghosts[i]);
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
  function placeEffects(maze: Grid, view: CameraView, game?: GameFrame): void {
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
    const heading = (view.heading * Math.PI) / 180;
    camera.position.set(view.x, view.height, view.y);
    camera.lookAt(
      view.x + Math.cos(heading),
      view.height,
      view.y + Math.sin(heading),
    );
    placeWalls(maze, view);
    placeFigures(maze, view, game);
    placeEffects(maze, view, game);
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
    renderer.render(scene, camera);
  };
}
