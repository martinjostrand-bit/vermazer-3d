import type { InputState } from "../core/state";

// Spec 3D-4: 3 degrees per tick from the arrow keys, and 0.1 degrees per pixel of mouse movement
// at sensitivity 1.
const KEY_TURN = 3;
const MOUSE_TURN = 0.1;

// Spec 3D-4, Sensitivity: from 0.2 to 3.0 in steps of 0.1, kept as whole tenths so that every
// value is exactly k / 10.
const MIN_TENTHS = 2;
const MAX_TENTHS = 30;
const DEFAULT_SENSITIVITY = 1;

// Spec 3D-4: the keys and mouse buttons held, the ones of those that do nothing until released
// (Held inputs), and the mouse turn in degrees not yet given to a tick. Keys are kept by
// `KeyboardEvent.key`, letters in lower case; mouse buttons as "button 0", "button 1" and so on.
export interface Controls {
  readonly held: readonly string[];
  readonly ignored: readonly string[];
  readonly turn: number;
}

export function newControls(): Controls {
  return { held: [], ignored: [], turn: 0 };
}

// Letter keys work in either case (3D-4).
function keyName(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

function buttonName(button: number): string {
  return `button ${button}`;
}

// A press of a key already held is its auto-repeat, and changes nothing.
function press(controls: Controls, name: string): Controls {
  if (controls.held.includes(name)) return controls;
  return { ...controls, held: [...controls.held, name] };
}

function release(controls: Controls, name: string): Controls {
  return {
    ...controls,
    held: controls.held.filter((held) => held !== name),
    ignored: controls.ignored.filter((ignored) => ignored !== name),
  };
}

export function pressKey(controls: Controls, key: string): Controls {
  return press(controls, keyName(key));
}

export function releaseKey(controls: Controls, key: string): Controls {
  return release(controls, keyName(key));
}

export function pressButton(controls: Controls, button: number): Controls {
  return press(controls, buttonName(button));
}

export function releaseButton(controls: Controls, button: number): Controls {
  return release(controls, buttonName(button));
}

// Spec 3D-4, Mouse turning: `dx` pixels of horizontal movement, at `sensitivity`, added to the
// turn not yet given to a tick.
export function moveMouse(
  controls: Controls,
  dx: number,
  sensitivity: number,
): Controls {
  return { ...controls, turn: controls.turn + dx * MOUSE_TURN * sensitivity };
}

export function pendingTurn(controls: Controls): number {
  return controls.turn;
}

// Spec 3D-4, Held inputs: everything held now does nothing until it is released.
export function ignoreHeld(controls: Controls): Controls {
  return { ...controls, ignored: controls.held };
}

// Spec 3D-4, Held inputs: whether any of `names` is held and not ignored, as 1 or 0.
function holding(controls: Controls, names: readonly string[]): 0 | 1 {
  return names.some(
    (name) => controls.held.includes(name) && !controls.ignored.includes(name),
  )
    ? 1
    : 0;
}

// Spec 3D-3 and 3D-4: the core's input for the next tick, from the keys and buttons held and not
// ignored, with the mouse turn so far, which the tick takes.
export function tickInput(controls: Controls): {
  input: InputState;
  controls: Controls;
} {
  const holds = (...names: string[]): number => holding(controls, names);
  const input: InputState = {
    forward: (holds("w", "ArrowUp") - holds("s", "ArrowDown")) as -1 | 0 | 1,
    strafe: (holds("d") - holds("a")) as -1 | 0 | 1,
    turn: KEY_TURN * (holds("ArrowRight") - holds("ArrowLeft")) + controls.turn,
    fast: holds("Shift") === 1,
    fire: holds(" ", buttonName(0)) === 1,
  };
  return { input, controls: { ...controls, turn: 0 } };
}

// Spec 3D-4 and 3D-10: X-ray is held by X or the right mouse button, outside the core's input.
export function xrayHeld(controls: Controls): boolean {
  return holding(controls, ["x", buttonName(2)]) === 1;
}

// Spec 3D-4, Sensitivity: the value stored under `vermazer-3d.sensitivity`, or null. One that is
// not a number or is outside 0.2-3.0 counts as 1.0; one in range is rounded to a step of 0.1.
export function sensitivityFrom(stored: string | null): number {
  const value = Number(stored ?? NaN);
  if (!(value >= MIN_TENTHS / 10 && value <= MAX_TENTHS / 10)) {
    return DEFAULT_SENSITIVITY;
  }
  return Math.round(value * 10) / 10;
}

// Spec 3D-4, Sensitivity: one step of 0.1 up or down, staying within 0.2-3.0.
export function stepSensitivity(sensitivity: number, by: 1 | -1): number {
  const tenths = Math.round(sensitivity * 10) + by;
  return Math.min(MAX_TENTHS, Math.max(MIN_TENTHS, tenths)) / 10;
}
