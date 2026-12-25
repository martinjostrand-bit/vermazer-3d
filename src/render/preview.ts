import * as THREE from "three";
import {
  ghostModel,
  mazeratModel,
  mazeratShotModel,
  nestModel,
  vermazerModel,
  vermazerShotModel,
} from "./models";

// Spec 3D-11, Previews: `?preview=models` shows each model of 3D-6 side by side, turning
// slowly, with its name under it as the page's text.
const MODELS: readonly [name: string, make: () => THREE.Object3D][] = [
  ["Mazerat up", () => mazeratModel(0, -1)],
  ["Mazerat up-right", () => mazeratModel(1, -1)],
  ["Mazerat right", () => mazeratModel(1, 0)],
  ["Mazerat down-right", () => mazeratModel(1, 1)],
  ["Mazerat down", () => mazeratModel(0, 1)],
  ["Mazerat down-left", () => mazeratModel(-1, 1)],
  ["Mazerat left", () => mazeratModel(-1, 0)],
  ["Mazerat up-left", () => mazeratModel(-1, -1)],
  ["ghost", () => ghostModel(1, 0)],
  ["nest, 0–4 hits", () => nestModel(0)],
  ["nest, 5–9 hits", () => nestModel(5)],
  ["nest, 10–14 hits", () => nestModel(10)],
  ["nest, 15–19 hits", () => nestModel(15)],
  ["Vermazer's shot, spiked sphere", () => vermazerShotModel(1)],
  ["Vermazer's shot, sphere", () => vermazerShotModel(2)],
  ["Mazerat's shot", () => mazeratShotModel(1, 0)],
  ["Vermazer", () => vermazerModel(0)],
];

// Spec 3D-11, Previews, and 3D-6 (Blinking and mouth): the models `?preview=models` shows, in its
// order, each with its name, with their eyes open and their mouths shut.
export function previewModels(): [name: string, model: THREE.Object3D][] {
  return MODELS.map(([name, make]) => [name, make()]);
}

// The models are in 2 rows of 9 slots, each slot 7 cells wide, and seen from the front, tilted
// toward the camera so that their tops show; they turn at 0.5 radians per second.
const COLUMNS = 9;
const SLOT = 7;
const TILT = 0.4;
const TURN = 0.5 / 1000;

// Draws the models on `canvas` and writes their names into the list `names`, whose items are
// laid out over the canvas in the same rows and columns.
export function showModels(
  canvas: HTMLCanvasElement,
  names: HTMLElement,
): void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  const camera = new THREE.OrthographicCamera();
  camera.position.z = 50;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070d);
  scene.add(new THREE.AmbientLight(0xffffff, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  // Each model turns about its centre, in a slot tilted toward the camera.
  const slots = previewModels().map(([name, model]) => {
    const item = document.createElement("li");
    item.textContent = name;
    names.append(item);
    model.position.sub(
      new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3()),
    );
    const turning = new THREE.Group().add(model);
    const slot = new THREE.Group().add(turning);
    slot.rotation.x = TILT;
    scene.add(slot);
    return { slot, turning };
  });
  names.hidden = false;

  const frame = (ms: number): void => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    renderer.setSize(width, height, false);
    // The camera's view is the columns of slots wide, and the rows share its height.
    const rowHeight = (COLUMNS * SLOT * height) / width / 2;
    camera.left = 0;
    camera.right = COLUMNS * SLOT;
    camera.top = 0;
    camera.bottom = -2 * rowHeight;
    camera.updateProjectionMatrix();
    slots.forEach(({ slot, turning }, i) => {
      slot.position.set(
        ((i % COLUMNS) + 0.5) * SLOT,
        -(Math.floor(i / COLUMNS) + 0.5) * rowHeight,
        0,
      );
      turning.rotation.y = ms * TURN;
    });
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
