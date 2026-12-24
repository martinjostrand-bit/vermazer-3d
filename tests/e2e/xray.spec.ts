import { expect, test, type Page } from "@playwright/test";

// Spec 3D-10 (X-ray walls: Energy, Meter), 3D-4 (Controls: X-ray walls, Held inputs) and 3D-12.1
// WP 15: the page's X-ray, wired to its keys, its meter, its game start and its pause. The energy
// step itself is unit-tested (tests/unit/xray-energy.test.ts); these tests check that the page
// runs it on the ticks that run and only then.
//
// The meter is the page's one element with the role "meter" (a `<meter>` element, or an element
// with `role="meter"`), shown while a game is played, under the radar (`#radar`), its box as
// wide as the radar's and 8 px tall, border included. Its value is the energy, from 0 to 1: a
// `<meter>`'s `value`, or else its `aria-valuenow`.
//
// As in tests/e2e/controls.spec.ts, the page's pointer lock is refused (so the game plays without
// it, 3D-4), and the tests play seed 19 at A1, where nothing reaches the Vermazer in the first two
// minutes, so it does not die.

const PROMPT = "Click or press Enter to play";

// Refuses the pointer lock, as Firefox and Safari do in a test browser (3D-4).
const REFUSE_LOCK = `
  Element.prototype.requestPointerLock = function () {
    setTimeout(() => document.dispatchEvent(new Event("pointerlockerror")), 0);
    return undefined;
  };
`;

// Opens the page, starts a game with Enter on the splash (3D-5) and waits for the meter.
async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript({ content: REFUSE_LOCK });
  await page.goto("/?seed=19");
  await expect(page.getByText(PROMPT, { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(PROMPT, { exact: true })).toBeHidden();
  await expect(meter(page)).toBeVisible();
  return errors;
}

function meter(page: Page) {
  return page.getByRole("meter");
}

// The energy the meter shows.
async function energy(page: Page): Promise<number> {
  return Number(
    await meter(page).evaluate((element) =>
      element instanceof HTMLMeterElement
        ? element.value
        : element.getAttribute("aria-valuenow"),
    ),
  );
}

function paused(page: Page) {
  return page.getByText("Paused", { exact: true });
}

test.describe("3D-10 Meter: a bar under the radar, full when a game starts", () => {
  test("shows full energy when a game starts", async ({ page }) => {
    const errors = await open(page);
    await expect(meter(page)).toBeVisible();
    await expect.poll(() => energy(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test("is under the radar, as wide as it and 8 px tall", async ({ page }) => {
    await open(page);
    await expect(meter(page)).toBeVisible();
    await expect(page.locator("#radar")).toBeVisible();
    const radar = await page.locator("#radar").boundingBox();
    const bar = await meter(page).boundingBox();
    expect(radar).not.toBeNull();
    expect(bar).not.toBeNull();
    if (radar === null || bar === null) return;
    expect(bar.width).toBeCloseTo(radar.width, 0);
    expect(bar.x).toBeCloseTo(radar.x, 0);
    expect(bar.height).toBeCloseTo(8, 0);
    expect(bar.y).toBeGreaterThanOrEqual(radar.y + radar.height - 0.5);
  });
});

test.describe("3D-10 Energy: X and the right mouse button turn X-ray on, and it uses energy", () => {
  test("holding X drains the energy, and it refills once X is let go", async ({
    page,
  }) => {
    await open(page);
    await expect.poll(() => energy(page)).toBe(1);
    await page.keyboard.down("x");
    await expect.poll(() => energy(page)).toBeLessThan(0.95);
    await page.keyboard.up("x");
    const low = await energy(page);
    await expect.poll(() => energy(page)).toBeGreaterThan(low);
  });

  test("holding the right mouse button drains the energy", async ({ page }) => {
    await open(page);
    await expect.poll(() => energy(page)).toBe(1);
    const box = await page.locator("canvas").first().boundingBox();
    expect(box).not.toBeNull();
    if (box === null) return;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ button: "right" });
    await expect.poll(() => energy(page)).toBeLessThan(0.95);
    await page.mouse.up({ button: "right" });
    const low = await energy(page);
    await expect.poll(() => energy(page)).toBeGreaterThan(low);
  });

  test("other keys leave the energy full", async ({ page }) => {
    await open(page);
    await expect.poll(() => energy(page)).toBe(1);
    await page.keyboard.down("ArrowLeft");
    await page.keyboard.down("w");
    // About 30 ticks, long enough for X-ray to have used 0.1 of the energy.
    await page.waitForTimeout(500);
    expect(await energy(page)).toBe(1);
    await page.keyboard.up("w");
    await page.keyboard.up("ArrowLeft");
  });
});

test.describe("3D-10 Energy: counted in ticks that run, so it does not change while paused", () => {
  test("keeps its energy while paused, with X let go or held, and changes again after resuming", async ({
    page,
  }) => {
    await open(page);
    await expect.poll(() => energy(page)).toBe(1);
    await page.keyboard.down("x");
    await expect.poll(() => energy(page)).toBeLessThan(0.9);
    await page.keyboard.up("x");
    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    const held = await energy(page);
    // The test is about time passing while paused, so it waits for a fixed time.
    await page.waitForTimeout(1000);
    expect(await energy(page)).toBe(held);
    await page.keyboard.down("x");
    await page.waitForTimeout(500);
    expect(await energy(page)).toBe(held);
    await page.keyboard.up("x");
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    await expect.poll(() => energy(page)).toBeGreaterThan(held);
  });
});
