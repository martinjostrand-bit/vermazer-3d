import {
  CAMPAIGN_LEVELS,
  campaignTotals,
  levelSkill,
  levelStats,
  type LevelStats,
} from "./core/campaign";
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
import {
  crosshairShown,
  flashAngle,
  flashBand,
  flashOpacity,
  hudText,
} from "./render/hud";
import { drawRadar, radarDots, radarSize } from "./render/radar";
import { createRenderer, type GameFrame } from "./render/scene";
import { cameraView, driftView } from "./render/view";
import { fadeWalls, xrayMeter } from "./render/xray";
import {
  bestFrom,
  celebrationText,
  levelText,
  panelLines,
  rowOpacity,
  screenKey,
  type StatisticsText,
} from "./screens";
import { frameSounds, MUTED, mutedFrom, pageSounds } from "./sound";

// Spec 3D-5 and 4.3: the page opens on the splash screen, over the drift through the maze of seed
// 1. Enter or a click there starts a game at the skill level shown, and Space a campaign at A1,
// each with the seed from `?seed=N` or a new one of the page's own; the game runs in a fixed-tick
// loop on `requestAnimationFrame`, with the controls and pause of 3D-4, until it is won or over
// and its panel shows, or in a campaign the level or celebration screen. Pause belongs to the
// page loop, which runs no tick while paused (3).
const SENSITIVITY_KEY = "vermazer-3d.sensitivity";
const SKILL_KEY = "vermazer-3d.skill";
// Spec 3, High score: followed by the skill level, or by "campaign" for the best campaign score.
const BEST_KEY = "vermazer-3d.best.";
const MUTE_KEY = "vermazer-3d.mute";
// Spec 2.11: how long a cleared campaign level stays drawn.
const CLEARED_MS = 600;
const DRIFT_MAZE = generateMaze(1);

const canvas = document.getElementById("game") as HTMLCanvasElement;
const splash = document.getElementById("splash") as HTMLElement;
const shownSkill = document.getElementById("skill") as HTMLElement;
const shownBest = document.getElementById("best") as HTMLElement;
const shownCampaignBest = document.getElementById(
  "campaign-best",
) as HTMLElement;
const shownVersion = document.getElementById("version") as HTMLElement;
const overlay = document.getElementById("paused") as HTMLElement;
const panelShown = document.getElementById("panel") as HTMLElement;
const levelShown = document.getElementById("level") as HTMLElement;
const celebrationShown = document.getElementById("celebration") as HTMLElement;
const slider = document.getElementById("sensitivity") as HTMLInputElement;
const shown = document.getElementById("sensitivity-value") as HTMLElement;
const radarShown = document.getElementById("radar") as HTMLCanvasElement;
const meterShown = document.getElementById("xray") as HTMLElement;
const hudShown = document.getElementById("hud") as HTMLElement;
const flashShown = document.getElementById("flash") as HTMLElement;
const crosshair = document.getElementById("crosshair") as HTMLElement;
const draw = createRenderer(canvas);

// The screen shown (3D-5); "play" also while paused and in the 600 ms after a campaign level's
// clear.
type Screen = "splash" | "play" | "panel" | "level" | "celebration";
let screen: Screen = "splash";
// The frame time of the first frame of a screen over the drift, and the time since then.
let screenStart: number | undefined;
let screenMs = 0;
// Spec 3.4, Intro: the level or celebration screen's rows, which fade in.
let rows: HTMLElement[] = [];
// The game played, or undefined on the splash screen, and as it started, and its campaign
// level's number in a campaign, with the statistics of the campaign's levels cleared so far.
let state: GameState | undefined;
let started: GameState | undefined;
let campaignLevel: number | undefined;
let levelsCleared: LevelStats[] = [];
// Spec 2.11: the frame time of the first frame drawn after a campaign level's clear.
let clearedAt: number | undefined;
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
let controls = newControls();
let paused = false;
let sensitivity = sensitivityFrom(readStored(SENSITIVITY_KEY));
// Spec 3, Title: the last skill level started, or A1 if none is stored or it is not one.
let skill = readStored(SKILL_KEY) ?? "";
if (!isSkill(skill)) skill = "A1";
let muted = mutedFrom(readStored(MUTE_KEY));
const sounds = pageSounds(muted);

