import { describe, expect, it } from "vitest";
import { NO_INPUT } from "../../src/core/state";
// Namespace imports, so that a missing export fails these tests one by one.
import * as controls from "../../src/input/controls";
import * as page from "../../src/page";

// Spec 3D-10 (X-ray walls: Energy, Where), 3D-4 (Controls: X-ray walls, Held inputs), 3D-11
// (Tests: the X-ray energy step) and 3D-12.1 WP 15: X-ray and its energy belong to the page, not
// `core/`, and the energy step is a pure function, so that it can be unit-tested.
//
// - `newXray()` in `src/page.ts` is the X-ray state at a game's or campaign level's start: plain
//   data `{ energy, on, ... }`, `energy` from 0 to 1 and `on` whether X-ray is on, and any further
//   fields the step needs (such as whether the button was held on the last tick). The page makes
//   a new one whenever a game or campaign level starts.
// - `stepXray(xray, held, inPlay)` in `src/page.ts` is the X-ray state after one tick that runs:
//   `held` is whether X or the right mouse button is held on that tick (`xrayHeld` below), and
//   `inPlay` whether the Vermazer is in play on it (false from the tick it dies until the tick it
//   respawns, 2.2). It never changes its argument. The page calls it once for every tick that
//   runs and never while paused, so the energy does not change while paused (3D-10: counted in
//   ticks that run); the e2e test `tests/e2e/xray.spec.ts` checks that part.
//   - Energy falls by 1/300 per tick while X-ray is on and rises by 1/900 per tick while it is
//     off, never past 0 or 1.
//   - A press is a tick with `held` true after one with it false (or after `newXray()`). X-ray
//     turns on at a press with energy >= 0.1; a press below 0.1 does nothing.
//   - X-ray turns off when the button is released or energy reaches 0, and turns on again only
//     with a new press, also when the button is still held after a respawn.
//   - X-ray cannot be on while the Vermazer is out of play. Death does not change the energy.
//   These tests make a state at a chosen energy as `{ ...page.newXray(), energy }`.
// - `xrayHeld(controls)` in `src/input/controls.ts` is whether X (in either case) or the right
//   mouse button (`MouseEvent.button` 2) is held and not ignored (3D-4, Held inputs), for
//   `stepXray`'s `held`. X-ray is not part of the core's `InputState`, so the rules never read it.
//
// Which of a press tick's or a release tick's energy change applies is left free: the rates are
// checked on the ticks after it.

type Xray = ReturnType<typeof page.newXray>;

const FALL = 1 / 300;
const RISE = 1 / 900;
const DIGITS = 12; // digits for toBeCloseTo

const LEFT = 0; // MouseEvent.button
const MIDDLE = 1;
const RIGHT = 2;

function at(energy: number): Xray {
  return { ...page.newXray(), energy };
}

interface Run {
  readonly xray: Xray;
  /** The energy after each tick, in order. */
  readonly energies: number[];
  /** Whether X-ray is on after each tick, in order. */
  readonly ons: boolean[];
}

// `ticks` ticks from `xray`, with the button held or not and the Vermazer in play or not on each.
function run(xray: Xray, ticks: number, held: boolean, inPlay = true): Run {
  const energies: number[] = [];
  const ons: boolean[] = [];
  let current = xray;
  for (let i = 0; i < ticks; i++) {
    current = page.stepXray(current, held, inPlay);
    energies.push(current.energy);
    ons.push(current.on);
  }
  return { xray: current, energies, ons };
}

// The change of energy from each tick to the next.
function changes(energies: readonly number[]): number[] {
  return energies.slice(1).map((e, i) => e - energies[i]);
}

// A drained X-ray: from full, held until it has gone off at 0, still held.
function drained(): Xray {
  const { xray } = run(page.newXray(), 320, true);
  return xray;
}

describe("3D-10 Energy: full and off when a game or campaign level starts", () => {
  it("starts at energy 1 with X-ray off", () => {
    const xray = page.newXray();
    expect(xray.energy).toBe(1);
    expect(xray.on).toBe(false);
  });

  it("is full again for every new game, whatever an earlier one used", () => {
    const used = run(page.newXray(), 200, true).xray;
    expect(used.energy).toBeLessThan(0.5);
    expect(page.newXray().energy).toBe(1);
    expect(page.newXray().on).toBe(false);
  });
});

