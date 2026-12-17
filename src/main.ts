import { TICK_MS } from "./core/loop";
import {
  ignoreHeld,
  moveMouse,
  newControls,
  pendingTurn,
  pressButton,
  pressKey,
  releaseButton,
  releaseKey,
  sensitivityFrom,
  stepSensitivity,
  tickInput,
} from "./input/controls";
import { advanceWalk, newWalk, pageOptions } from "./page";
import { createRenderer } from "./render/scene";
import { cameraView } from "./render/view";

// Spec 4.3 and 3D-12 (interim behaviour): the page opens straight into the walk at A1, with the
// seed from `?seed=N` or its own, and runs it in a fixed-tick loop on `requestAnimationFrame`,
// with the controls and pause of 3D-4. Pause belongs to the page loop, which runs no tick while
// paused (3).
const SENSITIVITY_KEY = "vermazer-3d.sensitivity";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const overlay = document.getElementById("paused") as HTMLElement;
const slider = document.getElementById("sensitivity") as HTMLInputElement;
const shown = document.getElementById("sensitivity-value") as HTMLElement;
const draw = createRenderer(canvas);
const { seed } = pageOptions(
  location.search,
  Math.floor(Math.random() * 2 ** 32),
);

let state = newWalk(seed);
let previous = state;
let carriedMs = 0;
let lastTime: number | undefined;
let controls = newControls();
let paused = false;
let sensitivity = sensitivityFrom(readStored());

// Spec 3D-4, Sensitivity: if storage is not available, the setting works for the page's life.
function readStored(): string | null {
  try {
    return localStorage.getItem(SENSITIVITY_KEY);
  } catch {
    return null;
  }
}

function showSensitivity(): void {
  slider.value = String(sensitivity);
  shown.textContent = sensitivity.toFixed(1);
}

function setSensitivity(value: number): void {
  sensitivity = value;
  showSensitivity();
  try {
    localStorage.setItem(SENSITIVITY_KEY, String(value));
  } catch {
    // Kept for the page's life only.
  }
}

// Spec 3D-4, Pointer lock and Held inputs. Browsers refuse the lock without a user gesture,
// some by a rejected promise and some by returning nothing, and some do not support it; either
// way the game plays on.
function requestLock(): void {
  controls = ignoreHeld(controls);
  Promise.resolve(canvas.requestPointerLock?.()).catch(() => undefined);
}

function pause(): void {
  paused = true;
  overlay.hidden = false;
  document.exitPointerLock?.();
}

function resume(): void {
  paused = false;
  overlay.hidden = true;
  requestLock();
}

window.addEventListener("keydown", (event) => {
  controls = pressKey(controls, event.key);
  if (!event.repeat && event.key.toLowerCase() === "p") {
    if (paused) resume();
    else pause();
  } else if (paused && event.key === "ArrowRight") {
    event.preventDefault();
    setSensitivity(stepSensitivity(sensitivity, 1));
  } else if (paused && event.key === "ArrowLeft") {
    event.preventDefault();
    setSensitivity(stepSensitivity(sensitivity, -1));
  }
});
window.addEventListener("keyup", (event) => {
  controls = releaseKey(controls, event.key);
});
// A click (of the left button) on the overlay, but not on its sensitivity setting, resumes;
// one on the game without the lock requests it again. Both after the button is held, so that it
// is ignored (3D-4).
window.addEventListener("mousedown", (event) => {
  controls = pressButton(controls, event.button);
  if (event.button !== 0) return;
  if (paused) {
    if (!(event.target as Element).closest("label")) resume();
  } else if (document.pointerLockElement !== canvas) {
    requestLock();
  }
});
window.addEventListener("mouseup", (event) => {
  controls = releaseButton(controls, event.button);
});
window.addEventListener("mousemove", (event) => {
  if (!paused && document.pointerLockElement === canvas) {
    controls = moveMouse(controls, event.movementX, sensitivity);
  }
});
window.addEventListener("contextmenu", (event) => event.preventDefault());
// Keys and buttons released while the window has no focus send no release, so none is taken
// as held once it is back.
window.addEventListener("blur", () => {
  controls = newControls();
});

slider.addEventListener("input", () => {
  setSensitivity(sensitivityFrom(slider.value));
});

// Spec 3D-4: losing the lock while a game is played pauses it.
document.addEventListener("pointerlockchange", () => {
  if (!paused && document.pointerLockElement === null) pause();
});

function frame(time: number): void {
  const elapsedMs = time - (lastTime ?? time);
  lastTime = time;
  // No tick runs while paused. Each tick takes its own input, so the mouse turn goes to the
  // next tick only (3D-4).
  const result = advanceWalk(
    state,
    () => {
      const next = tickInput(controls);
      controls = next.controls;
      return next.input;
    },
    carriedMs,
    paused ? 0 : elapsedMs,
  );
  previous = result.previous ?? previous;
  state = result.state;
  carriedMs = result.carriedMs;
  draw(
    state.maze,
    cameraView(previous, state, carriedMs / TICK_MS, pendingTurn(controls)),
  );
  requestAnimationFrame(frame);
}

showSensitivity();
requestLock();
requestAnimationFrame(frame);