// Spec 3D-4, 3 (Title) and 3.2 (Mute): if storage is not available, the sensitivity, the last
// skill level started and mute work for the page's life.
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

// Spec 3.2, Mute.
function toggleMute(): void {
  muted = !muted;
  sounds.mute(muted);
  store(MUTE_KEY, muted ? MUTED : "unmuted");
}

function readBest(name: string): number {
  return bestFrom(readStored(BEST_KEY + name));
}

// Spec 3, High score: stores `score` if it is strictly higher than the best, and gives the best
// stored before it.
function storeBest(name: string, score: number): number {
  const best = readBest(name);
  if (score > best) store(BEST_KEY + name, String(score));
  return best;
}

// Spec 3D-5: shows the screen `next`, with its time from 0 (3.1, 3.4).
function show(next: Screen): void {
  screen = next;
  screenStart = undefined;
  screenMs = 0;
  splash.hidden = next !== "splash";
  panelShown.hidden = next !== "panel";
  levelShown.hidden = next !== "level";
  celebrationShown.hidden = next !== "celebration";
  const drawn = gameDrawn();
  radarShown.hidden = !drawn;
  meterShown.hidden = !drawn;
  hudShown.hidden = !drawn;
  if (!drawn) {
    flashShown.hidden = true;
    crosshair.hidden = true;
  }
}

// Whether the screen shown is over the game, not over the drift.
function gameDrawn(): boolean {
  return screen === "play" || screen === "panel";
}

// Whether a game is being played: not paused, won or over.
function playing(): boolean {
  return screen === "play" && !paused && !state?.cleared;
}

// Spec 3, design principle 6: a new game, or leaving one, drops the earlier one's effects, and the
// mouse turn it had not yet given to a tick (3D-4), so that the next one starts at its own heading.
function dropGame(): void {
  controls = { ...controls, turn: 0 };
  state = undefined;
  previous = undefined;
  carriedMs = 0;
  lastTime = undefined;
  clearedAt = undefined;
  explosions = [];
  bursts = [];
  wallBlasts = [];
  mazeratExplosions = [];
  seeThrough = [];
  flash = undefined;
}

// Spec 3D-5: a game at the skill level `level`, with the seed from `?seed=N` or a new one. A game
// started at the skill level shown stores it as the last one started; a campaign's, at its level
// number `campaign` and starting at the campaign score `score`, does not (2.11).
function startGame(level: string, campaign?: number, score = 0): void {
  if (campaign === undefined) store(SKILL_KEY, level);
  dropGame();
  campaignLevel = campaign;
  const { seed, won } = pageOptions(
    location.search,
    Math.floor(Math.random() * 2 ** 32),
  );
  const game = createGame(seed, level, score);
  state = won ? { ...game, nests: [] } : game;
  started = state;
  // Spec 3D-6: the blinks are seeded once per game, apart from the game's PRNG.
  faces = newFaces(Math.floor(Math.random() * 2 ** 32));
  xray = newXray();
  wallOpacity = 1;
  show("play");
  requestLock();
}

function startCampaign(): void {
  levelsCleared = [];
  startGame(levelSkill(1), 1);
}

// Spec 3, Title: a letter A-Z, in either case, sets the skill level's letter, a digit 1-9 its
// digit; Enter starts a game at it and Space a campaign at A1. Other keys do nothing.
function splashKey(key: string): void {
  if (key === "Enter") startGame(skill);
  else if (key === " ") startCampaign();
  else if (/^[a-z]$/i.test(key)) skill = key.toUpperCase() + skill[1];
  else if (/^[1-9]$/.test(key)) skill = skill[0] + key;
  showSkill();
}

