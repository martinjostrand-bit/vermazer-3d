import { expect, test, type Page } from "@playwright/test";

// Spec 3D-4 (Controls, Pointer lock, Sensitivity, Held inputs, the context menu), 3D-5 (Paused
// overlay; the splash screen, on which Enter starts a game) and 3D-12.1 WP 09. 6.3 rule 2, WP 10:
// the page now opens on the splash screen, so each test starts its game with Enter there.
//
// The page's own pointer lock cannot be taken in a test browser reliably, so before the page's
// scripts run, the test replaces it (`lockScript`): `Element.prototype.requestPointerLock`
// counts the requests in `window.__lockRequests` and then either grants the lock, making
// `document.pointerLockElement` the element and firing `pointerlockchange` at the document, or
// refuses it, firing `pointerlockerror` and returning nothing, as Firefox and Safari do.
// `document.exitPointerLock` lets the lock go with a `pointerlockchange`. `window.__loseLock()`
// takes the lock away as the browser does at Esc, a tab switch or a window blur.
//
// The paused overlay is HTML text over the canvas (3D-5), with "Paused" as one element's whole
// text; its sensitivity setting is the page's one element with the role "slider" (an
// `<input type="range">` or an element with `aria-valuenow`), shown only while paused.
//
// Whether the Vermazer turned is seen in the drawn view: the canvas's screenshot, with every
// element but the canvases hidden, so that only the game's drawing is compared. With no input
// and no figures in sight, the view does not change from frame to frame. Games have nests and
// Mazerats from WP 12 on (3D-12), so the tests play seed 19 at A1: there, with the Vermazer
// where it starts, no nest, Mazerat, ghost or shot comes within 66 cells of it in the first two
// minutes, and nothing beyond 60 cells is drawn (3D-6, fog). 6.3 rule 2, WP 12: the tests played
// seed 4242, which the interim walk (3D-12, until WP 12) kept empty.

const SENSITIVITY_KEY = "vermazer-3d.sensitivity";

function lockScript(grant: boolean): string {
  return `
    (() => {
      window.__lockRequests = 0;
      let element = null;
      const fire = (type) =>
        setTimeout(() => document.dispatchEvent(new Event(type, { bubbles: true })), 0);
      Object.defineProperty(document, "pointerLockElement", {
        configurable: true,
        get: () => element,
      });
      Element.prototype.requestPointerLock = function () {
        window.__lockRequests += 1;
        if (${String(grant)}) {
          element = this;
          fire("pointerlockchange");
          return Promise.resolve();
        }
        fire("pointerlockerror");
        return undefined;
      };
      document.exitPointerLock = () => {
        if (element !== null) {
          element = null;
          fire("pointerlockchange");
        }
      };
      window.__loseLock = () => {
        element = null;
        document.dispatchEvent(new Event("pointerlockchange", { bubbles: true }));
      };
      window.__contextMenus = [];
      window.addEventListener("contextmenu", (event) =>
        setTimeout(() => window.__contextMenus.push(event.defaultPrevented), 0),
      );
    })();
  `;
}

// Hides everything but the canvases while a screenshot is taken.
const ONLY_CANVAS =
  "* { visibility: hidden !important; } canvas { visibility: visible !important; }";

interface TestWindow {
  __lockRequests: number;
  __loseLock: () => void;
  __contextMenus: boolean[];
}

const PROMPT = "Click or press Enter to play";

// Starts a game from the splash screen with Enter (3D-5), and waits until the splash has gone.
async function startGame(page: Page): Promise<void> {
  await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
}

// Opens the page with the pointer lock granted or refused, starts a game, and collects its
// errors.
async function open(
  page: Page,
  grant: boolean,
  path = "/?seed=19",
): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript({ content: lockScript(grant) });
  await page.goto(path);
  await expect(page.locator("canvas").first()).toBeVisible();
  await startGame(page);
  return errors;
}

// Waits until the page has asked for the lock, which the test refused.
async function expectRefused(page: Page): Promise<void> {
  await expect.poll(() => lockRequests(page)).toBeGreaterThanOrEqual(1);
  expect(await locked(page)).toBe(false);
}

function lockRequests(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as TestWindow).__lockRequests);
}

