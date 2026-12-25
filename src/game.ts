import { levelSkill } from "./core/campaign";
import { TICK_MS } from "./core/loop";
import { generateMaze } from "./core/maze";
import { isSkill } from "./core/skill";
import { createGame, type GameState } from "./core/state";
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
  xrayHeld,
} from "./input/controls";
import { advanceGame, newXray, pageOptions, stepXray } from "./page";
import {
  burstParts,
  deathFrame,
  explosionParts,
  fadeSeeThrough,
  mazeratExplosionParts,
  nextDeathView,
  wallBlastParts,
  wallsBetween,
  type DeathView,
  type Fade,
} from "./render/effects";
import { newFaces, stepFaces } from "./render/faces";
import { flashAngle, flashBand, flashOpacity, hudText } from "./render/hud";
import { drawRadar, radarDots, radarSize } from "./render/radar";
import { createRenderer, type GameFrame } from "./render/scene";
import { cameraView, driftView } from "./render/view";
import { fadeWalls, xrayMeter } from "./render/xray";

// Spec 3D-5, 4.3 and 3D-12 (interim behaviour): the page opens on the splash screen, over the
// drift through the maze of seed 1. Enter or a click there starts a game at the skill level
// shown, and Space a campaign at A1, each with the seed from `?seed=N` or a new one of the
// page's own; the game runs in a fixed-tick loop on `requestAnimationFrame`, with the controls
// and pause of 3D-4, until it is won or over and the splash shows again. Pause belongs to the
// page loop, which runs no tick while paused (3).
const SENSITIVITY_KEY = "vermazer-3d.sensitivity";
const SKILL_KEY = "vermazer-3d.skill";
const DRIFT_MAZE = generateMaze(1);

const canvas = document.getElementById("game") as HTMLCanvasElement;
const splash = document.getElementById("splash") as HTMLElement;
const prompt = document.getElementById("prompt") as HTMLElement;
const shownSkill = document.getElementById("skill") as HTMLElement;
const shownVersion = document.getElementById("version") as HTMLElement;
const overlay = document.getElementById("paused") as HTMLElement;
const slider = document.getElementById("sensitivity") as HTMLInputElement;
const shown = document.getElementById("sensitivity-value") as HTMLElement;
const radarShown = document.getElementById("radar") as HTMLCanvasElement;
const meterShown = document.getElementById("xray") as HTMLElement;
const hudShown = document.getElementById("hud") as HTMLElement;
const flashShown = document.getElementById("flash") as HTMLElement;
const draw = createRenderer(canvas);

// The game played, or undefined while the splash screen shows, and its campaign level's number in
// a campaign.
let state: GameState | undefined;
let campaignLevel: number | undefined;
let previous: GameState | undefined;
let carriedMs = 0;
let lastTime: number | undefined;
// Spec 3D-6, Effects: the game's explosions, bursts, plasma, and death and respawn view with the
// walls it turns see-through.
let explosions: GameFrame["explosions"] = [];
let bursts: GameFrame["bursts"] = [];
let wallBlasts: GameFrame["wallBlasts"] = [];
let mazeratExplosions: GameFrame["mazeratExplosions"] = [];
let deathView: DeathView | undefined;
let seeThrough: Fade[] = [];
// Spec 3D-6, Blinking and mouth: the game's Mazerats' and ghosts' faces.
let faces = newFaces(0);
// Spec 3D-10: the game's X-ray and the wall surfaces' opacity.
let xray = newXray();
let wallOpacity = 1;
// Spec 3D-7, Death flash: the angle of the last death's flash and the frame time it began.
let flash: { angle: number; start: number } | undefined;
let splashTime: number | undefined;
let controls = newControls();
let paused = false;
let sensitivity = sensitivityFrom(readStored(SENSITIVITY_KEY));
// Spec 3, Title: the last skill level started, or A1 if none is stored or it is not one.
let skill = readStored(SKILL_KEY) ?? "";
if (!isSkill(skill)) skill = "A1";

// Spec 3D-4 and 3 (Title): if storage is not available, the sensitivity and the last skill
// level started work for the page's life.
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Kept for the page's life only.
  }
}

function showSensitivity(): void {
  slider.value = String(sensitivity);
  shown.textContent = sensitivity.toFixed(1);
}

function setSensitivity(value: number): void {
  sensitivity = value;
  showSensitivity();
  store(SENSITIVITY_KEY, String(value));
}

