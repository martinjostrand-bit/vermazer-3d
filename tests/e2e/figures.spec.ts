import { expect, test, type Page } from "@playwright/test";

// Spec 3D-11 (Previews: `?preview=models`), 3D-6 (Figures), 3D-12 (Interim behaviour: until
// WP 12 a game is a walk with no nests) and 3D-12.1 WP 12 and WP 15d.
//
// - `?preview=models` shows each model of 3D-6 (Mazerat in its 8 directions, ghost, nest in its
//   4 stages, the two Vermazer shots, a Mazerat shot, and from WP 15d the Vermazer) side by side,
//   turning slowly, with their names as the page's text, instead of the game (4.3: like the
//   other previews; without `?preview`, or with another value, the page shows the game, from its
//   splash screen). The spec does not give the names' exact words, so the test looks for the
//   figures' names as 3D-6 writes them, in any case: "Mazerat", "ghost", "nest", a Vermazer's
//   shot and a Mazerat's shot (each written "Vermazer shot", "Vermazer's shot", "Mazerat shot" or
//   "Mazerat's shot"), and the Vermazer, a name with "Vermazer" in it on a line without "shot".
// - A game has nests and Mazerats from WP 12 on. Seed 241 at A1 has a nest in the Vermazer's
//   room 5 cells ahead of it at the start, where its first Mazerat appears 2 s in; standing still
//   there, the Vermazer is killed about 4.4 s in, and respawns 2 s later far away. So the view of
//   that game changes without any input (in the interim walk it never did).
//
// The drawn view is the canvas's screenshot, with every element but the canvases hidden. The
// pointer lock is refused, as in splash.spec.ts, so the game plays without it (3D-4).

const PROMPT = "Click or press Enter to play";

const REFUSE_LOCK = `
  (() => {
    Object.defineProperty(document, "pointerLockElement", {
      configurable: true,
      get: () => null,
    });
    Element.prototype.requestPointerLock = function () {
      setTimeout(() => document.dispatchEvent(new Event("pointerlockerror", { bubbles: true })), 0);
      return undefined;
    };
    document.exitPointerLock = () => undefined;
  })();
`;

const ONLY_CANVAS =
  "* { visibility: hidden !important; } canvas { visibility: visible !important; }";

// Before the page's own scripts run, records every canvas the page gives a WebGL context, as
// smoke.spec.ts does.
const WATCH_WEBGL = `
  window.__webglCanvases = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const context = getContext.call(this, type, ...rest);
    if (context && (type === "webgl2" || type === "webgl")) {
      window.__webglCanvases.push(this);
    }
    return context;
  };
`;

function showsWebGlCanvas(): boolean {
  const canvases = (
    window as unknown as { __webglCanvases?: HTMLCanvasElement[] }
  ).__webglCanvases;
  return (canvases ?? []).some((canvas) => {
    const box = canvas.getBoundingClientRect();
    return canvas.isConnected && box.width > 0 && box.height > 0;
  });
}

const NAMES: readonly [string, RegExp][] = [
  ["Mazerat", /\bMazerat/i],
  ["ghost", /\bghost/i],
  ["nest", /\bnest/i],
  ["a Vermazer's shot", /\bVermazer(?:'s|’s)?\s+shot/i],
  ["a Mazerat's shot", /\bMazerat(?:'s|’s)?\s+shot/i],
];

async function collectErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript({ content: WATCH_WEBGL });
  await page.addInitScript({ content: REFUSE_LOCK });
  return errors;
}

function shot(page: Page): Promise<Buffer> {
  return page
    .locator("canvas")
    .first()
    .screenshot({ style: ONLY_CANVAS, animations: "disabled" });
}

async function expectViewChangedFrom(
  page: Page,
  before: Buffer,
  timeout: number,
): Promise<void> {
  await expect
    .poll(async () => (await shot(page)).equals(before), { timeout })
    .toBe(false);
}

test.describe("3D-11 Previews: ?preview=models", () => {
  test("shows the models' names as the page's text", async ({ page }) => {
    const errors = await collectErrors(page);
    await page.goto("/?preview=models");
    await expect
      .poll(() => page.locator("body").innerText())
      .toMatch(NAMES[0][1]);
    const text = await page.locator("body").innerText();
    for (const [name, pattern] of NAMES) {
      expect(text, `names ${name}`).toMatch(pattern);
    }
    expect(errors).toEqual([]);
  });

  // Spec 3D-11 and 3D-12.1 WP 15d: from WP 15d the models include the Vermazer, named on a line
  // of its own, apart from its shots.
  test("shows the Vermazer among the models, by name", async ({ page }) => {
    const errors = await collectErrors(page);
    await page.goto("/?preview=models");
    await expect
      .poll(() => page.locator("body").innerText())
      .toMatch(NAMES[0][1]);
    const lines = (await page.locator("body").innerText()).split("\n");
    expect(
      lines.filter((line) => /\bVermazer\b/i.test(line) && !/shot/i.test(line)),
      `a name of the Vermazer among ${JSON.stringify(lines)}`,
    ).not.toEqual([]);
    expect(errors).toEqual([]);
  });

  test("draws the models with WebGL instead of the game, with no errors", async ({
    page,
  }) => {
    const errors = await collectErrors(page);
    await page.goto("/?preview=models");
    await expect(page.locator("canvas").first()).toBeVisible();
    await expect.poll(() => page.evaluate(showsWebGlCanvas)).toBe(true);
    await page.waitForTimeout(1000);
    await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("the models turn slowly: the drawing changes over time", async ({
    page,
  }) => {
    await collectErrors(page);
    await page.goto("/?preview=models");
    await expect(page.locator("canvas").first()).toBeVisible();
    // The models, not the splash's drift.
    await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
    await page.waitForTimeout(500);
    await expectViewChangedFrom(page, await shot(page), 5_000);
  });

  test("only ?preview=models shows the models: other values show the splash screen", async ({
    page,
  }) => {
    const errors = await collectErrors(page);
    for (const path of ["/?preview=other", "/?preview=", "/?preview=sprites"]) {
      await page.goto(path);
      await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
    }
    await page.goto("/?preview=models");
    await expect(page.locator("canvas").first()).toBeVisible();
    await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe("3D-12 Interim behaviour ends: a game has nests and Mazerats", () => {
  test("a game at seed 241 changes its view with no input", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const errors = await collectErrors(page);
    await page.goto("/?seed=241");
    await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
    // The game's first frames are drawn by then.
    await page.waitForTimeout(1000);
    const start = await shot(page);
    await expectViewChangedFrom(page, start, 15_000);
    await expect(page.getByText("Paused", { exact: true })).toBeHidden();
    expect(errors).toEqual([]);
  });
});