function locked(page: Page): Promise<boolean> {
  return page.evaluate(() => document.pointerLockElement !== null);
}

function paused(page: Page) {
  return page.getByText("Paused", { exact: true });
}

// The game's drawing, without the page's text.
function shot(page: Page): Promise<Buffer> {
  return page
    .locator("canvas")
    .first()
    .screenshot({ style: ONLY_CANVAS, animations: "disabled" });
}

// The game's view once it has stopped changing: two screenshots in a row, 200 ms apart, the same.
// They are taken once the game's first frame is drawn, which fills the HUD: until then the canvas
// holds the splash's last frame, which stays the same too when frames come rarely.
async function steadyView(page: Page): Promise<Buffer> {
  await expect(page.locator("#hud")).toHaveText(/\S/, { timeout: 10_000 });
  let last = await shot(page);
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(200);
        const next = await shot(page);
        const same = next.equals(last);
        last = next;
        return same;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  return last;
}

// Waits until the view differs from `before`.
async function expectViewChangedFrom(
  page: Page,
  before: Buffer,
): Promise<void> {
  await expect
    .poll(async () => (await shot(page)).equals(before), { timeout: 5_000 })
    .toBe(false);
}

// Expects the view to stay as `before` for a while.
async function expectViewStill(page: Page, before: Buffer): Promise<void> {
  await page.waitForTimeout(500);
  expect((await shot(page)).equals(before)).toBe(true);
}

// The sensitivity the paused overlay's slider shows.
async function sliderValue(page: Page): Promise<number> {
  const slider = page.getByRole("slider");
  await expect(slider).toBeVisible();
  return Number(
    await slider.evaluate(
      (element) =>
        (element as HTMLInputElement).value ??
        element.getAttribute("aria-valuenow"),
    ),
  );
}

function storedSensitivity(page: Page): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(key), SENSITIVITY_KEY);
}

async function pause(page: Page): Promise<void> {
  await page.keyboard.press("p");
  await expect(paused(page)).toBeVisible();
}

test.describe("3D-4 Pointer lock: starting a game requests it", () => {
  test("starting a game from the splash requests the lock and plays with it", async ({
    page,
  }) => {
    await open(page, true);
    await expect.poll(() => lockRequests(page)).toBeGreaterThanOrEqual(1);
    await expect.poll(() => locked(page)).toBe(true);
    await expect(paused(page)).toBeHidden();
  });

  test("with the lock refused, the game plays on without it", async ({
    page,
  }) => {
    const errors = await open(page, false);
    await expect.poll(() => lockRequests(page)).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(500);
    await expect(paused(page)).toBeHidden();
    expect(await locked(page)).toBe(false);
    expect(errors).toEqual([]);
  });
});

test.describe("3D-4 Pause, resume: P pauses and resumes", () => {
  test("P pauses and P resumes", async ({ page }) => {
    await open(page, false);
    await expect(paused(page)).toBeHidden();
    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
  });

  test("works with a capital P", async ({ page }) => {
    await open(page, false);
    await page.keyboard.press("Shift+P");
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("Shift+P");
    await expect(paused(page)).toBeHidden();
  });

  test("acts on the key press, not on its auto-repeat", async ({ page }) => {
    await open(page, false);
    await page.keyboard.down("p");
    await expect(paused(page)).toBeVisible();
    // Playwright sends a second keydown of a key already down with `repeat` set.
    await page.keyboard.down("p");
    await page.keyboard.down("p");
    await page.keyboard.up("p");
    await page.waitForTimeout(300);
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
  });

  test("the game does not run while paused, and the view stays as it was", async ({
    page,
  }) => {
    await open(page, false);
    const start = await steadyView(page);
    await page.keyboard.down("ArrowRight");
    await expectViewChangedFrom(page, start);
    await pause(page);
    const frozen = await shot(page);
    await expectViewStill(page, frozen);
    await page.keyboard.up("ArrowRight");
  });

  test("P resumes and requests the lock again", async ({ page }) => {
    await open(page, true);
    await expect.poll(() => locked(page)).toBe(true);
    await pause(page);
    const before = await lockRequests(page);
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    await expect.poll(() => lockRequests(page)).toBeGreaterThan(before);
    await expect.poll(() => locked(page)).toBe(true);
  });

  test("Esc is not a game key while playing", async ({ page }) => {
    await open(page, false);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await expect(paused(page)).toBeHidden();
    // The page still takes game keys.
    await pause(page);
  });
});

