import { describe, expect, it } from "vitest";
// Namespace import, so that a missing export fails these tests one by one.
import * as controls from "../../src/input/controls";

// Spec 3D-4 (Sensitivity) and 3D-12.1 WP 09: the mouse sensitivity, from pure functions in
// `src/input/controls.ts`. Storing it under `vermazer-3d.sensitivity`, the slider and the arrow
// keys on the pause overlay are checked in tests/e2e/controls.spec.ts.
//
// - `sensitivityFrom(stored)` is the sensitivity for the value stored under
//   `vermazer-3d.sensitivity` (`localStorage.getItem`, so null when nothing is stored). A value
//   that is not a number, or is outside 0.2-3.0, counts as 1.0; one in range is rounded to the
//   nearest step of 0.1.
// - `stepSensitivity(sensitivity, by)` is the sensitivity one step of 0.1 up (`by` 1, the Right
//   arrow while paused) or down (`by` -1, the Left arrow), staying within 0.2-3.0.
//
// Every sensitivity these give is one of the steps 0.2, 0.3, ... 3.0, as the JavaScript number
// k / 10 for a whole number k from 2 to 30, so that it is shown and stored as "1.2", not as
// "1.2000000000000002".

const DEFAULT = 1;

// The 29 steps from 0.2 to 3.0.
const STEPS = Array.from({ length: 29 }, (_, i) => (i + 2) / 10);

describe("3D-4 Sensitivity: the stored value", () => {
  it("is 1.0 when nothing is stored", () => {
    expect(controls.sensitivityFrom(null)).toBe(DEFAULT);
  });

  it.each([
    ["an empty string", ""],
    ["a word", "abc"],
    ["NaN", "NaN"],
    ["undefined", "undefined"],
    ["null as text", "null"],
    ["a number followed by letters", "1.5abc"],
    ["true", "true"],
    ["a list", "[1.5]"],
  ])("is 1.0 for %s, which is not a number", (_name, stored) => {
    expect(controls.sensitivityFrom(stored)).toBe(DEFAULT);
  });

  it.each([
    "0",
    "-1",
    "-0.5",
    "0.1",
    "0.19",
    "0.16",
    "3.01",
    "3.04",
    "3.1",
    "4",
    "10",
    "Infinity",
    "-Infinity",
    "1e9",
  ])("is 1.0 for %s, which is outside 0.2-3.0", (stored) => {
    expect(controls.sensitivityFrom(stored)).toBe(DEFAULT);
  });

  it.each(STEPS.map((step) => [String(step), step]))(
    "is %s for the step %s stored",
    (stored, step) => {
      expect(controls.sensitivityFrom(stored)).toBe(step);
    },
  );

  it.each([
    ["0.2", 0.2],
    ["0.21", 0.2],
    ["0.34", 0.3],
    ["0.36", 0.4],
    ["1.0", 1],
    ["1.04", 1],
    ["1.06", 1.1],
    ["1.23456", 1.2],
    ["1.19", 1.2],
    ["2.46", 2.5],
    ["2.96", 3],
    ["3", 3],
    ["3.0", 3],
    ["1.2000000000000002", 1.2],
  ])("rounds %s in range to the nearest step, %s", (stored, step) => {
    expect(controls.sensitivityFrom(stored)).toBe(step);
  });
});

describe("3D-4 Sensitivity: the arrow keys' steps of 0.1", () => {
  it("goes one step up and down from the default", () => {
    expect(controls.stepSensitivity(DEFAULT, 1)).toBe(1.1);
    expect(controls.stepSensitivity(DEFAULT, -1)).toBe(0.9);
  });

  it("goes up from 0.2 to 3.0 through every step, each exactly", () => {
    let sensitivity = 0.2;
    for (const step of STEPS.slice(1)) {
      sensitivity = controls.stepSensitivity(sensitivity, 1);
      expect(sensitivity).toBe(step);
    }
  });

  it("goes down from 3.0 to 0.2 through every step, each exactly", () => {
    let sensitivity = 3;
    for (const step of STEPS.slice(0, -1).reverse()) {
      sensitivity = controls.stepSensitivity(sensitivity, -1);
      expect(sensitivity).toBe(step);
    }
  });

  it("stays at 3.0 going up from it", () => {
    expect(controls.stepSensitivity(3, 1)).toBe(3);
    expect(controls.stepSensitivity(controls.stepSensitivity(3, 1), 1)).toBe(3);
  });

  it("stays at 0.2 going down from it", () => {
    expect(controls.stepSensitivity(0.2, -1)).toBe(0.2);
    expect(
      controls.stepSensitivity(controls.stepSensitivity(0.2, -1), -1),
    ).toBe(0.2);
  });

  it("comes back to where it was after one step up and one down", () => {
    for (const step of STEPS.slice(1, -1)) {
      expect(
        controls.stepSensitivity(controls.stepSensitivity(step, 1), -1),
      ).toBe(step);
    }
  });

  it("steps from a value read from storage", () => {
    expect(controls.stepSensitivity(controls.sensitivityFrom("2.46"), 1)).toBe(
      2.6,
    );
    expect(controls.stepSensitivity(controls.sensitivityFrom("abc"), -1)).toBe(
      0.9,
    );
  });
});