describe("3D-10 Energy: it falls by 1/300 per tick while X-ray is on (5 s from full)", () => {
  it("turns on at a press from full and then falls by 1/300 on every tick", () => {
    const { energies, ons } = run(page.newXray(), 250, true);
    expect(ons.every((on) => on)).toBe(true);
    for (const change of changes(energies)) {
      expect(change).toBeCloseTo(-FALL, DIGITS);
    }
  });

  it("falls by 1/300 per tick from any energy it is turned on at", () => {
    const { energies, ons } = run(at(0.4), 60, true);
    expect(ons.every((on) => on)).toBe(true);
    for (const change of changes(energies)) {
      expect(change).toBeCloseTo(-FALL, DIGITS);
    }
  });

  it("is empty after 300 ticks held from full: still on after 299 ticks, off by the 302nd", () => {
    const { energies, ons } = run(page.newXray(), 302, true);
    expect(ons[298]).toBe(true);
    expect(energies[298]).toBeGreaterThan(0);
    const off = ons.indexOf(false);
    expect(off).toBeGreaterThanOrEqual(299);
    expect(off).toBeLessThanOrEqual(301);
  });

  it("never falls below 0, however long it is held", () => {
    const { energies } = run(page.newXray(), 2000, true);
    expect(Math.min(...energies)).toBeGreaterThanOrEqual(0);
  });

  it("goes off exactly at 0", () => {
    const { energies, ons } = run(page.newXray(), 320, true);
    const off = ons.indexOf(false);
    expect(off).toBeGreaterThan(290);
    expect(energies[off]).toBe(0);
  });
});

describe("3D-10 Energy: it rises by 1/900 per tick while X-ray is off (15 s from empty)", () => {
  it("rises by 1/900 on every tick with the button not held", () => {
    const { energies, ons } = run(at(0.5), 100, false);
    expect(ons.some((on) => on)).toBe(false);
    expect(energies[0]).toBeCloseTo(0.5 + RISE, DIGITS);
    for (const change of changes(energies)) {
      expect(change).toBeCloseTo(RISE, DIGITS);
    }
  });

  it("rises by 1/900 per tick on the ticks after a release", () => {
    const used = run(page.newXray(), 100, true).xray;
    const { energies, ons } = run(used, 50, false);
    expect(ons.some((on) => on)).toBe(false);
    for (const change of changes(energies)) {
      expect(change).toBeCloseTo(RISE, DIGITS);
    }
  });

  it("rises by 1/900 per tick once it has gone off at 0 with the button still held", () => {
    const { energies, ons } = run(drained(), 100, true);
    expect(ons.some((on) => on)).toBe(false);
    for (const change of changes(energies)) {
      expect(change).toBeCloseTo(RISE, DIGITS);
    }
  });

  it("is full again from empty after about 900 ticks, and stays exactly 1", () => {
    const { energies } = run(at(0), 2000, false);
    expect(energies[897]).toBeLessThan(1);
    expect(energies[901]).toBe(1);
    expect(energies.slice(901).every((e) => e === 1)).toBe(true);
    expect(Math.max(...energies)).toBe(1);
  });

  it("stays exactly 1 at full with the button not held", () => {
    const { energies } = run(page.newXray(), 100, false);
    expect(energies.every((e) => e === 1)).toBe(true);
  });
});

describe("3D-10 Energy: it stays within [0, 1]", () => {
  it("never leaves 0 to 1 over a long run of presses, releases, deaths and respawns", () => {
    let xray = page.newXray();
    for (let tick = 0; tick < 20000; tick++) {
      // Held in bursts of different lengths, and out of play now and then.
      const held = tick % 97 < 61 || tick % 1301 < 400;
      const inPlay = tick % 2003 >= 120;
      xray = page.stepXray(xray, held, inPlay);
      expect(xray.energy).toBeGreaterThanOrEqual(0);
      expect(xray.energy).toBeLessThanOrEqual(1);
      expect(typeof xray.on).toBe("boolean");
    }
  });
});

describe("3D-10 Energy: X-ray turns on at a press with energy ≥ 0.1, and a press below 0.1 does nothing", () => {
  it.each([1, 0.5, 0.2, 0.1])(
    "turns on at a press with energy %s",
    (energy) => {
      expect(page.stepXray(at(energy), true, true).on).toBe(true);
    },
  );

  it.each([0.0999, 0.05, 0.01, 0])(
    "does not turn on at a press with energy %s, and the energy goes on rising",
    (energy) => {
      const { energies, ons } = run(at(energy), 20, true);
      expect(ons.some((on) => on)).toBe(false);
      expect(energies[0]).toBeCloseTo(energy + RISE, DIGITS);
      for (const change of changes(energies)) {
        expect(change).toBeCloseTo(RISE, DIGITS);
      }
    },
  );

  it("stays off while a press made below 0.1 is held, even once the energy is past 0.1", () => {
    const { xray, ons } = run(at(0.05), 300, true);
    expect(xray.energy).toBeGreaterThan(0.3);
    expect(ons.some((on) => on)).toBe(false);
  });

  it("turns on at a new press once the energy is past 0.1", () => {
    const held = run(at(0.05), 300, true).xray;
    const released = page.stepXray(held, false, true);
    expect(released.on).toBe(false);
    expect(page.stepXray(released, true, true).on).toBe(true);
  });

  it("does nothing with the button not held, at any energy", () => {
    for (const energy of [0, 0.05, 0.1, 0.5, 1]) {
      expect(page.stepXray(at(energy), false, true).on).toBe(false);
    }
  });
});

