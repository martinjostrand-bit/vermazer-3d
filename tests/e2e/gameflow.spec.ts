import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  createGame,
  NO_INPUT,
  step,
  type GameState,
} from "../../src/core/state";

// Spec 3D-5 (Flow, Paused overlay, Won and game-over panels, Level and celebration screens), 3
// (Screens, High score), 3.4, 2.8, 2.11, 3D-4 (Pointer lock), 4.3 (`?won=1`), 3D-11 (Stored keys)
// and 3D-12.1 WP 17: the game's flow from the splash through its ends and back. The screens' text,
// keys and fades are unit-tested in tests/unit/screens.test.ts.
//
// The page's elements, each hidden while its screen does not show, their text as HTML text:
// - `#panel`: the won and game-over panel, a line of text for each line;
// - `#level`: the level screen, and `#celebration`: the celebration screen. A row's label and its
//   value are an element each, the label first.
// The splash, the paused overlay and `#hud` are as in the earlier tests.
//
// The tests stop the page's clock (`page.clock`) on the splash, so that the page's frames run
// only when a test calls `frames`, one frame for each step, and no result depends on how fast the
// browser draws. A frame's ticks and the screens' times follow the frame times (4.3, 3.4).
//
// With `?won=1` every level is cleared on its first tick (4.3), so it scores only its bonus,
// 100 for each life and 5 · 300 (2.7): 2000 with the 5 lives of digits 1 and 5, 1700 with the 2
// of digit 9 (2.6). As in tests/e2e/splash.spec.ts, seed 19 at Z9 loses both lives by backing
// into its deadly walls.
//
// WP 18 adds M on the celebration screen (3D-4) to the campaign's test here, as reaching that screen
// takes all 78 levels; the rest of M's tests are in tests/e2e/sound.spec.ts.
//
// 6.3 rule 2, WP 17: this replaces the test in tests/e2e/splash.spec.ts that a game that is over
// returns to the splash (3D-12, until WP 17).

// Each frame is a round trip to the browser, slow on a busy machine with software WebGL.
test.setTimeout(90_000);

const PROMPT = "Click or press Enter to play";
const CONTINUE = "PRESS SPACE TO CONTINUE";
const FRAME = 20;

// The palette's colours (3), as in 3.4.
const ACCENT = "rgb(53, 224, 255)"; // #35e0ff
const SHADE = "rgb(174, 189, 204)"; // #aebdcc
const LIGHT = "rgb(232, 238, 245)"; // #e8eef5
const CELEBRATION = "rgb(255, 216, 74)"; // #ffd84a

// Grants every pointer lock, as controls.spec.ts does, counting the requests. The events come from
// microtasks, which the stopped clock does not hold back.
const GRANT_LOCK = `
  (() => {
    window.__lockRequests = 0;
    let element = null;
    const changed = () =>
      queueMicrotask(() =>
        document.dispatchEvent(new Event("pointerlockchange", { bubbles: true })),
      );
    Object.defineProperty(document, "pointerLockElement", {
      configurable: true,
      get: () => element,
    });
    Element.prototype.requestPointerLock = function () {
      window.__lockRequests += 1;
      element = this;
      changed();
      return Promise.resolve();
    };
    document.exitPointerLock = () => {
      if (element === null) return;
      element = null;
      changed();
    };
  })();
`;

// Waits for the splash and stops the page's clock on it.
async function splashShown(page: Page): Promise<void> {
  await expect(prompt(page)).toBeVisible();
  await page.clock.pauseAt(60_000);
}

// Opens the page on the splash with its clock stopped, and collects its errors.
async function open(page: Page, path: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.install({ time: 0 });
  await page.addInitScript({ content: GRANT_LOCK });
  await page.goto(path);
  await splashShown(page);
  return errors;
}

// Opens the page anew at `path`, keeping what it stored.
async function reopen(page: Page, path: string): Promise<void> {
  await page.clock.resume();
  await page.goto(path);
  await expect(prompt(page)).toBeVisible();
}

// Draws `count` frames, `ms` apart.
async function frames(page: Page, count: number, ms = FRAME): Promise<void> {
  for (let i = 0; i < count; i++) await page.clock.fastForward(ms);
}

// Draws frames `ms` apart until `locator` shows, `most` ms at the most, and gives the time taken.
async function framesUntil(
  page: Page,
  locator: Locator,
  ms = FRAME,
  most = 2000,
): Promise<number> {
  let taken = 0;
  while (taken < most && !(await locator.isVisible())) {
    await page.clock.fastForward(ms);
    taken += ms;
  }
  await expect(locator).toBeVisible();
  return taken;
}