test.describe("3D-4 Pointer lock: losing it pauses", () => {
  test("losing the lock while playing pauses the game", async ({ page }) => {
    await open(page, true);
    await expect.poll(() => locked(page)).toBe(true);
    await expect(paused(page)).toBeHidden();
    await page.evaluate(() => (window as unknown as TestWindow).__loseLock());
    await expect(paused(page)).toBeVisible();
  });

  test("a click on the pause overlay resumes and requests the lock again", async ({
    page,
  }) => {
    await open(page, true);
    await expect.poll(() => locked(page)).toBe(true);
    await page.evaluate(() => (window as unknown as TestWindow).__loseLock());
    await expect(paused(page)).toBeVisible();
    const before = await lockRequests(page);
    await paused(page).click();
    await expect(paused(page)).toBeHidden();
    await expect.poll(() => lockRequests(page)).toBeGreaterThan(before);
    await expect.poll(() => locked(page)).toBe(true);
  });

  test("losing the lock while paused keeps the game paused", async ({
    page,
  }) => {
    await open(page, true);
    await expect.poll(() => locked(page)).toBe(true);
    await pause(page);
    await page.evaluate(() => (window as unknown as TestWindow).__loseLock());
    await page.waitForTimeout(300);
    await expect(paused(page)).toBeVisible();
  });

  test("the game can be paused and resumed again after a lost lock", async ({
    page,
  }) => {
    await open(page, true);
    await expect.poll(() => locked(page)).toBe(true);
    await page.evaluate(() => (window as unknown as TestWindow).__loseLock());
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    await expect.poll(() => locked(page)).toBe(true);
    await page.evaluate(() => (window as unknown as TestWindow).__loseLock());
    await expect(paused(page)).toBeVisible();
  });
});

test.describe("3D-4 Pointer lock: playing without it", () => {
  test("with the lock refused the arrows turn", async ({ page }) => {
    await open(page, false);
    await expectRefused(page);
    const start = await steadyView(page);
    // Held until it shows: a press shorter than a frame, long on a slow machine, meets no tick.
    await page.keyboard.down("ArrowRight");
    await expectViewChangedFrom(page, start);
    await page.keyboard.up("ArrowRight");
    await expect(paused(page)).toBeHidden();
  });

  test("with the lock refused the left arrow turns too", async ({ page }) => {
    await open(page, false);
    await expectRefused(page);
    const start = await steadyView(page);
    await page.keyboard.down("ArrowLeft");
    await expectViewChangedFrom(page, start);
    await page.keyboard.up("ArrowLeft");
  });

  test("with the lock refused the mouse does not turn", async ({ page }) => {
    await open(page, false);
    await expectRefused(page);
    const start = await steadyView(page);
    const box = await page.locator("canvas").first().boundingBox();
    if (box === null) throw new Error("the canvas has no box");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.2, y);
    for (const x of [0.3, 0.5, 0.8, 0.6, 0.9]) {
      await page.mouse.move(box.x + box.width * x, y, { steps: 5 });
    }
    await expectViewStill(page, start);
  });

  test("a click on the game requests the lock again", async ({ page }) => {
    await open(page, false);
    await expect.poll(() => lockRequests(page)).toBeGreaterThanOrEqual(1);
    const before = await lockRequests(page);
    await page.locator("canvas").first().click();
    await expect.poll(() => lockRequests(page)).toBe(before + 1);
    await expect(paused(page)).toBeHidden();
  });
});

test.describe("3D-4 Held inputs: ignored until released", () => {
  test("an arrow key held when the game resumes does not turn until it is pressed again", async ({
    page,
  }) => {
    await open(page, false);
    const start = await steadyView(page);
    await pause(page);
    await page.keyboard.down("ArrowRight");
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    await expectViewStill(page, start);
    await page.keyboard.up("ArrowRight");
    await expectViewStill(page, start);
    await page.keyboard.down("ArrowRight");
    await expectViewChangedFrom(page, start);
    await page.keyboard.up("ArrowRight");
  });
});