function showSkill(): void {
  shownSkill.textContent = skill;
  shownBest.textContent = String(readBest(skill));
}

// Spec 3D-5: the panel's and the level and celebration screens' keys (2.8, 3.4).
function endKey(on: "panel" | "level" | "celebration", key: string): void {
  const action = screenKey(on, key, screenMs);
  if (action === "splash") leaveGame();
  if (action !== "play") return;
  if (campaignLevel === undefined) startGame(skill);
  else if (on === "panel") startCampaign();
  else {
    const next = campaignLevel + 1;
    startGame(levelSkill(next), next, state?.score);
  }
}

// Spec 3.1, Blinking text: a prompt's opacity falls from 1 to 0.15 over 800 ms and rises back
// over 800 ms, `ms` after its screen showed.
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

// Spec 3D-5, Paused overlay: Q goes to the splash.
function quit(): void {
  paused = false;
  overlay.hidden = true;
  leaveGame();
}

window.addEventListener("keydown", (event) => {
  controls = pressKey(controls, event.key);
  const key = event.key.toLowerCase();
  if (!event.repeat) {
    void sounds.press();
    if (key === "m" && screen !== "splash") toggleMute();
  }
  if (screen === "splash") {
    if (!event.repeat) splashKey(event.key);
  } else if (screen !== "play") {
    if (!event.repeat) endKey(screen, event.key);
  } else if (!event.repeat && key === "p") {
    if (paused) resume();
    else if (playing()) pause();
  } else if (!event.repeat && key === "q") {
    if (paused) quit();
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
  void sounds.press();
  if (event.button !== 0) return;
  const target = event.target as Element;
  if (screen === "splash") {
    if (!target.closest("a")) startGame(skill);
  } else if (paused) {
    if (!target.closest("label")) resume();
  } else if (playing() && document.pointerLockElement !== canvas) {
    requestLock();
  }
});
window.addEventListener("mouseup", (event) => {
  controls = releaseButton(controls, event.button);
});
window.addEventListener("mousemove", (event) => {
  if (playing() && document.pointerLockElement === canvas) {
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

// Spec 3D-4: losing the lock while a game is played pauses it. A lock granted only once the game
// is paused or has ended is given back, as it would take Esc from the page.
document.addEventListener("pointerlockchange", () => {
  const lost = document.pointerLockElement === null;
  if (playing() && lost) pause();
  else if (!playing() && !lost) document.exitPointerLock();
});

function frame(time: number): void {
  if (clearedAt !== undefined && time - clearedAt >= CLEARED_MS) showCleared();
  if (state === undefined || !gameDrawn()) {
    // Spec 3D-5, 3.1 and 3.4: a screen's time starts at its first frame.
    screenStart ??= time;
    screenMs = time - screenStart;
    showFades();
    deathView = nextDeathView(
      deathView,
      undefined,
      undefined,
      time,
      Math.random,
    );
    draw(
      DRIFT_MAZE,
      deathFrame(deathView, driftView(DRIFT_MAZE, screenMs), time),
    );
  } else {
    playFrame(time, state);
  }
  requestAnimationFrame(frame);
}

function playFrame(time: number, current: GameState): void {
  const elapsedMs = time - (lastTime ?? time);
  lastTime = time;
  // No tick runs while paused or once the game has ended, when it stays drawn as it was (2.11).
  // Each tick takes its own input, so the mouse turn goes to the next tick only (3D-4).
  const result = advanceGame(
    current,
    () => {
      const next = tickInput(controls);
      controls = next.controls;
      return next.input;
    },
    carriedMs,
    playing() ? elapsedMs : 0,
  );
  previous = result.previous ?? previous ?? current;
  state = result.state;
  carriedMs = result.carriedMs;
  // Spec 3D-8: the listener faces the Vermazer's heading, not the camera's, also when it is out of
  // play.
  sounds.play(frameSounds(current, result.states), state.vermazer.heading);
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
  crosshair.hidden = !crosshairShown(state, paused, view.firstPerson);
  if (screen !== "play") return;
  if (state.gameOver || (state.cleared && campaignLevel === undefined)) {
    showPanel(state);
  } else if (state.cleared && clearedAt === undefined) {
    clearedAt = time;
    document.exitPointerLock?.();
  }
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

function textElement(tag: string, text: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

// The lines of a screen, the first as its heading.
function lineElements(lines: string[]): HTMLElement[] {
  return lines.map((line, i) => textElement(i === 0 ? "h1" : "p", line));
}

// Spec 3D-5, Won and game-over panels: over the game `game`, whose score is stored if it is a new
// best (3, High score). The page exits the lock, which does not pause (3D-4).
function showPanel(game: GameState): void {
  const best = storeBest(
    campaignLevel === undefined ? game.skill : "campaign",
    game.score,
  );
  panelShown.replaceChildren(
    ...lineElements(panelLines(game, best, campaignLevel)),
  );
  show("panel");
  document.exitPointerLock?.();
}

// Spec 2.11 and 3.4: the level screen after a campaign level's clear, or after the last level the
// celebration screen, which stores a new best campaign score.
function showCleared(): void {
  clearedAt = undefined;
  if (!state || !started || campaignLevel === undefined) return;
  const stats = levelStats(started, state);
  levelsCleared.push(stats);
  if (campaignLevel < CAMPAIGN_LEVELS) {
    showStatistics("level", levelText(campaignLevel, stats, state.score));
  } else {
    const best = storeBest("campaign", state.score);
    const text = celebrationText(campaignTotals(levelsCleared), best);
    showStatistics("celebration", text, text.newBest);
  }
}

// Spec 3.4: the level or celebration screen, with its lines, statistic rows, "New best!" when
// `newBest`, and prompt.
function showStatistics(
  next: "level" | "celebration",
  text: StatisticsText,
  newBest = false,
): void {
  rows = text.rows.map(([label, value]) => {
    const row = document.createElement("div");
    row.append(textElement("dt", label), textElement("dd", value));
    return row;
  });
  const list = document.createElement("dl");
  list.append(...rows);
  const prompt = textElement("p", "PRESS SPACE TO CONTINUE");
  prompt.className = "prompt";
  const lines = [...lineElements(text.headings), list];
  if (newBest) {
    const best = textElement("p", "New best!");
    best.className = "best";
    rows.push(best);
    lines.push(best);
  }
  const shownScreen = next === "level" ? levelShown : celebrationShown;
  shownScreen.replaceChildren(...lines, prompt);
  show(next);
}

// Spec 3.1 and 3.4: the blinking prompt and the rows fading in, at the screen's time.
function showFades(): void {
  for (const prompt of document.querySelectorAll<HTMLElement>(".prompt")) {
    prompt.style.opacity = String(blink(screenMs));
  }
  if (screen !== "level" && screen !== "celebration") return;
  for (const [k, row] of rows.entries()) {
    row.style.opacity = String(rowOpacity(screen, k, screenMs));
  }
}

// Spec 3D-5: leaves the game, or a campaign, for the splash, which shows the last skill level
// shown. A campaign left keeps its score if it is a new best (2.11).
function leaveGame(): void {
  if (state && campaignLevel !== undefined) storeBest("campaign", state.score);
  dropGame();
  showSplash();
}

function showSplash(): void {
  showSkill();
  shownCampaignBest.textContent = String(readBest("campaign"));
  show("splash");
}

showSensitivity();
shownVersion.textContent = `v${__APP_VERSION__}`;
// The splash shows only now that its keys and clicks have listeners, so none is lost.
showSplash();
requestAnimationFrame(frame);