function prompt(page: Page): Locator {
  return page.getByText(PROMPT, { exact: true });
}

function paused(page: Page): Locator {
  return page.getByText("Paused", { exact: true });
}

function panel(page: Page): Locator {
  return page.locator("#panel");
}

function level(page: Page): Locator {
  return page.locator("#level");
}

function celebration(page: Page): Locator {
  return page.locator("#celebration");
}

function hud(page: Page): Locator {
  return page.locator("#hud");
}

function lockRequests(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __lockRequests: number }).__lockRequests,
  );
}

function locked(page: Page): Promise<boolean> {
  return page.evaluate(() => document.pointerLockElement !== null);
}

async function type(page: Page, skill: string): Promise<void> {
  for (const key of skill.toLowerCase()) await page.keyboard.press(key);
}

// Expects a line of `#panel` with the game's score and one with the best score, after its first
// line `first`, and "New best!" or not.
async function expectPanel(
  page: Page,
  first: string,
  score: number,
  best: number,
  newBest: boolean,
): Promise<void> {
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveText(
    new RegExp(
      `^\\s*${first}[^]*score\\D*${score}(?!\\d)[^]*best\\D*${best}(?!\\d)`,
      "i",
    ),
    { useInnerText: true },
  );
  if (newBest) await expect(panel(page)).toContainText("New best!");
  else await expect(panel(page)).not.toContainText("New best!");
}

// Expects the splash with the skill level `skill`, its best score and the best campaign score.
async function expectSplash(
  page: Page,
  skill: string,
  best: number,
  campaignBest: number,
): Promise<void> {
  await expect(prompt(page)).toBeVisible();
  await expect(
    page.getByText(`Space: campaign A1 to Z9, best ${campaignBest}`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const text = (await page.locator("body").innerText()).replace(
        /Space: campaign A1 to Z9, best \d+/i,
        "",
      );
      return /\b([A-Z][1-9])\b[^]*?[Bb]est\D*(\d+)/.exec(text)?.slice(1);
    })
    .toEqual([skill, String(best)]);
  for (const other of [panel(page), level(page), celebration(page), hud(page)])
    await expect(other).toBeHidden();
  await expect(paused(page)).toBeHidden();
}

// The page's stored keys and values.
function stored(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => ({ ...localStorage }));
}

// Loses the game of seed 19 at Z9 just started: backs into its walls until the panel shows.
async function loseAllLives(page: Page): Promise<void> {
  await page.keyboard.down("s");
  await framesUntil(page, panel(page), 250, 20_000);
  await page.keyboard.up("s");
}

// The opacity an element is drawn with: its own times its ancestors'.
function drawnOpacity(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    let opacity = 1;
    for (let at: Element | null = element; at; at = at.parentElement) {
      opacity *= Number(getComputedStyle(at).opacity);
    }
    return opacity;
  });
}

// Expects the level screen after level number `n` at `skill`, cleared with `?won=1`.
async function expectLevel(
  page: Page,
  n: number,
  skill: string,
  points: number,
  total: number,
): Promise<void> {
  await expect(level(page)).toHaveText(
    new RegExp(
      [
        `LEVEL ${skill} CLEARED`,
        `LEVEL ${n} OF 78`,
        "Enemies killed\\s+0",
        "Nests destroyed\\s+0",
        "Time\\s+0:00",
        "Shots fired\\s+0",
        `Level points\\s+${points}`,
        `Total points\\s+${total}`,
        CONTINUE,
      ].join("\\s+"),
    ),
    { useInnerText: true },
  );
}

test.describe("3D-5 Flow: a lost game, by keyboard only", () => {
  test("splash → lose all lives → game over → play again with Enter and with R → Esc to the splash", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19");
    await type(page, "Z9");
    await page.keyboard.press("Enter");
    await expect(prompt(page)).toBeHidden();
    await expect(panel(page)).toBeHidden();

    for (const again of ["Enter", "r"]) {
      await loseAllLives(page);
      await expectPanel(page, "Game over", 0, 0, false);
      await expect(prompt(page)).toBeHidden();
      await expect(paused(page)).toBeHidden();

      // A new game at the same skill level, with its 2 lives.
      await page.keyboard.press(again);
      await frames(page, 2);
      await expect(panel(page)).toBeHidden();
      await expect(prompt(page)).toBeHidden();
      await expect(paused(page)).toBeHidden();
      await expect(hud(page)).toHaveText(/(?<!\w)2(?!\w)[^]*(?<!\w)Z9(?!\w)/);
    }

    await loseAllLives(page);
    await page.keyboard.press("Escape");
    await frames(page, 2);
    await expectSplash(page, "Z9", 0, 0);
    expect(errors).toEqual([]);
  });
});