describe("3D-10 Energy: X-ray turns off when the button is released or energy reaches 0, and on again only with a new press", () => {
  it("turns off on the tick the button is released", () => {
    const on = run(page.newXray(), 30, true).xray;
    expect(on.on).toBe(true);
    expect(page.stepXray(on, false, true).on).toBe(false);
  });

  it("turns on again at a new press after a release", () => {
    const on = run(page.newXray(), 30, true).xray;
    const off = page.stepXray(on, false, true);
    const again = page.stepXray(off, true, true);
    expect(again.on).toBe(true);
    expect(again.energy).toBeLessThan(on.energy + 2 * RISE);
  });

  it("turns off when energy reaches 0, and stays off while the button is still held, up to full", () => {
    const { xray, ons } = run(drained(), 1000, true);
    expect(ons.some((on) => on)).toBe(false);
    expect(xray.energy).toBe(1);
  });

  it("turns on again after it ran out only with a new press", () => {
    const refilled = run(drained(), 100, true).xray;
    expect(refilled.on).toBe(false);
    expect(refilled.energy).toBeGreaterThanOrEqual(0.1);
    const released = page.stepXray(refilled, false, true);
    expect(released.on).toBe(false);
    expect(page.stepXray(released, true, true).on).toBe(true);
  });

  it("a release and press with too little energy after it ran out does nothing", () => {
    const low = run(drained(), 20, true).xray;
    expect(low.energy).toBeLessThan(0.1);
    const released = page.stepXray(low, false, true);
    const pressed = page.stepXray(released, true, true);
    expect(pressed.on).toBe(false);
  });
});

describe("3D-10 Energy: X-ray cannot be on while the Vermazer is out of play; death does not change the energy", () => {
  it("turns off on the tick the Vermazer goes out of play, with the button still held", () => {
    const on = run(page.newXray(), 30, true).xray;
    expect(on.on).toBe(true);
    expect(page.stepXray(on, true, false).on).toBe(false);
  });

  it("stays off while out of play, the button held or pressed anew", () => {
    const on = run(page.newXray(), 30, true).xray;
    const held = run(on, 120, true, false);
    expect(held.ons.some((o) => o)).toBe(false);
    let xray = held.xray;
    for (let i = 0; i < 10; i++) {
      xray = page.stepXray(xray, false, false);
      xray = page.stepXray(xray, true, false);
      expect(xray.on).toBe(false);
    }
  });

  it("stays off after a respawn while the button is still held from before the death", () => {
    const on = run(page.newXray(), 30, true).xray;
    const dead = run(on, 120, true, false).xray;
    const { ons } = run(dead, 100, true, true);
    expect(ons.some((o) => o)).toBe(false);
  });

  it("turns on after a respawn at a new press", () => {
    const on = run(page.newXray(), 30, true).xray;
    const dead = run(on, 120, true, false).xray;
    const back = run(dead, 5, true, true).xray;
    const released = page.stepXray(back, false, true);
    expect(page.stepXray(released, true, true).on).toBe(true);
  });

  it("goes on rising through a death and while out of play, as it does in play", () => {
    const inPlay = run(at(0.5), 200, false).energies;
    let xray = at(0.5);
    const throughDeath: number[] = [];
    for (let tick = 0; tick < 200; tick++) {
      xray = page.stepXray(xray, false, tick < 50 || tick >= 170);
      throughDeath.push(xray.energy);
    }
    expect(throughDeath).toEqual(inPlay);
  });

  it("keeps the energy it had at a death: neither refilled nor emptied", () => {
    const on = run(page.newXray(), 150, true).xray;
    const energy = on.energy;
    expect(energy).toBeGreaterThan(0.4);
    expect(energy).toBeLessThan(0.6);
    const { energies } = run(on, 120, true, false);
    expect(energies[0]).toBeGreaterThanOrEqual(energy - FALL - 1e-12);
    expect(energies[0]).toBeLessThanOrEqual(energy + RISE + 1e-12);
    for (const change of changes(energies)) {
      expect(change).toBeCloseTo(RISE, DIGITS);
    }
  });
});

