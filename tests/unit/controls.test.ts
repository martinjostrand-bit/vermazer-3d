import { describe, expect, it } from "vitest";
import {
  createGame,
  NO_INPUT,
  type GameState,
  type InputState,
} from "../../src/core/state";
// Namespace imports, so that a missing export fails these tests one by one.
import * as controls from "../../src/input/controls";
import * as view from "../../src/render/view";
// Spec 2.7: these tests go on after a level is cleared; see play-on.ts.
import { playOn as step } from "../play-on";

// Spec 3D-4 (Controls), 3D-11 (Modules, Tests) and 3D-12.1 WP 09: the input mapping, from pure
// functions in `src/input/controls.ts`, which the page calls from its keyboard and mouse events.
//
// - `Controls` is the state of the keys, mouse buttons and mouse movement the page has seen; it
//   is plain data that the functions below never change, each returning a new one.
//   `newControls()` is the state with nothing held and no mouse movement.
// - `pressKey(controls, key)` and `releaseKey(controls, key)` are a key going down and up, by
//   its `KeyboardEvent.key` ("w", "W", "ArrowUp", "Shift", " " for Space and so on). Letter keys
//   work in either case: "w" and "W" are the same key, so a W pressed as "w" is released by a
//   keyup of "W" (Shift pressed meanwhile). A key that is already held stays held when it is
//   pressed again (the browser's auto-repeat), and one release lets it go.
// - `pressButton(controls, button)` and `releaseButton(controls, button)` are a mouse button
//   going down and up, by its `MouseEvent.button`: 0 the left button, 1 the middle, 2 the right.
// - `moveMouse(controls, dx, sensitivity)` is horizontal mouse movement of `dx` pixels
//   (`MouseEvent.movementX`, positive to the right), at the sensitivity set (3D-4). The page
//   calls it only while the pointer is locked.
// - `pendingTurn(controls)` is the mouse turn, in degrees, not yet given to a tick.
// - `tickInput(controls)` is the core's input for the next tick (3D-3), `{ input, controls }`:
//   `input` is the `InputState` for that tick's `step`, and `controls` is the state after the
//   tick took its input, with the mouse turn given to it.
// - `ignoreHeld(controls)` is called when a game starts or resumes, and when the pointer lock is
//   requested: every key and mouse button held then does nothing in the game until it is
//   released (3D-4, Held inputs).
//
// The camera's pending turn (3D-4, Mouse turning) is a fourth argument of `cameraView` in
// `src/render/view.ts`: `cameraView(previous, current, alpha, pendingTurn)` looks along the
// last tick's heading plus `pendingTurn` degrees; without it, or with 0, along the last tick's
// heading, as the WP 08 tests check.

type Controls = controls.Controls;

const KEY_TURN = 3; // degrees per tick from the arrow keys (3D-4)
const MOUSE_TURN = 0.1; // degrees per pixel at sensitivity 1 (3D-4)
const LEFT = 0; // MouseEvent.button
const MIDDLE = 1;
const RIGHT = 2;

// The controls after pressing `keys` in order, from nothing held.
function holding(...keys: string[]): Controls {
  let current = controls.newControls();
  for (const key of keys) current = controls.pressKey(current, key);
  return current;
}

function release(current: Controls, ...keys: string[]): Controls {
  for (const key of keys) current = controls.releaseKey(current, key);
  return current;
}

function press(current: Controls, ...keys: string[]): Controls {
  for (const key of keys) current = controls.pressKey(current, key);
  return current;
}

// The input the next tick gets.
function inputOf(current: Controls): InputState {
  return controls.tickInput(current).input;
}

// The turns of the next `ticks` ticks, each tick taking its input from the controls the tick
// before left.
function turns(current: Controls, ticks: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < ticks; i++) {
    const next = controls.tickInput(current);
    result.push(next.input.turn);
    current = next.controls;
  }
  return result;
}

