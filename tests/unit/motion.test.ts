import { describe, expect, it } from "vitest";
import type { Point } from "../../src/core/grid";
import type { Ghost } from "../../src/core/ghosts";
import type { Mazerat } from "../../src/core/mazerats";
import type { Shot } from "../../src/core/shots";
import { createGame, type GameState, type Slide } from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as view from "../../src/render/view";

// Spec 3D-6 (Motion), 3 (Motion), 3D-11 (Modules: `motion` keeps the slides of Mazerats, ghosts
// and Mazerat shots) and 3D-12.1 WP 12: where the figures are drawn between steps, from a pure
// function in `src/render/view.ts`:
//
// - `figuresView(previous, current, alpha)` is where the figures are drawn in a frame drawn
//   `alpha` of a tick (0 <= alpha <= 1) after the tick that made `current`, `previous` being the
//   state one tick before it, as for `cameraView`. It returns
//   `{ mazerats, ghosts, mazeratShots, shots }`, one entry for each of `current.mazerats`,
//   `current.ghosts`, `current.mazeratShots` and `current.shots` (the Vermazer's), in the same
//   order. Each entry has at least `x` and `y`: the top-left corner of the figure's footprint
//   where it is drawn, in cells on the map, in any copy of the maze (so they are compared here
//   modulo the maze's size). Entries may have more fields.
//
// What the spec fixes:
// - Mazerats, ghosts and Mazerats' shots, which move on the grid, are drawn sliding at an even
//   speed from the cell of their last step to their current cell, arriving when their next step
//   is due (3, Motion). The game state keeps that step in `current.motion` (one entry per figure,
//   in the figures' order, undefined for one not sliding): `from`, the cell it stepped from; and,
//   in `current`, `age` ticks have run since the tick of the step, of the `ticks` from that step
//   to the next. So in a frame `alpha` of a tick after `current`, it has slid (age + alpha) /
//   ticks of the way: on the tick of a step, at alpha 0, it is drawn where it stepped from, as
//   the camera is drawn at the position of the tick before (3D-6, Camera); and it arrives as its
//   next step begins. A figure with no slide (a new Mazerat, ghost or shot, which appears in
//   place, or one that has arrived) is drawn where it is.
// - A move across a maze edge slides the short way (3, Motion).
// - The Vermazer's shots, which move freely, are drawn at their positions interpolated between
//   the last two ticks (3D-6, Motion): from their place in `previous` to their place in
//   `current`, the short way across a maze edge, a shot being the same shot in both when it has
//   the same `number` (3: each of the Vermazer's shots is numbered in its game). A new shot, not
//   in `previous`, appears in place.

const W = 256; // the maze's size, 2.10
const H = 240;
const CLOSE = 1e-9;

function mod(n: number, size: number): number {
  return ((n % size) + size) % size;
}

function apart(a: number, b: number, size: number): number {
  const d = mod(a - b, size);
  return Math.min(d, size - d);
}

function expectAt(
  drawn: Point | undefined,
  x: number,
  y: number,
  what: string,
): void {
  expect(drawn, `${what}: drawn`).toBeDefined();
  const at = drawn ?? { x: NaN, y: NaN };
  expect(apart(at.x, x, W), `${what}: x ${at.x}, expected ${x}`).toBeLessThan(
    CLOSE,
  );
  expect(apart(at.y, y, H), `${what}: y ${at.y}, expected ${y}`).toBeLessThan(
    CLOSE,
  );
}

// A game state some ticks into a game, with nothing in it but what a test puts there.
const GAME: GameState = {
  ...createGame(1),
  nests: [],
  ticks: 50,
};

function mazerat(x: number, y: number, id = 1): Mazerat {
  return { x, y, dx: 1, dy: 0, turn: 1, wait: 5, id };
}

function ghost(x: number, y: number, id = 1): Ghost {
  return { x, y, dx: 0, dy: 1, turn: 1, straight: false, wait: 2, id };
}

function slide(from: Point, ticks: number, age: number): Slide {
  return { from, ticks, age };
}

function withMazerats(
  mazerats: Mazerat[],
  slides: (Slide | undefined)[],
): GameState {
  return {
    ...GAME,
    mazerats,
    motion: { ...GAME.motion, mazerats: slides },
  };
}