// Spec 3D-5: a game at the skill level `level`, with the seed from `?seed=N` or a new one. A game
// started at the skill level shown stores it as the last one started; a campaign's, at its level
// number `campaign`, does not (2.11).
function startGame(level: string, campaign?: number): void {
  if (campaign === undefined) store(SKILL_KEY, level);
  campaignLevel = campaign;
  const { seed } = pageOptions(
    location.search,
    Math.floor(Math.random() * 2 ** 32),
  );
  state = createGame(seed, level);
  // Spec 3D-6: the blinks are seeded once per game, apart from the game's PRNG.
  faces = newFaces(Math.floor(Math.random() * 2 ** 32));
  xray = newXray();
  wallOpacity = 1;
  seeThrough = [];
  flash = undefined;
  splash.hidden = true;
  radarShown.hidden = false;
  meterShown.hidden = false;
  hudShown.hidden = false;
  requestLock();
}

// Spec 3, Title: a letter A-Z, in either case, sets the skill level's letter, a digit 1-9 its
// digit; Enter starts a game at it and Space a campaign at A1. Other keys do nothing.
function splashKey(key: string): void {
  if (key === "Enter") startGame(skill);
  else if (key === " ") startGame(levelSkill(1), 1);
  else if (/^[a-z]$/i.test(key)) skill = key.toUpperCase() + skill[1];
  else if (/^[1-9]$/.test(key)) skill = skill[0] + key;
  shownSkill.textContent = skill;
}