function mod360(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

// The difference between two headings, the short way round, in degrees.
function headingApart(a: number, b: number): number {
  const d = mod360(a - b);
  return Math.min(d, 360 - d);
}

// The Vermazer alone in a maze (3D-12, the interim walk), so that nothing kills it.
function walk(seed: number): GameState {
  return { ...createGame(seed), nests: [] };
}

describe("3D-4 Controls: each key's input field", () => {
  it("gives no input with nothing held", () => {
    expect(inputOf(controls.newControls())).toEqual(NO_INPUT);
  });

  it.each<[string, Partial<InputState>]>([
    ["w", { forward: 1 }],
    ["W", { forward: 1 }],
    ["ArrowUp", { forward: 1 }],
    ["s", { forward: -1 }],
    ["S", { forward: -1 }],
    ["ArrowDown", { forward: -1 }],
    ["a", { strafe: -1 }],
    ["A", { strafe: -1 }],
    ["d", { strafe: 1 }],
    ["D", { strafe: 1 }],
    ["ArrowLeft", { turn: -KEY_TURN }],
    ["ArrowRight", { turn: KEY_TURN }],
    ["Shift", { fast: true }],
    [" ", { fire: true }],
  ])("maps %j held to %j", (key, fields) => {
    expect(inputOf(holding(key))).toEqual({ ...NO_INPUT, ...fields });
  });

  it("fires with the left mouse button", () => {
    const held = controls.pressButton(controls.newControls(), LEFT);
    expect(inputOf(held)).toEqual({ ...NO_INPUT, fire: true });
  });

  it.each([
    ["the right mouse button", RIGHT],
    ["the middle mouse button", MIDDLE],
  ])("gives no input for %s", (_name, button) => {
    const held = controls.pressButton(controls.newControls(), button);
    expect(inputOf(held)).toEqual(NO_INPUT);
  });

  it.each([
    "x",
    "X",
    "p",
    "P",
    "m",
    "M",
    "q",
    "Q",
    "e",
    "Escape",
    "Enter",
    "Control",
    "Alt",
    "Tab",
    "1",
  ])("gives no input for the key %j", (key) => {
    expect(inputOf(holding(key))).toEqual(NO_INPUT);
  });

  it.each([
    "w",
    "W",
    "ArrowUp",
    "s",
    "ArrowDown",
    "a",
    "d",
    "ArrowLeft",
    "ArrowRight",
    "Shift",
    " ",
  ])("gives no input once %j is released", (key) => {
    expect(inputOf(release(holding(key), key))).toEqual(NO_INPUT);
  });

  it("stops firing once the left mouse button is released", () => {
    const held = controls.pressButton(controls.newControls(), LEFT);
    expect(inputOf(controls.releaseButton(held, LEFT))).toEqual(NO_INPUT);
  });

  it("fires while either Space or the left button is still held", () => {
    const both = controls.pressButton(holding(" "), LEFT);
    expect(inputOf(both).fire).toBe(true);
    expect(inputOf(release(both, " ")).fire).toBe(true);
    expect(inputOf(controls.releaseButton(both, LEFT)).fire).toBe(true);
    expect(inputOf(controls.releaseButton(release(both, " "), LEFT)).fire).toBe(
      false,
    );
  });

  it("gives every field at once for keys held together", () => {
    expect(inputOf(holding("w", "d", "Shift", " ", "ArrowRight"))).toEqual({
      forward: 1,
      strafe: 1,
      turn: KEY_TURN,
      fast: true,
      fire: true,
    });
    expect(inputOf(holding("s", "a", "ArrowLeft"))).toEqual({
      ...NO_INPUT,
      forward: -1,
      strafe: -1,
      turn: -KEY_TURN,
    });
  });

  it("treats a letter in either case as one key, so Shift in between does not leave it held", () => {
    // W goes down, then Shift; the keyup of the same key now says "W".
    const shifted = holding("w", "Shift");
    expect(inputOf(shifted)).toEqual({ ...NO_INPUT, forward: 1, fast: true });
    expect(inputOf(release(shifted, "W"))).toEqual({ ...NO_INPUT, fast: true });
    // Shift goes down first, then W ("W"); Shift goes up, then the key's keyup says "w".
    const first = holding("Shift", "W");
    expect(inputOf(release(first, "Shift", "w"))).toEqual(NO_INPUT);
    // The auto-repeat of a held "w" after Shift goes down says "W"; one release lets it go.
    expect(inputOf(release(holding("w", "W"), "w"))).toEqual(NO_INPUT);
    expect(inputOf(release(holding("d", "D"), "D"))).toEqual(NO_INPUT);
  });

  it("keeps a key held through its auto-repeat, and one release lets it go", () => {
    const repeated = holding("w", "w", "w");
    expect(inputOf(repeated).forward).toBe(1);
    expect(inputOf(release(repeated, "w"))).toEqual(NO_INPUT);
    const button = controls.pressButton(
      controls.pressButton(controls.newControls(), LEFT),
      LEFT,
    );
    expect(inputOf(controls.releaseButton(button, LEFT))).toEqual(NO_INPUT);
  });

  it("ignores the release of a key or button that was not held", () => {
    expect(inputOf(release(controls.newControls(), "w"))).toEqual(NO_INPUT);
    expect(inputOf(release(holding("d"), "a", "w"))).toEqual({
      ...NO_INPUT,
      strafe: 1,
    });
    expect(
      inputOf(controls.releaseButton(controls.newControls(), LEFT)),
    ).toEqual(NO_INPUT);
  });

  it("gives the same input on every tick while the keys stay held", () => {
    let current = holding("w", "a", "ArrowLeft");
    for (let i = 0; i < 5; i++) {
      const next = controls.tickInput(current);
      expect(next.input).toEqual({
        ...NO_INPUT,
        forward: 1,
        strafe: -1,
        turn: -KEY_TURN,
      });
      current = next.controls;
    }
  });

  it("does not change the controls it is given", () => {
    const held = holding("w", "ArrowRight");
    const before = structuredClone(held);
    controls.pressKey(held, "d");
    controls.releaseKey(held, "w");
    controls.pressButton(held, LEFT);
    controls.moveMouse(held, 40, 1);
    controls.tickInput(held);
    controls.ignoreHeld(held);
    expect(held).toEqual(before);
    expect(inputOf(held)).toEqual({ ...NO_INPUT, forward: 1, turn: KEY_TURN });
  });
});

describe("3D-4 Opposite keys cancel", () => {
  it.each([
    ["W and S", ["w", "s"]],
    ["Up and Down", ["ArrowUp", "ArrowDown"]],
    ["W and Down", ["w", "ArrowDown"]],
    ["Up and S", ["ArrowUp", "s"]],
    ["all four forward and back keys", ["w", "ArrowUp", "s", "ArrowDown"]],
  ])("forward and back: %s give forward 0", (_name, keys) => {
    expect(inputOf(holding(...keys))).toEqual(NO_INPUT);
  });

  it("strafe left and right: A and D give strafe 0", () => {
    expect(inputOf(holding("a", "d"))).toEqual(NO_INPUT);
    expect(inputOf(holding("A", "D"))).toEqual(NO_INPUT);
  });

  it("turning left and right: Left and Right give turn 0", () => {
    expect(inputOf(holding("ArrowLeft", "ArrowRight"))).toEqual(NO_INPUT);
  });

  it("leaves the other axes working", () => {
    expect(inputOf(holding("w", "s", "d", "ArrowRight"))).toEqual({
      ...NO_INPUT,
      strafe: 1,
      turn: KEY_TURN,
    });
    expect(inputOf(holding("a", "d", "ArrowUp", "ArrowLeft"))).toEqual({
      ...NO_INPUT,
      forward: 1,
      turn: -KEY_TURN,
    });
    expect(
      inputOf(holding("ArrowLeft", "ArrowRight", "s", "a", "Shift")),
    ).toEqual({ ...NO_INPUT, forward: -1, strafe: -1, fast: true });
  });

  it("gives the other key's input again once one of a pair is released", () => {
    expect(inputOf(release(holding("w", "s"), "s")).forward).toBe(1);
    expect(inputOf(release(holding("w", "s"), "w")).forward).toBe(-1);
    expect(inputOf(release(holding("a", "d"), "a")).strafe).toBe(1);
    expect(
      inputOf(release(holding("ArrowLeft", "ArrowRight"), "ArrowRight")).turn,
    ).toBe(-KEY_TURN);
  });
});

describe("3D-4 Opposite keys: W and the Up arrow held together count once", () => {
  it("gives forward 1, not 2", () => {
    expect(inputOf(holding("w", "ArrowUp"))).toEqual({
      ...NO_INPUT,
      forward: 1,
    });
  });

  it("is cancelled by one back key", () => {
    expect(inputOf(holding("w", "ArrowUp", "s"))).toEqual(NO_INPUT);
    expect(inputOf(holding("w", "ArrowUp", "ArrowDown"))).toEqual(NO_INPUT);
  });

  it("goes on forward while either is still held", () => {
    const both = holding("w", "ArrowUp");
    expect(inputOf(release(both, "w")).forward).toBe(1);
    expect(inputOf(release(both, "ArrowUp")).forward).toBe(1);
    expect(inputOf(release(both, "w", "ArrowUp")).forward).toBe(0);
  });

  it("does the same for S and the Down arrow", () => {
    expect(inputOf(holding("s", "ArrowDown")).forward).toBe(-1);
    expect(inputOf(holding("s", "ArrowDown", "w")).forward).toBe(0);
    expect(inputOf(release(holding("s", "ArrowDown"), "s")).forward).toBe(-1);
  });
});

describe("3D-4 Keyboard turning: 3° per tick while Left or Right is held", () => {
  it("turns 3° clockwise on every tick while Right is held", () => {
    expect(turns(holding("ArrowRight"), 6)).toEqual([3, 3, 3, 3, 3, 3]);
  });

  it("turns 3° anticlockwise on every tick while Left is held", () => {
    expect(turns(holding("ArrowLeft"), 6)).toEqual([-3, -3, -3, -3, -3, -3]);
  });

  it("turns the Vermazer a quarter turn in 30 ticks, 180° in a second", () => {
    for (const [key, quarter] of [
      ["ArrowRight", 90],
      ["ArrowLeft", -90],
    ] as const) {
      let state = walk(21);
      const start = state.vermazer.heading;
      let current = holding(key);
      for (let i = 0; i < 30; i++) {
        const next = controls.tickInput(current);
        state = step(state, next.input);
        current = next.controls;
      }
      expect(
        headingApart(state.vermazer.heading, start + quarter),
      ).toBeLessThan(1e-9);
    }
  });

  it("stops turning once the key is released", () => {
    expect(turns(release(holding("ArrowRight"), "ArrowRight"), 3)).toEqual([
      0, 0, 0,
    ]);
  });
});

describe("3D-4 Mouse turning: 0.1° per pixel times the sensitivity", () => {
  it("turns 1° clockwise for 10 pixels to the right at sensitivity 1", () => {
    const moved = controls.moveMouse(controls.newControls(), 10, 1);
    expect(inputOf(moved).turn).toBeCloseTo(10 * MOUSE_TURN, 9);
    expect(inputOf(moved)).toEqual({ ...NO_INPUT, turn: inputOf(moved).turn });
  });

  it("turns anticlockwise for movement to the left", () => {
    const moved = controls.moveMouse(controls.newControls(), -35, 1);
    expect(inputOf(moved).turn).toBeCloseTo(-3.5, 9);
  });

  it.each([0.2, 0.5, 1, 1.7, 2.5, 3])(
    "multiplies by the sensitivity %s",
    (sensitivity) => {
      const moved = controls.moveMouse(controls.newControls(), 25, sensitivity);
      expect(inputOf(moved).turn).toBeCloseTo(25 * MOUSE_TURN * sensitivity, 9);
    },
  );

  it("adds up the movement between two ticks into the next tick's turn", () => {
    let current = controls.newControls();
    for (const dx of [3, 4, -2, 12, 0.5]) {
      current = controls.moveMouse(current, dx, 1);
    }
    expect(inputOf(current).turn).toBeCloseTo(17.5 * MOUSE_TURN, 9);
  });

  it("adds up movements at their own sensitivities", () => {
    let current = controls.moveMouse(controls.newControls(), 10, 2);
    current = controls.moveMouse(current, 10, 0.5);
    expect(inputOf(current).turn).toBeCloseTo(2 + 0.5, 9);
  });

  it("gives the movement to the next tick only", () => {
    const moved = controls.moveMouse(controls.newControls(), 40, 1);
    const [first, second, third] = turns(moved, 3);
    expect(first).toBeCloseTo(4, 9);
    expect(second).toBe(0);
    expect(third).toBe(0);
  });

  it("gives movement after a tick to the tick after it", () => {
    let current = controls.moveMouse(controls.newControls(), 10, 1);
    let next = controls.tickInput(current);
    expect(next.input.turn).toBeCloseTo(1, 9);
    current = controls.moveMouse(next.controls, 30, 1);
    current = controls.moveMouse(current, -5, 1);
    next = controls.tickInput(current);
    expect(next.input.turn).toBeCloseTo(2.5, 9);
  });

  it("adds the mouse turn to the arrow keys' turn", () => {
    const right = controls.moveMouse(holding("ArrowRight"), 20, 1);
    expect(turns(right, 2)).toEqual([
      expect.closeTo(KEY_TURN + 2, 9),
      KEY_TURN,
    ]);
    const left = controls.moveMouse(holding("ArrowLeft"), 20, 1);
    expect(inputOf(left).turn).toBeCloseTo(-KEY_TURN + 2, 9);
  });

  it("leaves the other fields as the keys give them", () => {
    const moved = controls.moveMouse(holding("w", "Shift"), 15, 1);
    const input = inputOf(moved);
    expect(input.forward).toBe(1);
    expect(input.strafe).toBe(0);
    expect(input.fast).toBe(true);
    expect(input.fire).toBe(false);
  });
});

describe("3D-4 Mouse turning: the turn not yet given to a tick", () => {
  it("is 0 with no mouse movement", () => {
    expect(controls.pendingTurn(controls.newControls())).toBe(0);
  });

  it("is the movement so far, in degrees, times the sensitivity", () => {
    let current = controls.moveMouse(controls.newControls(), 10, 1);
    expect(controls.pendingTurn(current)).toBeCloseTo(1, 9);
    current = controls.moveMouse(current, 20, 1.5);
    expect(controls.pendingTurn(current)).toBeCloseTo(4, 9);
    current = controls.moveMouse(current, -60, 1);
    expect(controls.pendingTurn(current)).toBeCloseTo(-2, 9);
  });

  it("is 0 again once a tick has taken it", () => {
    const moved = controls.moveMouse(controls.newControls(), 50, 1);
    const next = controls.tickInput(moved);
    expect(next.input.turn).toBeCloseTo(controls.pendingTurn(moved), 9);
    expect(controls.pendingTurn(next.controls)).toBe(0);
  });

  it("leaves out the arrow keys' turn", () => {
    expect(controls.pendingTurn(holding("ArrowRight"))).toBe(0);
    const moved = controls.moveMouse(holding("ArrowLeft"), 10, 1);
    expect(controls.pendingTurn(moved)).toBeCloseTo(1, 9);
  });
});

describe("3D-4 Mouse turning: the camera shows the turn not yet given to a tick", () => {
  // A state one tick into a game, with the Vermazer at (x, y) facing `heading`.
  function facing(heading: number): GameState {
    const game = walk(3);
    return {
      ...game,
      ticks: 10,
      vermazer: { ...game.vermazer, x: 70.5, y: 33.25, heading },
    };
  }

  it("looks along the last tick's heading with no pending turn, and turns with one", () => {
    const state = facing(120);
    expect(view.cameraView(state, state, 0.5, 0).heading).toBe(120);
    expect(view.cameraView(state, state, 0.5).heading).toBe(120);
    expect(view.cameraView(state, state, 0.5, 1).heading).toBeCloseTo(121, 9);
  });

  it.each([
    [120, 7.5, 127.5],
    [120, -20, 100],
    [355, 10, 5],
    [5, -10, 355],
    [0, 0.1, 0.1],
  ])(
    "looks along heading %s plus the pending turn %s, that is %s",
    (heading, pending, expected) => {
      const state = facing(heading);
      const camera = view.cameraView(state, state, 0.25, pending);
      expect(headingApart(camera.heading, expected)).toBeLessThan(1e-9);
    },
  );

  it("does not move the camera", () => {
    const previous = facing(40);
    const current: GameState = {
      ...previous,
      ticks: 11,
      vermazer: { ...previous.vermazer, x: 70.75, y: 33 },
    };
    const still = view.cameraView(previous, current, 0.4);
    const turned = view.cameraView(previous, current, 0.4, 33);
    expect(turned.x).toBe(still.x);
    expect(turned.y).toBe(still.y);
    expect(turned.height).toBe(still.height);
    expect(headingApart(turned.heading, still.heading + 33)).toBeLessThan(1e-9);
  });

  it("shows the same heading just before and just after the tick that takes the turn", () => {
    let state = walk(8);
    let current = controls.newControls();
    for (const dx of [12, 30, -7, 55, 140, -300]) {
      current = controls.moveMouse(current, dx, 1.3);
      const before = view.cameraView(
        state,
        state,
        0.9,
        controls.pendingTurn(current),
      ).heading;
      const next = controls.tickInput(current);
      const after = step(state, next.input);
      const camera = view.cameraView(
        state,
        after,
        0,
        controls.pendingTurn(next.controls),
      ).heading;
      expect(headingApart(camera, before)).toBeLessThan(1e-9);
      state = after;
      current = next.controls;
    }
  });
});

describe("3D-4 Held inputs: ignored until released", () => {
  it.each<[string, Partial<InputState>]>([
    ["w", { forward: 1 }],
    ["ArrowUp", { forward: 1 }],
    ["s", { forward: -1 }],
    ["ArrowDown", { forward: -1 }],
    ["a", { strafe: -1 }],
    ["d", { strafe: 1 }],
    ["ArrowLeft", { turn: -KEY_TURN }],
    ["ArrowRight", { turn: KEY_TURN }],
    ["Shift", { fast: true }],
    [" ", { fire: true }],
  ])(
    "ignores %j held when the game starts or resumes, until it is pressed again",
    (key, fields) => {
      const ignored = controls.ignoreHeld(holding(key));
      expect(inputOf(ignored)).toEqual(NO_INPUT);
      // Its auto-repeat is not a new press.
      expect(inputOf(press(ignored, key))).toEqual(NO_INPUT);
      const released = release(press(ignored, key), key);
      expect(inputOf(released)).toEqual(NO_INPUT);
      expect(inputOf(press(released, key))).toEqual({
        ...NO_INPUT,
        ...fields,
      });
    },
  );

  it("ignores the left mouse button held when the lock is requested, until it is pressed again", () => {
    const ignored = controls.ignoreHeld(
      controls.pressButton(controls.newControls(), LEFT),
    );
    expect(inputOf(ignored).fire).toBe(false);
    expect(inputOf(controls.pressButton(ignored, LEFT)).fire).toBe(false);
    const released = controls.releaseButton(ignored, LEFT);
    expect(inputOf(released).fire).toBe(false);
    expect(inputOf(controls.pressButton(released, LEFT)).fire).toBe(true);
  });

  it("stays ignored over many ticks while held", () => {
    let current = controls.ignoreHeld(holding("w", "ArrowRight"));
    for (let i = 0; i < 10; i++) {
      const next = controls.tickInput(current);
      expect(next.input).toEqual(NO_INPUT);
      current = press(next.controls, "w", "ArrowRight");
    }
  });

  it("takes a key pressed after the start at once", () => {
    const ignored = controls.ignoreHeld(holding("w"));
    expect(inputOf(press(ignored, "d"))).toEqual({ ...NO_INPUT, strafe: 1 });
    const started = controls.ignoreHeld(controls.newControls());
    expect(inputOf(press(started, "w"))).toEqual({ ...NO_INPUT, forward: 1 });
  });

  it("does not let an ignored key cancel its opposite", () => {
    const ignored = controls.ignoreHeld(holding("s", "ArrowLeft", "a"));
    expect(inputOf(press(ignored, "w", "ArrowRight", "d"))).toEqual({
      ...NO_INPUT,
      forward: 1,
      strafe: 1,
      turn: KEY_TURN,
    });
  });

  it("goes forward with the Up arrow pressed while an ignored W is held, and stops when Up is released", () => {
    const ignored = controls.ignoreHeld(holding("w"));
    const up = press(ignored, "ArrowUp");
    expect(inputOf(up).forward).toBe(1);
    expect(inputOf(release(up, "ArrowUp")).forward).toBe(0);
  });

  it("ends the ignoring of a letter by its release in either case", () => {
    const ignored = controls.ignoreHeld(holding("w"));
    const released = release(press(ignored, "Shift"), "W", "Shift");
    expect(inputOf(press(released, "w")).forward).toBe(1);
  });

  it("ignores only what is held at that moment, again at each call", () => {
    let current = controls.ignoreHeld(holding("w"));
    current = press(current, "d");
    expect(inputOf(current)).toEqual({ ...NO_INPUT, strafe: 1 });
    // The game is paused and resumes while D is still held.
    current = controls.ignoreHeld(current);
    expect(inputOf(current)).toEqual(NO_INPUT);
    current = release(current, "d", "w");
    current = press(current, "d", "w");
    expect(inputOf(current)).toEqual({ ...NO_INPUT, forward: 1, strafe: 1 });
  });

  it("keeps the fire of a button pressed after the start while an ignored Space is held", () => {
    const ignored = controls.ignoreHeld(holding(" "));
    expect(inputOf(ignored).fire).toBe(false);
    expect(inputOf(controls.pressButton(ignored, LEFT)).fire).toBe(true);
  });
});