describe("3D-6 Motion: a Mazerat slides between steps", () => {
  it.each([0, 0.3, 1])(
    "is drawn where it is when it is not sliding, at %s of a tick",
    (alpha) => {
      const state = withMazerats([mazerat(100, 60)], [undefined]);
      const drawn = view.figuresView(state, state, alpha);
      expect(drawn.mazerats).toHaveLength(1);
      expectAt(drawn.mazerats[0], 100, 60, "Mazerat");
    },
  );

  it.each([
    [0, 0, 99],
    [0, 0.5, 99.05],
    [0, 1, 99.1],
    [4, 0, 99.4],
    [4, 0.5, 99.45],
    [8, 0.25, 99.825],
    [9, 0, 99.9],
    [9, 1, 100],
  ])(
    "a step right from x = 99, 10 ticks before its next, %s ticks on and %s of a tick later is drawn at x = %s",
    (age, alpha, x) => {
      const state = withMazerats(
        [mazerat(100, 60)],
        [slide({ x: 99, y: 60 }, 10, age)],
      );
      expectAt(
        view.figuresView(state, state, alpha).mazerats[0],
        x,
        60,
        "Mazerat",
      );
    },
  );

  it("a diagonal step slides on both axes at once, at an even speed", () => {
    // A diagonal step kept on the keep chance waits 13 ticks (2.4).
    const state = withMazerats(
      [mazerat(100, 60)],
      [slide({ x: 99, y: 61 }, 13, 6)],
    );
    const f = 6.5 / 13;
    expectAt(
      view.figuresView(state, state, 0.5).mazerats[0],
      99 + f,
      61 - f,
      "Mazerat",
    );
  });

  it.each([
    [
      "east across the right edge",
      { x: 255, y: 60 },
      { x: 0, y: 60 },
      255.5,
      60,
    ],
    ["west across the left edge", { x: 0, y: 60 }, { x: 255, y: 60 }, -0.5, 60],
    [
      "south across the bottom edge",
      { x: 30, y: 239 },
      { x: 30, y: 0 },
      30,
      239.5,
    ],
    ["north across the top edge", { x: 30, y: 0 }, { x: 30, y: 239 }, 30, -0.5],
    [
      "south-east across the corner",
      { x: 255, y: 239 },
      { x: 0, y: 0 },
      255.5,
      239.5,
    ],
  ])("a step %s slides the short way", (_name, from, to, x, y) => {
    const state = withMazerats([mazerat(to.x, to.y)], [slide(from, 10, 4)]);
    expectAt(view.figuresView(state, state, 1).mazerats[0], x, y, "Mazerat");
  });

  it("draws each Mazerat by its own slide, in the order of the game state", () => {
    const state = withMazerats(
      [mazerat(10, 10, 1), mazerat(50, 20, 2), mazerat(80, 30, 3)],
      [
        slide({ x: 9, y: 10 }, 10, 0),
        undefined,
        slide({ x: 80, y: 31 }, 10, 5),
      ],
    );
    const drawn = view.figuresView(state, state, 0.5).mazerats;
    expect(drawn).toHaveLength(3);
    expectAt(drawn[0], 9.05, 10, "first");
    expectAt(drawn[1], 50, 20, "second");
    expectAt(drawn[2], 80, 30.45, "third");
  });

  it("draws none for a game with no Mazerats", () => {
    expect(view.figuresView(GAME, GAME, 0.5).mazerats).toEqual([]);
  });
});

describe("3D-6 Motion: a ghost slides between steps", () => {
  function withGhosts(ghosts: Ghost[], slides: (Slide | undefined)[]) {
    return { ...GAME, ghosts, motion: { ...GAME.motion, ghosts: slides } };
  }

  it("is drawn where it is when it is not sliding (a new ghost appears in place)", () => {
    const state = withGhosts([ghost(40, 50)], [undefined]);
    expect(view.figuresView(state, state, 0).ghosts).toHaveLength(1);
    expectAt(view.figuresView(state, state, 0.7).ghosts[0], 40, 50, "ghost");
  });

  it.each([
    [0, 0, 49],
    [0, 0.5, 49.1],
    [2, 0.5, 49.5],
    [4, 1, 50],
  ])(
    "a step down from y = 49, 5 ticks before its next, %s ticks on and %s of a tick later is drawn at y = %s",
    (age, alpha, y) => {
      const state = withGhosts(
        [ghost(40, 50)],
        [slide({ x: 40, y: 49 }, 5, age)],
      );
      expectAt(view.figuresView(state, state, alpha).ghosts[0], 40, y, "ghost");
    },
  );

  it("a step across the left edge slides the short way", () => {
    const state = withGhosts([ghost(255, 50)], [slide({ x: 0, y: 51 }, 5, 1)]);
    expectAt(
      view.figuresView(state, state, 0.5).ghosts[0],
      -0.3,
      50.7,
      "ghost",
    );
  });
});

describe("3D-6 Motion: a Mazerat's shot slides between steps", () => {
  function withShots(shots: Shot[], slides: (Slide | undefined)[]) {
    return {
      ...GAME,
      mazeratShots: shots,
      motion: { ...GAME.motion, mazeratShots: slides },
    };
  }

  it.each([
    [0, 0, 49],
    [0, 0.5, 49.25],
    [1, 0, 49.5],
    [1, 1, 50],
  ])(
    "a step right from x = 49, 2 ticks before its next, %s ticks on and %s of a tick later is drawn at x = %s",
    (age, alpha, x) => {
      const state = withShots(
        [{ x: 50, y: 40, dx: 1, dy: 0, age: 3 }],
        [slide({ x: 49, y: 40 }, 2, age)],
      );
      expectAt(
        view.figuresView(state, state, alpha).mazeratShots[0],
        x,
        40,
        "shot",
      );
    },
  );

  it("a step that is followed by another on the next tick slides within one tick", () => {
    const state = withShots(
      [{ x: 51, y: 39, dx: 1, dy: -1, age: 5 }],
      [slide({ x: 50, y: 40 }, 1, 0)],
    );
    expectAt(
      view.figuresView(state, state, 0.25).mazeratShots[0],
      50.25,
      39.75,
      "shot",
    );
  });

  it("a new shot, with no slide yet, appears in place", () => {
    // The shot fired on this tick comes after those in flight, and has no slide (3: a new shot
    // appears in place).
    const state = withShots(
      [
        { x: 70, y: 40, dx: -1, dy: 0, age: 2 },
        { x: 20, y: 30, dx: 0, dy: 1 },
      ],
      [slide({ x: 71, y: 40 }, 2, 1)],
    );
    const drawn = view.figuresView(state, state, 0.5).mazeratShots;
    expect(drawn).toHaveLength(2);
    expectAt(drawn[0], 70.25, 40, "shot in flight");
    expectAt(drawn[1], 20, 30, "new shot");
  });
});

