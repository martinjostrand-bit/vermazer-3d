import { TICK_MS } from "./core/loop";
import { NO_INPUT } from "./core/state";
import { advanceWalk, newWalk, pageOptions } from "./page";
import { createRenderer } from "./render/scene";
import { cameraView } from "./render/view";

// Spec 4.3 and 3D-12 (interim behaviour): the page opens straight into the walk at A1, with the
// seed from `?seed=N` or its own, and runs it in a fixed-tick loop on `requestAnimationFrame`.
// There are no controls yet (WP 09).
const canvas = document.getElementById("game") as HTMLCanvasElement;
const draw = createRenderer(canvas);
const { seed } = pageOptions(
  location.search,
  Math.floor(Math.random() * 2 ** 32),
);

let state = newWalk(seed);
let previous = state;
let carriedMs = 0;
let lastTime: number | undefined;

function frame(time: number): void {
  const result = advanceWalk(
    state,
    NO_INPUT,
    carriedMs,
    time - (lastTime ?? time),
  );
  lastTime = time;
  previous = result.previous ?? previous;
  state = result.state;
  carriedMs = result.carriedMs;
  draw(state.maze, cameraView(previous, state, carriedMs / TICK_MS));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
