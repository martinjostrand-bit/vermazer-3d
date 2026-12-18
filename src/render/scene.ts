import * as THREE from "three";
import type { Grid, Point } from "../core/grid";
import type { GameState } from "../core/state";
import {
  ghostModel,
  mazeratModel,
  mazeratShotModel,
  nestModel,
  vermazerShotModel,
} from "./models";
import { figuresView, verticalFov, wallsNear, type CameraView } from "./view";

// Spec 3D-6: the palette's colours for the world.
const BACKGROUND = 0x05070d;
const FLOOR = 0x0b0e17;
const WALL = 0x3d6ee8;
const WALL_EDGE = 0x3a5bd9;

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

// A game's frame: its figures as drawn `alpha` of a tick after the tick that made `current`,
// `previous` being the state one tick before it (3D-6, Motion), at frame time `ms`.
export interface GameFrame {
  readonly previous: GameState;
  readonly current: GameState;
  readonly alpha: number;
  readonly ms: number;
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
  const blocks = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, WALL_HEIGHT, 1),
    new THREE.MeshLambertMaterial({
      color: WALL,
      flatShading: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
    MOST_WALLS,
  );
  blocks.frustumCulled = false;
  scene.add(blocks);
  const edges = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: WALL_EDGE }),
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
      const x = at.x + maze.width * Math.round((view.x - at.x) / maze.width);
      const z = at.y + maze.height * Math.round((view.y - at.y) / maze.height);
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
    const { previous, current, alpha, ms } = game;
    const drawn = figuresView(previous, current, alpha);
    const lit = Math.floor(ms / FLASH_MS) % 2 === 0;
    for (const { x, y, hits } of current.nests) {
      const stage = Math.floor(hits / 5);
      const nest = place(`nest ${stage}`, () => nestModel(hits), { x, y });
      const core = nest?.getObjectByName("core");
      if (core) core.visible = lit;
    }
    current.mazerats.forEach(({ dx, dy }, i) => {
      place(
        `mazerat ${dx} ${dy}`,
        () => mazeratModel(dx, dy),
        drawn.mazerats[i],
      );
    });
    current.ghosts.forEach(({ dx, dy }, i) => {
      place(`ghost ${dx} ${dy}`, () => ghostModel(dx, dy), drawn.ghosts[i]);
    });
    current.mazeratShots.forEach(({ dx, dy }, i) => {
      place(
        `mazerat shot ${dx} ${dy}`,
        () => mazeratShotModel(dx, dy),
        drawn.mazeratShots[i],
      );
    });
    // The star is upright, and turned to face the camera, so that it is never seen edge on.
    const facing = Math.PI / 2 - (view.heading * Math.PI) / 180;
    current.shots.forEach(({ number = 1 }, i) => {
      const shape = number % 2;
      const shot = place(
        `shot ${shape}`,
        () => vermazerShotModel(number),
        drawn.shots[i],
      );
      if (shot && shape === 1) shot.children[0].rotation.y = facing;
    });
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
    placeWalls(maze, view);
    placeFigures(maze, view, game);
    const heading = (view.heading * Math.PI) / 180;
    camera.position.set(view.x, view.height, view.y);
    camera.lookAt(
      view.x + Math.cos(heading),
      view.height,
      view.y + Math.sin(heading),
    );
    renderer.render(scene, camera);
  };
}