test.describe("3D-5 Won and game-over panels: scores and the high score (3)", () => {
  test("a won game shows its score as a new best, which the splash shows for its skill level only, also after a reload", async ({
    page,
  }) => {
    const errors = await open(page, "/?won=1");
    await expectSplash(page, "A1", 0, 0);
    await page.keyboard.press("Enter");
    await framesUntil(page, panel(page));
    await expectPanel(page, "You won", 2000, 2000, true);
    await expect(prompt(page)).toBeHidden();

    // The same score again is not strictly higher.
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeHidden();
    await framesUntil(page, panel(page));
    await expectPanel(page, "You won", 2000, 2000, false);

    await page.keyboard.press("Escape");
    await frames(page, 2);
    await expectSplash(page, "A1", 2000, 0);
    await type(page, "C");
    await expectSplash(page, "C1", 0, 0);

    await reopen(page, "/");
    await expectSplash(page, "A1", 2000, 0);
    for (const name of Object.keys(await stored(page))) {
      expect(name.startsWith("vermazer-3d.")).toBe(true);
    }
    expect(errors).toEqual([]);
  });

  // At C9 the game of seed 55, standing still with fire held from its first tick, kills a Mazerat
  // and then loses both lives. The core plays the same game here, for its score.
  test("a lost game's score is stored too", async ({ page }) => {
    let game: GameState = createGame(55, "C9");
    while (!game.gameOver && game.ticks < 5000) {
      game = step(game, { ...NO_INPUT, fire: true });
    }
    expect(game.gameOver).toBe(true);
    expect(game.score).toBeGreaterThan(0);

    await open(page, "/?seed=55");
    await type(page, "C9");
    await page.keyboard.press("Enter");
    await page.keyboard.down("Space");
    await framesUntil(page, panel(page), 250, 90_000);
    await page.keyboard.up("Space");
    await expectPanel(page, "Game over", game.score, game.score, true);
    await reopen(page, "/");
    await expectSplash(page, "C9", game.score, 0);
  });

  test("a lower score leaves the best as it was", async ({ page }) => {
    await open(page, "/?won=1");
    await type(page, "Z9");
    await page.keyboard.press("Enter");
    await framesUntil(page, panel(page));
    await expectPanel(page, "You won", 1700, 1700, true);

    await reopen(page, "/?seed=19");
    await page.clock.pauseAt(120_000);
    await page.keyboard.press("Enter");
    await loseAllLives(page);
    await expectPanel(page, "Game over", 0, 1700, false);
    await reopen(page, "/");
    await expectSplash(page, "Z9", 1700, 0);
  });

  test("works when storage is not available", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get: () => {
          throw new DOMException("Storage is not available", "SecurityError");
        },
      });
    });
    const errors = await open(page, "/?won=1");
    await page.keyboard.press("Enter");
    await framesUntil(page, panel(page));
    await expect(panel(page)).toHaveText(/You won[^]*2000/);
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeHidden();
    await framesUntil(page, panel(page));
    await page.keyboard.press("Escape");
    await expect(prompt(page)).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("3D-5 Won and game-over panels: only Enter, R and Esc act", () => {
  // A new game would score the same 2000, and so take "New best!" away.
  test("other keys, a click and the auto-repeat of Enter leave the panel as it is", async ({
    page,
  }) => {
    await open(page, "/?won=1");
    await page.keyboard.down("Enter");
    await framesUntil(page, panel(page));
    await expectPanel(page, "You won", 2000, 2000, true);
    // Playwright sends a second keydown of a key already down with `repeat` set.
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const requests = await lockRequests(page);
    for (const key of ["p", "q", "Space", "k", "5", "ArrowRight"]) {
      await page.keyboard.press(key);
    }
    const size = page.viewportSize();
    if (size === null) throw new Error("no viewport");
    await page.mouse.click(8, size.height - 8);
    await frames(page, 5);
    await expectPanel(page, "You won", 2000, 2000, true);
    await expect(paused(page)).toBeHidden();
    await expect(prompt(page)).toBeHidden();
    // The lock would take Esc from the page (3D-4).
    expect(await lockRequests(page)).toBe(requests);

    await page.keyboard.press("Escape");
    await expectSplash(page, "A1", 2000, 0);
  });
});