// Spec 3.1, Blinking text: the prompt's opacity falls from 1 to 0.15 over 800 ms and rises back
// over 800 ms, `ms` after the splash showed.
function blink(ms: number): number {
  const phase = ms % 1600;
  return 1 - (0.85 * Math.min(phase, 1600 - phase)) / 800;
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
  if (state === undefined) {
    if (!event.repeat) splashKey(event.key);
  } else if (!event.repeat && event.key.toLowerCase() === "p") {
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
// A click (of the left button) on the splash, but not on its link, starts a game; one on the
// pause overlay, but not on its sensitivity setting, resumes; one on the game without the lock
// requests it again. Each after the button is held, so that it is ignored (3D-4).
window.addEventListener("mousedown", (event) => {
  controls = pressButton(controls, event.button);
  if (event.button !== 0) return;
  const target = event.target as Element;
  if (state === undefined) {
    if (!target.closest("a")) startGame(skill);
  } else if (paused) {
    if (!target.closest("label")) resume();
  } else if (document.pointerLockElement !== canvas) {
    requestLock();
  }
});
window.addEventListener("mouseup", (event) => {
  controls = releaseButton(controls, event.button);
});
window.addEventListener("mousemove", (event) => {
  if (
    state !== undefined &&
    !paused &&
    document.pointerLockElement === canvas
  ) {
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
  if (state !== undefined && !paused && document.pointerLockElement === null) {
    pause();
  }
});

function frame(time: number): void {
  if (state === undefined) {
    // Spec 3D-5: the splash's time starts at its first frame.
    splashTime ??= time;
    prompt.style.opacity = String(blink(time - splashTime));
    deathView = nextDeathView(
      deathView,
      undefined,
      undefined,
      time,
      Math.random,
    );
    draw(
      DRIFT_MAZE,
      deathFrame(deathView, driftView(DRIFT_MAZE, time - splashTime), time),
    );
  } else {
    playFrame(time, state);
  }
  requestAnimationFrame(frame);
}

function playFrame(time: number, current: GameState): void {
  const elapsedMs = time - (lastTime ?? time);
  lastTime = time;
  // No tick runs while paused. Each tick takes its own input, so the mouse turn goes to the
  // next tick only (3D-4).
  const result = advanceGame(
    current,
    () => {
      const next = tickInput(controls);
      controls = next.controls;
      return next.input;
    },
    carriedMs,
    paused ? 0 : elapsedMs,
  );
  previous = result.previous ?? previous ?? current;
  state = result.state;
  carriedMs = result.carriedMs;
  for (const after of result.states) faces = stepFaces(faces, after);
  // Spec 3D-10: one X-ray step for each tick that ran, so none while paused.
  const held = xrayHeld(controls);
  for (const play of result.inPlay) xray = stepXray(xray, held, play);
  wallOpacity = fadeWalls(wallOpacity, xray.on, elapsedMs);
  // Spec 3: an effect's time 0 is this frame's; the page finds destroyed nests by comparing the
  // nests before and after the frame's ticks.
  const after = state;
  explosions = [
    ...explosions.filter((e) => explosionParts(time - e.start) !== undefined),
    ...current.nests
      .filter((n) => !after.nests.some((m) => m.x === n.x && m.y === n.y))
      .map(({ x, y }) => ({ x, y, start: time })),
  ];
  bursts = [
    ...bursts.filter((b) => burstParts(time - b.start) !== undefined),
    ...result.bursts.map(({ x, y, dx, dy }) => ({ x, y, dx, dy, start: time })),
  ];
  wallBlasts = [
    ...wallBlasts.filter(
      (b) => wallBlastParts(time - b.start, b.dx, b.dy) !== undefined,
    ),
    ...result.wallContacts.map((c) => ({ ...c, start: time })),
  ];
  mazeratExplosions = [
    ...mazeratExplosions.filter(
      (e) => mazeratExplosionParts(time - e.start) !== undefined,
    ),
    ...result.mazeratsKilled.map(({ x, y }) => ({ x, y, start: time })),
  ];
  deathView = nextDeathView(deathView, current, state, time, Math.random);
  // Spec 3D-7: the angle at the tick of the frame's last death, not after a respawn in the frame.
  const angle = result.died && flashAngle(result.died);
  if (angle !== undefined) flash = { angle, start: time };
  const alpha = carriedMs / TICK_MS;
  const view = deathFrame(
    deathView,
    cameraView(previous, state, alpha, pendingTurn(controls)),
    time,
  );
  seeThrough = fadeSeeThrough(
    seeThrough,
    view.firstPerson ? [] : wallsBetween(state.maze, view.camera, view.model),
    elapsedMs,
  );
  draw(state.maze, view, {
    previous,
    current: state,
    alpha,
    ms: time,
    explosions,
    bursts,
    wallBlasts,
    mazeratExplosions,
    xray: xray.on,
    wallOpacity,
    seeThrough,
    faces,
  });
  // Spec 3D-9: out of play, the core keeps the Vermazer where it died, so the radar stays there.
  const { diameter } = radarSize(window.innerHeight);
  const { x, y, heading } = state.vermazer;
  drawRadar(
    radarShown,
    radarDots(state, { x: x + 2, y: y + 2 }, heading, diameter),
    diameter,
  );
  showMeter(diameter);
  hudShown.textContent = hudText(state, campaignLevel);
  showFlash(time);
  if (state.cleared || state.gameOver) showSplash();
}

// Spec 3D-10, Meter: the X-ray energy under the radar, as wide as it.
function showMeter(diameter: number): void {
  const { width, height, filled, fill, background, border } = xrayMeter(
    xray.energy,
    diameter,
  );
  meterShown.style.width = `${width}px`;
  meterShown.style.height = `${height}px`;
  meterShown.style.border = `1px solid ${border}`;
  meterShown.style.background = `linear-gradient(to right, ${fill} ${filled}px, ${background} ${filled}px) border-box`;
  meterShown.setAttribute("aria-valuenow", String(xray.energy));
}

// Spec 3D-7, Death flash: the band along the screen's edge while it fades.
function showFlash(time: number): void {
  const opacity = flash === undefined ? 0 : flashOpacity(time - flash.start);
  flashShown.hidden = opacity === 0;
  if (flash === undefined || opacity === 0) return;
  const band = flashBand(flash.angle, window.innerWidth, window.innerHeight);
  flashShown.style.left = `${band.x}px`;
  flashShown.style.top = `${band.y}px`;
  flashShown.style.width = `${band.width}px`;
  flashShown.style.height = `${band.height}px`;
  flashShown.style.opacity = String(opacity);
}

// Spec 3D-12 (until WP 17): a game that is won or over returns to the splash, which shows the last
// skill level shown, with its time from 0 again (3.1). The page exits the lock, which does not
// pause (3D-4).
function showSplash(): void {
  state = undefined;
  previous = undefined;
  carriedMs = 0;
  lastTime = undefined;
  splashTime = undefined;
  explosions = [];
  bursts = [];
  wallBlasts = [];
  mazeratExplosions = [];
  seeThrough = [];
  flash = undefined;
  splash.hidden = false;
  radarShown.hidden = true;
  meterShown.hidden = true;
  hudShown.hidden = true;
  flashShown.hidden = true;
  document.exitPointerLock?.();
}

showSensitivity();
shownSkill.textContent = skill;
shownVersion.textContent = `v${__APP_VERSION__}`;
// The splash shows only now that its keys and clicks have listeners, so none is lost.
splash.hidden = false;
requestAnimationFrame(frame);
