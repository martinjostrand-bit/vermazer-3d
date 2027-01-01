import { expect, test, type Page } from "@playwright/test";

// Spec 3D-7 (HUD), 3 (HUD), 2.11 (Score), 3D-5 and 3D-12.1 WP 16: while a game is played the page
// shows the HUD, the status line of 3, as HTML text along the top-left of the screen in #cccccc:
// the score, the lives, the skill level, the nests left and the enemies left, in that order, the
// nests named so (1.1). In a campaign the skill level is followed by the level's number and the
// number of levels, as in "A1 1/78". Its text itself is unit-tested (tests/unit/hud.test.ts).
//
// The HUD is the page's element `#hud`, its text the status line (the text of any elements in
// it, in order). It is hidden while the splash screen shows.
//
// As in tests/e2e/xray.spec.ts, the page's pointer lock is refused (so the game plays without it,
// 3D-4), and the tests play seed 19 at A1, where nothing reaches the Vermazer in the first two
// minutes: A1 starts with 5 lives and 3 nests (2.6) and a score of 0.

const PROMPT = "Click or press Enter to play";

// Refuses the pointer lock, as Firefox and Safari do in a test browser (3D-4).
const REFUSE_LOCK = `
  Element.prototype.requestPointerLock = function () {
    setTimeout(() => document.dispatchEvent(new Event("pointerlockerror")), 0);
    return undefined;
  };
`;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript({ content: REFUSE_LOCK });
  await page.goto("/?seed=19");
  await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
  return errors;
}

function hud(page: Page) {
  return page.locator("#hud");
}

test.describe("3D-7 HUD: the status line as HTML text", () => {
  test("is hidden on the splash screen and shows the score, lives, skill level, nests and enemies left in a game started with Enter", async ({
    page,
  }) => {
    const errors = await open(page);
    await expect(hud(page)).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
    await expect(hud(page)).toBeVisible();
    await expect(hud(page)).toHaveText(/nests/i);
    // Score 0, lives 5, A1, 3 nests, then the enemies left.
    await expect(hud(page)).toHaveText(
      /(?<!\w)0(?!\w)[^]*(?<!\w)5(?!\w)[^]*(?<!\w)A1(?![\w/])[^]*(?<!\w)3(?!\w)[^]*(?<!\w)\d+(?!\w)/,
    );
    await expect(hud(page)).not.toHaveText(/\/\s*78/);
    expect(errors).toEqual([]);
  });

  test("is along the top-left of the screen, in #cccccc", async ({ page }) => {
    await open(page);
    await page.keyboard.press("Enter");
    await expect(hud(page)).toBeVisible();
    const box = await hud(page).boundingBox();
    const size = page.viewportSize();
    expect(box).not.toBeNull();
    expect(size).not.toBeNull();
    if (box === null || size === null) return;
    expect(box.x, "left").toBeLessThan(size.width / 4);
    expect(box.y, "top").toBeLessThan(size.height / 4);
    await expect(hud(page)).toHaveCSS("color", "rgb(204, 204, 204)");
  });

  test("in a campaign started with Space, shows the level's number of 78 after the skill level", async ({
    page,
  }) => {
    const errors = await open(page);
    await page.keyboard.press(" ");
    await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
    await expect(hud(page)).toBeVisible();
    await expect(hud(page)).toHaveText(/(?<!\w)A1 1\/78(?!\w)/);
    expect(errors).toEqual([]);
  });
});