test.describe("3D-4 Pointer lock: a game's end exits it, and does not pause", () => {
  for (const [name, path, skill, shown] of [
    ["a won game", "/?won=1", "A1", panel],
    ["a game that is over", "/?seed=19", "Z9", panel],
    ["a cleared campaign level", "/?won=1", undefined, level],
  ] as const) {
    test(name, async ({ page }) => {
      await open(page, path);
      if (skill !== undefined) await type(page, skill);
      await page.keyboard.press(skill === undefined ? "Space" : "Enter");
      expect(await locked(page)).toBe(true);
      await page.keyboard.down("s");
      await framesUntil(page, shown(page), 250, 20_000);
      await page.keyboard.up("s");
      expect(await locked(page)).toBe(false);
      await expect(paused(page)).toBeHidden();
      await frames(page, 2, 600);
      await expect(paused(page)).toBeHidden();
      await expect(shown(page)).toBeVisible();

      // The next game or level requests it again.
      await page.keyboard.press("Enter");
      await expect(shown(page)).toBeHidden();
      expect(await locked(page)).toBe(true);
      await expect(paused(page)).toBeHidden();
    });
  }
});

test.describe("3D-5 Paused overlay: Q quits to the splash", () => {
  test("shows its line, and Q goes to the splash, storing no score and leaving the skill level", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19");
    await type(page, "K5");
    await page.keyboard.press("Enter");
    await frames(page, 3);
    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    await expect(
      page.getByText("Click or P to resume, Q to quit", { exact: true }),
    ).toBeVisible();
    const before = await stored(page);
    await page.keyboard.press("q");
    await frames(page, 2);
    await expectSplash(page, "K5", 0, 0);
    expect(await stored(page)).toEqual(before);

    // A new game starts, and is not paused; a capital Q quits too.
    await page.keyboard.press("Enter");
    await frames(page, 2);
    await expect(prompt(page)).toBeHidden();
    await expect(paused(page)).toBeHidden();
    await page.keyboard.press("p");
    await page.keyboard.press("Shift+Q");
    await frames(page, 2);
    await expectSplash(page, "K5", 0, 0);
    expect(errors).toEqual([]);
  });

  test("Q does nothing while playing, nor by its auto-repeat while paused", async ({
    page,
  }) => {
    await open(page, "/?seed=19");
    await page.keyboard.press("Enter");
    await frames(page, 2);
    await page.keyboard.down("q");
    await frames(page, 2);
    await expect(prompt(page)).toBeHidden();
    await expect(hud(page)).toBeVisible();
    await page.keyboard.press("p");
    await page.keyboard.down("q");
    await page.keyboard.up("q");
    await frames(page, 2);
    await expect(paused(page)).toBeVisible();
    await expect(prompt(page)).toBeHidden();
    // Its own press while paused quits.
    await page.keyboard.press("q");
    await expect(prompt(page)).toBeVisible();
  });

  test("in a campaign, Q stores the campaign score as the best one (2.11)", async ({
    page,
  }) => {
    await open(page, "/?won=1");
    await page.keyboard.press("Space");
    await framesUntil(page, level(page));
    await frames(page, 2, 600);
    // A5 starts at the campaign score, 2000, and is paused before its first tick clears it.
    await page.keyboard.press("Space");
    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("q");
    await frames(page, 2);
    await expectSplash(page, "A1", 0, 2000);
    await reopen(page, "/");
    await expectSplash(page, "A1", 0, 2000);
  });
});

