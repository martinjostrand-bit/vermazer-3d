import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Spec 3D-5 (Splash screen), 3D-6, 3D-11 (Stack) and 3D-12.1 WP 08 and WP 10: the page opens on
// the splash screen, with the title, subtitle and version over the drifting maze, and draws the
// drift and the game with Three.js on WebGL. Enter on the splash starts a game.
//
// Before the page's own scripts run, the test wraps `HTMLCanvasElement.prototype.getContext` to
// record every canvas that the page gives a WebGL context ("webgl2" or "webgl"), so that the
// test does not create a context itself.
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

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};

const PROMPT = "Click or press Enter to play";

// Whether a canvas in the page, laid out with a size, has a WebGL context the page made.
function showsWebGlCanvas(): boolean {
  const canvases = (
    window as unknown as { __webglCanvases?: HTMLCanvasElement[] }
  ).__webglCanvases;
  return (canvases ?? []).some((canvas) => {
    const box = canvas.getBoundingClientRect();
    return canvas.isConnected && box.width > 0 && box.height > 0;
  });
}

test.describe("3D-1 Names: the page title", () => {
  test("is Vermazer 3D", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle("Vermazer 3D");
  });
});

test.describe("3D-5 Splash screen: the page opens on it", () => {
  test("shows the title, subtitle and version", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
    for (const text of [
      "Vermazer 3D",
      "Mutant Sniper Maze Rats",
      `v${version}`,
    ]) {
      await expect(
        page.getByText(text).filter({ visible: true }).first(),
      ).toBeVisible();
    }
  });
});

test.describe("3D-6 Rendering and world: a WebGL canvas", () => {
  for (const path of ["/", "/?seed=12345", "/?seed=not-a-seed"]) {
    for (const started of [false, true]) {
      test(`${path} shows a WebGL canvas with no console errors ${started ? "in a game started with Enter" : "on the splash"}`, async ({
        page,
      }) => {
        const errors: string[] = [];
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text());
        });
        page.on("pageerror", (error) => errors.push(error.message));
        await page.addInitScript({ content: WATCH_WEBGL });

        await page.goto(path);
        await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
        if (started) {
          await page.keyboard.press("Enter");
          await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
        }

        await expect(page.locator("canvas").first()).toBeVisible();
        await expect.poll(() => page.evaluate(showsWebGlCanvas)).toBe(true);
        // Let the loop draw frames for a while, so that errors from it show.
        await page.waitForTimeout(1000);
        expect(errors).toEqual([]);
      });
    }
  }
});