test.describe("3D-4 The context menu is suppressed on the game page", () => {
  test("a right click on the game opens no context menu", async ({ page }) => {
    await open(page, false);
    await page.locator("canvas").first().click({ button: "right" });
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as TestWindow).__contextMenus),
      )
      .toEqual([true]);
  });

  test("a right click on the pause overlay opens no context menu", async ({
    page,
  }) => {
    await open(page, false);
    await pause(page);
    await paused(page).click({ button: "right" });
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as TestWindow).__contextMenus),
      )
      .toEqual([true]);
  });
});

test.describe("3D-4 Sensitivity on the pause overlay", () => {
  test("is 1.0 by default, and shown only while paused", async ({ page }) => {
    await open(page, false);
    await expect(page.getByRole("slider")).toHaveCount(0);
    await pause(page);
    expect(await sliderValue(page)).toBeCloseTo(1, 6);
    await page.keyboard.press("p");
    await expect(page.getByRole("slider")).toHaveCount(0);
  });

  test("the Right and Left arrows while paused step it by 0.1 and store it", async ({
    page,
  }) => {
    await open(page, false);
    await pause(page);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(1.1, 6);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(1.2, 6);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(1.1, 6);
    await expect
      .poll(async () => Number(await storedSensitivity(page)))
      .toBeCloseTo(1.1, 6);
    await expect(paused(page)).toBeVisible();
  });

  test("the arrows while playing turn and leave it alone", async ({ page }) => {
    await open(page, false);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await pause(page);
    expect(await sliderValue(page)).toBeCloseTo(1, 6);
    expect(await storedSensitivity(page)).toBeNull();
  });

  test("the slider sets it and stores it", async ({ page }) => {
    await open(page, false);
    await pause(page);
    await page.getByRole("slider").fill("2.3");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(2.3, 6);
    await expect
      .poll(async () => Number(await storedSensitivity(page)))
      .toBeCloseTo(2.3, 6);
  });

  test("survives a reload", async ({ page }) => {
    await open(page, false);
    await pause(page);
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(0.5, 6);
    await page.reload();
    await expect(page.locator("canvas").first()).toBeVisible();
    await startGame(page);
    await pause(page);
    expect(await sliderValue(page)).toBeCloseTo(0.5, 6);
  });

  test("stays within 0.2 and 3.0", async ({ page }) => {
    await open(page, false);
    await page.evaluate(
      (key) => localStorage.setItem(key, "2.9"),
      SENSITIVITY_KEY,
    );
    await page.reload();
    await startGame(page);
    await pause(page);
    expect(await sliderValue(page)).toBeCloseTo(2.9, 6);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(3, 6);
    await page.waitForTimeout(200);
    expect(await sliderValue(page)).toBeCloseTo(3, 6);

    await page.evaluate(
      (key) => localStorage.setItem(key, "0.3"),
      SENSITIVITY_KEY,
    );
    await page.reload();
    await startGame(page);
    await pause(page);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(0.2, 6);
    await page.waitForTimeout(200);
    expect(await sliderValue(page)).toBeCloseTo(0.2, 6);
  });

  for (const [stored, shown] of [
    ["abc", 1],
    ["9", 1],
    ["0.1", 1],
    ["2.46", 2.5],
  ] as const) {
    test(`shows ${shown} for the stored value ${JSON.stringify(stored)}`, async ({
      page,
    }) => {
      await open(page, false);
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
        SENSITIVITY_KEY,
        stored,
      ] as const);
      await page.reload();
      await startGame(page);
      await pause(page);
      expect(await sliderValue(page)).toBeCloseTo(shown, 6);
    });
  }

  test("works for the page's life when storage is not available", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const refuse = () => {
        throw new DOMException("Storage is not available", "SecurityError");
      };
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get: refuse,
      });
    });
    const errors = await open(page, false);
    await pause(page);
    expect(await sliderValue(page)).toBeCloseTo(1, 6);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => sliderValue(page)).toBeCloseTo(1.2, 6);
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    await pause(page);
    expect(await sliderValue(page)).toBeCloseTo(1.2, 6);
    expect(errors).toEqual([]);
  });
});