// Seed 19 at A1 has no figure in sight of its start (tests/e2e/controls.spec.ts), so the drawn view
// changes only with the Vermazer.
test.describe("3D-3 Start and respawn, 3D-4 Mouse turning, 3D-5 Flow: a game after one quit with Q", () => {
  // 6.3 rule 6: mouse movement after the last tick before P, then Q and Enter, turned the next game.
  test("starts at its start heading, without the mouse turn left from the game quit", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19");
    // The game's drawing, without the page's text.
    const view = (): Promise<Buffer> =>
      page.locator("#game").screenshot({
        style:
          "* { visibility: hidden !important; } #game { visibility: visible !important; }",
      });
    // The browser may give the page a mouse movement only after `mouse.move` is done. This moves
    // the mouse to column `x` and waits until the page has had the movement: its own listener comes
    // before the one that counts here.
    await page.evaluate(() => {
      const counted = window as unknown as { __mouseX?: number };
      window.addEventListener("mousemove", (event) => {
        counted.__mouseX = event.clientX;
      });
    });
    const moveMouse = async (x: number): Promise<void> => {
      await page.mouse.move(x, 300);
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { __mouseX?: number }).__mouseX,
          ),
        )
        .toBe(x);
    };
    await moveMouse(100);
    await page.keyboard.press("Enter");
    await expect(prompt(page)).toBeHidden();
    await frames(page, 3);
    expect(await locked(page)).toBe(true);
    // The last frame drawn, once it shows.
    let start = await view();
    await expect
      .poll(async () => {
        const last = start;
        await page.waitForTimeout(200);
        start = await view();
        return start.equals(last);
      })
      .toBe(true);

    // With the lock, the mouse turns the game played.
    await moveMouse(400);
    await frames(page, 3);
    await expect.poll(async () => (await view()).equals(start)).toBe(false);

    // No frame, and so no tick, runs between this movement and the next game.
    await moveMouse(800);
    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("q");
    await expect(prompt(page)).toBeVisible();
    await page.keyboard.press("Enter");
    await frames(page, 3);
    await expect(prompt(page)).toBeHidden();
    await expect(paused(page)).toBeHidden();
    await expect.poll(async () => (await view()).equals(start)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe("3D-5 Level screen (3.4, 2.11)", () => {
  test("with ?won=1, Space on the splash leads through the level screens to the next levels, and Esc to the splash with the best campaign score", async ({
    page,
  }) => {
    const errors = await open(page, "/?won=1");
    await type(page, "K7");
    await page.keyboard.press("Space");
    await expect(prompt(page)).toBeHidden();
    let total = 0;
    for (const [n, skill, points] of [
      [1, "A1", 2000],
      [2, "A5", 2000],
      [3, "A9", 1700],
      [4, "B1", 2000],
    ] as const) {
      total += points;
      await framesUntil(page, level(page));
      await expectLevel(page, n, skill, points, total);
      for (const other of [panel(page), prompt(page), paused(page), hud(page)])
        await expect(other).toBeHidden();
      await frames(page, 2, 600);
      if (n === 4) break;
      await page.keyboard.press(n === 1 ? "Space" : "Enter");
      await expect(level(page)).toBeHidden();
    }
    await page.keyboard.press("Escape");
    await frames(page, 2);
    // Neither the skill level shown nor any skill level's best score changes (2.11).
    await expectSplash(page, "K7", 0, total);
    await type(page, "A1");
    await expectSplash(page, "A1", 0, total);
    await reopen(page, "/");
    await expectSplash(page, "A1", 0, total);

    // A campaign left with a lower score keeps the best one.
    await reopen(page, "/?won=1");
    await page.clock.pauseAt(300_000);
    await page.keyboard.press("Space");
    await framesUntil(page, level(page));
    await page.keyboard.press("Escape");
    await expectSplash(page, "A1", 0, total);
    expect(errors).toEqual([]);
  });

  test("shows 600 ms after the clear, while no key does anything", async ({
    page,
  }) => {
    await open(page, "/?won=1");
    await page.keyboard.press("Space");
    // The first frame drawn after the clearing tick has its score in the HUD.
    await framesUntil(page, hud(page).filter({ hasText: /\b2000\b/ }));
    for (const key of ["p", "q", "Space", "Enter", "r", "Escape"]) {
      await page.keyboard.press(key);
    }
    await expect(paused(page)).toBeHidden();
    await expect(prompt(page)).toBeHidden();
    const taken = await framesUntil(page, level(page));
    expect(taken).toBeGreaterThanOrEqual(600);
    expect(taken).toBeLessThanOrEqual(600 + 2 * FRAME);
    await expectLevel(page, 1, "A1", 2000, 2000);
  });

  test("Space and Enter act from 500 ms, and not by their auto-repeat", async ({
    page,
  }) => {
    await open(page, "/?won=1");
    await page.keyboard.press("Space");
    await framesUntil(page, level(page));
    // Its time 0 is this frame or the next one.
    await page.keyboard.press("Enter");
    await frames(page, 23);
    await page.keyboard.press("Enter");
    await page.keyboard.down("Space");
    await expect(level(page)).toBeVisible();
    await frames(page, 5);
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await frames(page, 2);
    await expectLevel(page, 1, "A1", 2000, 2000);
    await page.keyboard.press("Space");
    await framesUntil(page, level(page).filter({ hasText: "LEVEL 2 OF 78" }));
  });

  test("fades its rows in, blinks its prompt and uses the colours of 3.4", async ({
    page,
  }) => {
    await open(page, "/?won=1");
    await page.keyboard.press("Space");
    await framesUntil(page, level(page));
    const label = (text: string): Locator =>
      level(page).getByText(text, { exact: true });
    await frames(page, 1);
    expect(await drawnOpacity(label("Enemies killed"))).toBe(0);
    expect(await drawnOpacity(label("Total points"))).toBe(0);
    expect(await drawnOpacity(label("LEVEL A1 CLEARED"))).toBe(1);
    // The first row is whole at 450 ms, and the last begins at 950 ms.
    await frames(page, 35);
    expect(await drawnOpacity(label("Enemies killed"))).toBe(1);
    expect(await drawnOpacity(label("Total points"))).toBe(0);
    await frames(page, 30);
    expect(await drawnOpacity(label("Total points"))).toBe(1);

    const seen: number[] = [];
    for (let i = 0; i < 18; i++) {
      seen.push(await drawnOpacity(label(CONTINUE)));
      await frames(page, 1, 100);
    }
    expect(Math.min(...seen)).toBeLessThan(0.3);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0.15 - 0.001);
    expect(Math.max(...seen)).toBeGreaterThan(0.85);

    for (const [locator, colour] of [
      [label("LEVEL A1 CLEARED"), ACCENT],
      [label("LEVEL 1 OF 78"), SHADE],
      [label("Level points"), SHADE],
      [label("2000").first(), LIGHT],
      [label("Total points"), ACCENT],
      [label("2000").last(), ACCENT],
      [label(CONTINUE), ACCENT],
    ] as const) {
      await expect(locator).toHaveCSS("color", colour);
    }
  });
});