describe("3D-10 Energy: the step is a pure function of its arguments (Where)", () => {
  it("does not change the state it is given", () => {
    const xray = run(page.newXray(), 30, true).xray;
    const before = structuredClone(xray);
    page.stepXray(xray, false, true);
    page.stepXray(xray, true, false);
    page.stepXray(xray, true, true);
    expect(xray).toEqual(before);
  });

  it("gives the same state for the same arguments, whatever was stepped before", () => {
    const xray = run(page.newXray(), 30, true).xray;
    const first = page.stepXray(xray, true, true);
    run(page.newXray(), 500, true);
    expect(page.stepXray(xray, true, true)).toEqual(first);
  });
});

describe("3D-4 Controls: X and the right mouse button hold X-ray (3D-10)", () => {
  function holding(...keys: string[]): controls.Controls {
    let current = controls.newControls();
    for (const key of keys) current = controls.pressKey(current, key);
    return current;
  }

  it("is not held with nothing held", () => {
    expect(controls.xrayHeld(controls.newControls())).toBe(false);
  });

  it.each(["x", "X"])("is held while %j is held", (key) => {
    expect(controls.xrayHeld(holding(key))).toBe(true);
  });

  it("is held while the right mouse button is held", () => {
    const held = controls.pressButton(controls.newControls(), RIGHT);
    expect(controls.xrayHeld(held)).toBe(true);
  });

  it.each([
    ["the left mouse button", LEFT],
    ["the middle mouse button", MIDDLE],
  ])("is not held by %s", (_name, button) => {
    const held = controls.pressButton(controls.newControls(), button);
    expect(controls.xrayHeld(held)).toBe(false);
  });

  it.each(["w", "a", "s", "d", " ", "Shift", "ArrowLeft", "p", "m", "q"])(
    "is not held by %j",
    (key) => {
      expect(controls.xrayHeld(holding(key))).toBe(false);
    },
  );

  it("works in either case: X pressed as x is let go by a keyup of X", () => {
    const held = holding("x");
    expect(controls.xrayHeld(held)).toBe(true);
    expect(controls.xrayHeld(controls.releaseKey(held, "X"))).toBe(false);
  });

  it("stays held while either X or the right button is still held", () => {
    const both = controls.pressButton(holding("x"), RIGHT);
    expect(controls.xrayHeld(controls.releaseKey(both, "x"))).toBe(true);
    expect(controls.xrayHeld(controls.releaseButton(both, RIGHT))).toBe(true);
    expect(
      controls.xrayHeld(
        controls.releaseButton(controls.releaseKey(both, "x"), RIGHT),
      ),
    ).toBe(false);
  });

  it("is not part of the core's input: X and the right button leave every input field unchanged", () => {
    const both = controls.pressButton(holding("x"), RIGHT);
    expect(controls.xrayHeld(both)).toBe(true);
    expect(controls.tickInput(both).input).toEqual(NO_INPUT);
  });

  it("keeps X-ray held across ticks, as a held key is", () => {
    const { controls: after } = controls.tickInput(holding("x"));
    expect(controls.xrayHeld(after)).toBe(true);
  });
});

describe("3D-4 Held inputs: an X or right button held when a game starts or resumes does nothing until released", () => {
  type Change = (c: controls.Controls) => controls.Controls;
  it.each<[string, Change, Change]>([
    ["X", (c) => controls.pressKey(c, "x"), (c) => controls.releaseKey(c, "x")],
    [
      "the right button",
      (c) => controls.pressButton(c, RIGHT),
      (c) => controls.releaseButton(c, RIGHT),
    ],
  ])(
    "ignores %s held then, until it is released and pressed again",
    (_name, press, release) => {
      const ignored = controls.ignoreHeld(press(controls.newControls()));
      expect(controls.xrayHeld(ignored)).toBe(false);
      const released = release(ignored);
      expect(controls.xrayHeld(released)).toBe(false);
      expect(controls.xrayHeld(press(released))).toBe(true);
    },
  );

  it("a held X that is ignored does not start X-ray", () => {
    const ignored = controls.ignoreHeld(
      controls.pressKey(controls.newControls(), "x"),
    );
    let xray = page.newXray();
    for (let i = 0; i < 10; i++) {
      xray = page.stepXray(xray, controls.xrayHeld(ignored), true);
    }
    expect(xray.on).toBe(false);
    expect(xray.energy).toBe(1);
  });
});
