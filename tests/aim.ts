import { NO_INPUT, type GameState, type InputState } from "../src/core/state";

// Spec 3D-3 and 3D-12 (interim behaviour until WP 11): the Vermazer fires along its heading θ,
// after this tick's turn, and until WP 11 the shot is the one of 2.5 in the one of the 8
// directions nearest θ (θ/45 rounded with `Math.round`, times 45, mod 360), from its grid
// position. The headings are in degrees, 0 toward increasing columns (east), 90 toward
// increasing rows (south), clockwise on the map.
//
// The tests written for 2.5 before WP 05 fire "in a direction (dx, dy)". These helpers turn
// such a direction into the heading that fires it: a state facing that way, or one tick's input
// that turns to it and fires.

export type Axis = -1 | 0 | 1;
export type Dir = readonly [dx: Axis, dy: Axis];

// The heading of each of the 8 directions (3D-3, Position and heading).
const HEADINGS: readonly (readonly [dx: Axis, dy: Axis, heading: number])[] = [
  [1, 0, 0],
  [1, 1, 45],
  [0, 1, 90],
  [-1, 1, 135],
  [-1, 0, 180],
  [-1, -1, 225],
  [0, -1, 270],
  [1, -1, 315],
];

// The heading of direction (dx, dy), which must not be (0, 0).
export function headingOf([dx, dy]: Dir): number {
  const found = HEADINGS.find(([x, y]) => x === dx && y === dy);
  if (found === undefined) throw new Error(`No heading for ${dx},${dy}`);
  return found[2];
}

// The state with the Vermazer turned to face direction d, nothing else changed.
export function facing(state: GameState, d: Dir): GameState {
  return { ...state, vermazer: { ...state.vermazer, heading: headingOf(d) } };
}

// Fire held, nothing else: fires along the heading the Vermazer has.
export const FIRE: InputState = { ...NO_INPUT, fire: true };

// One tick's input for `state` that turns the Vermazer to face d and holds fire, with `keys`
// on top. The turn is made before the Vermazer fires (3D-3, Firing), so a shot fired on this
// tick goes d.
export function aim(
  state: GameState,
  d: Dir,
  keys: Partial<InputState> = {},
): InputState {
  return {
    ...NO_INPUT,
    turn: headingOf(d) - state.vermazer.heading,
    fire: true,
    ...keys,
  };
}

// One tick's input for `state` that turns the Vermazer to face d without firing.
export function turnTo(state: GameState, d: Dir): InputState {
  return { ...NO_INPUT, turn: headingOf(d) - state.vermazer.heading };
}

// [forward, strafe] that move the Vermazer k eighths of a turn clockwise from its heading
// (3D-3: strafe 1 is to the right of the heading; both at once is the diagonal between them).
const RELATIVE: readonly (readonly [forward: Axis, strafe: Axis])[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

// One tick's input for a Vermazer facing `heading`, written as the 2D game's keys: with a fire
// direction `fire` it turns to face it and holds fire, so that the shot of 2.5 goes that way;
// and it moves toward the map direction `move` ((0, 0) for none), by forward and strafe from
// the heading it has after the turn. That heading must be a multiple of 45 degrees.
export function keysFor(
  heading: number,
  move: readonly [dx: Axis, dy: Axis],
  fire: readonly [dx: Axis, dy: Axis],
  fast = false,
): InputState {
  const firing = fire[0] !== 0 || fire[1] !== 0;
  const facing = firing ? headingOf(fire) : heading;
  const turn = firing ? facing - heading : 0;
  if (move[0] === 0 && move[1] === 0) {
    return { ...NO_INPUT, turn, fast, fire: firing };
  }
  const k = Math.round((headingOf(move) - facing) / 45);
  const [forward, strafe] = RELATIVE[((k % 8) + 8) % 8];
  return { forward, strafe, turn, fast, fire: firing };
}

// Spec 3D-12 (until WP 11): the direction of the shot a Vermazer facing `heading` fires: the one
// of the 8 at round(heading / 45) * 45 mod 360 degrees, with `Math.round`.
export function firedDirection(heading: number): Dir {
  const nearest = (Math.round(heading / 45) * 45) % 360;
  const found = HEADINGS.find(([, , h]) => h === nearest);
  if (found === undefined) throw new Error(`No direction for ${heading}`);
  return [found[0], found[1]];
}