test.describe("3D-5 Celebration screen (3.4, 2.11)", () => {
  test("shows the totals after Z9, stores the best campaign score, and Space goes to the splash", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // 26 letters, with 2000 for each of the digits 1 and 5 and 1700 for 9.
    const total = 26 * 5700;
    const errors = await open(page, "/?won=1");
    await page.keyboard.press("Space");
    for (let n = 1; n < 78; n++) {
      const cleared = level(page).filter({ hasText: `LEVEL ${n} OF 78` });
      await framesUntil(page, cleared, 650, 5000);
      await frames(page, 2, 600);
      await page.keyboard.press("Space");
    }
    await framesUntil(page, celebration(page), 650, 5000);
    await expect(level(page)).toBeHidden();
    await expect(celebration(page)).toHaveText(
      new RegExp(
        [
          "CAMPAIGN COMPLETE",
          "Levels cleared\\s+78",
          "Enemies killed\\s+0",
          "Nests destroyed\\s+0",
          "Time\\s+0:00",
          "Shots fired\\s+0",
          `Total points\\s+${total}`,
          "New best!",
          CONTINUE,
        ].join("\\s+"),
      ),
      { useInnerText: true },
    );
    await expect(
      celebration(page).getByText("CAMPAIGN COMPLETE", { exact: true }),
    ).toHaveCSS("color", CELEBRATION);
    // Stored when the screen is shown, not when it is left.
    const scores = await stored(page);
    expect(Object.values(scores)).toContain(String(total));

    // Spec 3D-4 and 3.4, WP 18: M toggles mute here too, which is stored (3.2), and the screen stays.
    const others = async (): Promise<Record<string, string>> =>
      Object.fromEntries(
        Object.entries(await stored(page)).filter(
          ([key, value]) => scores[key] !== value,
        ),
      );
    await page.keyboard.press("m");
    const muted = await others();
    expect(Object.keys(muted)).toHaveLength(1);
    await page.keyboard.press("m");
    expect(await others()).not.toEqual(muted);
    await expect(celebration(page)).toBeVisible();

    // Space does nothing before 500 ms.
    await page.keyboard.press("Space");
    await expect(celebration(page)).toBeVisible();
    await frames(page, 2, 600);
    await page.keyboard.press("Space");
    await frames(page, 2);
    await expectSplash(page, "A1", 0, total);
    expect(errors).toEqual([]);
  });
});
