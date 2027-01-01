import { describe, expect, it } from "vitest";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
} from "../../src/core/state";
import { deathFrame, nextDeathView } from "../../src/render/effects";
// Namespace import, so that a missing export fails these tests one by one.
import * as hud from "../../src/render/hud";
import { cameraView } from "../../src/render/view";

// Spec 3D-7 (Crosshair: When), 3D-6 (Effects: Death and respawn view), 3D-11 (Tests) and 3D-12.1
// WP 19: when the crosshair shows comes from a pure function in `src/render/hud.ts`. Its place and
// look are tested in tests/e2e/crosshair.spec.ts.
//
// - `crosshairShown(state, paused, firstPerson)` is whether the crosshair shows in a frame that
//   draws the game state `state`, with the game paused or not and the camera in first person or
//   not (`deathFrame`'s `firstPerson`, tests/unit/death-view.test.ts). The splash and the screens
//   that have no game under them hide it in the page.

const NEVER = 1_000_000; // a nest's wait that never runs out
const TICK = 1000 / 60;

// A new game whose nests make no Mazerats, so nothing but what a test adds happens to the Vermazer.
function game(own: Partial<GameState> = {}): GameState {
  const base = createGame(4);
  return {
    ...base,
    nests: base.nests.map((n) => ({ ...n, wait: NEVER })),
    ...own,
  };
}

// The same with a Mazerat's shot on the Vermazer, which kills it on the next tick.
function doomed(own: Partial<GameState> = {}): GameState {
  const state = game(own);
  const { x, y } = state.vermazer;
  return {
    ...state,
    mazeratShots: [{ x: x + 1, y: y + 1, dx: 1, dy: 0 }],
  };
}

describe("3D-7 Crosshair, When: in play in first person", () => {
  it("shows from a game's first frame, before any tick, and after its ticks", () => {
    let state = game();
    expect(hud.crosshairShown(state, false, true)).toBe(true);
    for (let i = 0; i < 10; i++) state = step(state, NO_INPUT);
    expect(hud.crosshairShown(state, false, true)).toBe(true);
  });

  it("shows whatever the Vermazer does and aims at", () => {
    const state = game();
    const { x, y } = state.vermazer;
    const firing = step(state, { ...NO_INPUT, fire: true });
    expect(firing.shots, "guard: a shot was fired").toHaveLength(1);
    expect(hud.crosshairShown(firing, false, true), "firing").toBe(true);
    const fast = step(state, { ...NO_INPUT, fast: true });
    expect(hud.crosshairShown(fast, false, true), "Shift held").toBe(true);
    const mazerat = { x: x + 8, y, dx: -1, dy: 0, turn: 1, wait: NEVER, id: 1 };
    const aiming = game({ mazerats: [mazerat as GameState["mazerats"][0]] });
    expect(hud.crosshairShown(aiming, false, true), "aiming").toBe(true);
  });

  it("shows with the last life, with no nest left while enemies are, and in every skill level", () => {
    expect(hud.crosshairShown(game({ lives: 1 }), false, true)).toBe(true);
    expect(hud.crosshairShown(game({ nests: [] }), false, true)).toBe(true);
    for (const skill of ["A1", "M5", "Z9"]) {
      expect(hud.crosshairShown(createGame(4, skill), false, true), skill).toBe(
        true,
      );
    }
  });
});

describe("3D-7 Crosshair, When: hidden otherwise", () => {
  it("while paused, also before the first tick", () => {
    expect(hud.crosshairShown(game(), true, true)).toBe(false);
    const state = step(game(), NO_INPUT);
    expect(hud.crosshairShown(state, true, true)).toBe(false);
    expect(hud.crosshairShown(state, false, true), "resumed").toBe(true);
  });

  it("while the Vermazer is out of play, to the last tick of it", () => {
    for (const respawn of [120, 60, 1]) {
      const state = game({ respawn });
      expect(hud.crosshairShown(state, false, true), `${respawn}`).toBe(false);
    }
  });

  it("while the camera is out of first person, also with the Vermazer in play", () => {
    expect(hud.crosshairShown(game(), false, false)).toBe(false);
  });

  it("when the game is won or a campaign level is cleared", () => {
    const won = step(game({ nests: [] }), NO_INPUT);
    expect(won.cleared, "guard: it is won").toBe(true);
    expect(won.respawn, "guard: in play").toBe(0);
    expect(hud.crosshairShown(won, false, true)).toBe(false);
  });

  it("when the game is over", () => {
    // The last life is lost, and the game is over once the Vermazer would have come back (2.2).
    let over = step(doomed({ lives: 1 }), NO_INPUT);
    expect(over.lives, "guard: no life is left").toBe(0);
    expect(hud.crosshairShown(over, false, true), "the last death").toBe(false);
    for (let i = 0; i < 150; i++) over = step(over, NO_INPUT);
    expect(over.gameOver, "guard: it is over").toBe(true);
    expect(hud.crosshairShown(over, false, true)).toBe(false);
    // By the game's end itself, not only by the death.
    expect(hud.crosshairShown({ ...over, respawn: 0 }, false, true)).toBe(
      false,
    );
  });
});

describe("3D-7 Crosshair, When: from the death until the glide back has ended", () => {
  it("is hidden during the glide out, out of play, the build-up and the glide back, and then shows again", () => {
    let state = doomed();
    let view: ReturnType<typeof nextDeathView>;
    let respawned: number | undefined;
    const seen = new Set<string>();
    // One tick a frame, for the 2 s out of play and the 800 and 600 ms after it.
    for (let frame = 1; frame <= 240; frame++) {
      const before = state;
      const time = frame * TICK;
      state = step(before, NO_INPUT);
      if (before.respawn > 0 && state.respawn === 0) respawned = time;
      view = nextDeathView(view, before, state, time, () => 0.5);
      const { firstPerson } = deathFrame(
        view,
        cameraView(before, state, 1, 0),
        time,
      );
      const shown = hud.crosshairShown(state, false, firstPerson);
      if (respawned === undefined) {
        expect(state.respawn, "guard: out of play").toBeGreaterThan(0);
        expect(shown, `out of play, frame ${frame}`).toBe(false);
        seen.add("out of play");
        continue;
      }
      // The frame at the very end of the glide back is left out, for rounding.
      const ms = time - respawned;
      if (Math.abs(ms - 1400) < 1) continue;
      expect(shown, `${ms} ms after the respawn`).toBe(ms > 1400);
      seen.add(ms < 800 ? "build-up" : ms < 1400 ? "glide back" : "back");
    }
    expect(seen, "guard: every part was seen").toEqual(
      new Set(["out of play", "build-up", "glide back", "back"]),
    );
  });
});