describe("3D-6 Motion: the Vermazer's shots are interpolated between the last two ticks", () => {
  function withShots(shots: Shot[], ticks: number): GameState {
    return { ...GAME, shots, ticks };
  }

  function shot(x: number, y: number, number: number): Shot {
    return { x, y, dx: 0.6, dy: 0.8, number };
  }

  it.each([0, 0.25, 0.5, 1])(
    "a shot that moved is drawn %s of the way from its place in the tick before",
    (alpha) => {
      const previous = withShots([shot(10, 20, 3)], 50);
      const current = withShots([shot(10.36, 20.48, 3)], 51);
      expectAt(
        view.figuresView(previous, current, alpha).shots[0],
        10 + alpha * 0.36,
        20 + alpha * 0.48,
        "shot",
      );
    },
  );

  it("matches the shots of the two ticks by their numbers", () => {
    // Shot 2 hit something and is gone; shots 3 and 4 move on; shot 5 is new on this tick.
    const previous = withShots(
      [shot(100, 100, 2), shot(10, 20, 3), shot(50, 60, 4)],
      50,
    );
    const current = withShots(
      [shot(10.6, 20, 3), shot(50, 59.4, 4), shot(30, 30, 5)],
      51,
    );
    const drawn = view.figuresView(previous, current, 0.5).shots;
    expect(drawn).toHaveLength(3);
    expectAt(drawn[0], 10.3, 20, "shot 3");
    expectAt(drawn[1], 50, 59.7, "shot 4");
    expectAt(drawn[2], 30, 30, "new shot 5, in place");
  });

  it.each([0, 0.5, 1])(
    "a new shot appears in place, at %s of a tick",
    (alpha) => {
      const previous = withShots([], 50);
      const current = withShots([shot(12, 14, 1)], 51);
      expectAt(
        view.figuresView(previous, current, alpha).shots[0],
        12,
        14,
        "shot",
      );
    },
  );

  it.each([
    ["east across the right edge", 255.7, 100, 0.3, 100, 256, 100],
    ["west across the left edge", 0.2, 100, 255.6, 100, 255.9, 100],
    ["south across the bottom edge", 100, 239.9, 100, 0.5, 100, 240.2],
    ["north across the top edge", 100, 0.1, 100, 239.5, 100, -0.2],
  ])(
    "a shot moving %s is interpolated the short way",
    (_name, x0, y0, x1, y1, x, y) => {
      const previous = withShots([shot(x0, y0, 7)], 50);
      const current = withShots([shot(x1, y1, 7)], 51);
      expectAt(view.figuresView(previous, current, 0.5).shots[0], x, y, "shot");
    },
  );

  it("a shot that bounced is drawn between its two places, as any other", () => {
    // Blocked on x, the shot kept its place on that axis and moved on y (3D-3, Walls).
    const previous = withShots(
      [{ x: 40, y: 40, dx: 0.6, dy: 0.8, number: 9 }],
      50,
    );
    const current = withShots(
      [{ x: 40, y: 40.48, dx: -0.6, dy: 0.8, number: 9, bounced: true }],
      51,
    );
    expectAt(
      view.figuresView(previous, current, 0.5).shots[0],
      40,
      40.24,
      "shot",
    );
  });

  it("draws none when no shot is in flight", () => {
    const previous = withShots([shot(10, 20, 3)], 50);
    expect(view.figuresView(previous, GAME, 0.5).shots).toEqual([]);
  });
});

describe("3D-6 Motion: the figures view leaves the game alone", () => {
  it("does not change the states it is given", () => {
    const previous: GameState = {
      ...withMazerats([mazerat(255, 60)], [slide({ x: 254, y: 60 }, 10, 3)]),
      shots: [{ x: 255.8, y: 3, dx: 1, dy: 0, number: 1 }],
    };
    const current: GameState = {
      ...withMazerats([mazerat(0, 60)], [slide({ x: 255, y: 60 }, 10, 0)]),
      shots: [{ x: 0.4, y: 3, dx: 1, dy: 0, number: 1 }],
      ticks: 51,
    };
    const before = structuredClone([previous, current]);
    view.figuresView(previous, current, 0.5);
    expect([previous, current]).toEqual(before);
  });
});
