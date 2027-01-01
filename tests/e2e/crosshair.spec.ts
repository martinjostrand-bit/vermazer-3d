import { expect, test, type Locator, type Page } from "@playwright/test";
import { installFakeAudio, type FakeAudioLog } from "../fake-audio";

// Spec 3D-7 (Crosshair) and 3D-12.1 WP 19: the crosshair in the page. When it shows is unit-tested
// in tests/unit/crosshair.test.ts; these tests check that the page asks for it in every frame.
//
// The crosshair is the page's element `#crosshair`, hidden from assistive technology with
// `aria-hidden`, whose box holds its four strokes. How the strokes are made is left open: they are
// read from screenshots with the game's canvas (`#game`) hidden, over black and over white, which
// together give each pixel's colour and opacity.
//
// The page's clock is stopped, as in gameflow.spec.ts, and frames run one by one. The seeds are
// those of the earlier tests: 19 at A1, where nothing reaches the Vermazer in the first two
// minutes, and 19 at Z9, where it loses its 2 lives by backing into walls. The audio is the
// recording one of tests/fake-audio.ts, which tells that a shot was fired.

test.setTimeout(90_000);

const PROMPT = "Click or press Enter to play";
const FRAME = 20;

const REFUSE_LOCK = `
  (() => {
    Object.defineProperty(document, "pointerLockElement", {
      configurable: true,
      get: () => null,
    });
    Element.prototype.requestPointerLock = () => undefined;
    document.exitPointerLock = () => undefined;
  })();
`;

// Spec 3D-7, Look.
const COLOUR = [0xe8, 0xee, 0xf5];
const OPACITY = 0.8;
const INNER = 4;
const OUTER = 12;
const HALF_THICK = 1;

// Half the side, in px, of the square read round the crosshair's place.
const REACH = 24;

// Opens the page on the splash with its clock stopped, and collects its errors.
async function open(page: Page, path = "/?seed=19"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.install({ time: 0 });
  await page.addInitScript({ content: REFUSE_LOCK });
  await page.addInitScript(installFakeAudio, "works" as const);
  await page.goto(path);
  await expect(prompt(page)).toBeVisible();
  await page.clock.pauseAt(60_000);
  return errors;
}

async function frames(page: Page, count: number, ms = FRAME): Promise<void> {
  for (let i = 0; i < count; i++) await page.clock.fastForward(ms);
}

// Starts the game shown on the splash, and draws its first frames.
async function start(page: Page): Promise<void> {
  await page.keyboard.press("Enter");
  await frames(page, 3);
  await expect(prompt(page)).toBeHidden();
  await expect(hud(page)).toBeVisible();
}

function crosshair(page: Page): Locator {
  return page.locator("#crosshair");
}

function prompt(page: Page): Locator {
  return page.getByText(PROMPT, { exact: true });
}

function paused(page: Page): Locator {
  return page.getByText("Paused", { exact: true });
}

function hud(page: Page): Locator {
  return page.locator("#hud");
}

// Where the crosshair's centre belongs, in px from the page's top left corner (3D-7, Place).
async function place(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator("#game").boundingBox();
  if (box === null) throw new Error("the canvas has no box");
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2 + 0.025 * box.width,
  };
}

// The colours of the page without the game's canvas, over `background`, in the square of 2 · REACH
// px round `at`: row by row, each pixel its red, green and blue.
async function read(
  page: Page,
  at: { x: number; y: number },
  background: "#000" | "#fff",
): Promise<number[][]> {
  const png = await page.screenshot({
    clip: {
      x: at.x - REACH,
      y: at.y - REACH,
      width: 2 * REACH,
      height: 2 * REACH,
    },
    scale: "css",
    style: `
      #game { visibility: hidden !important; }
      html, body { background: ${background} !important; }
    `,
  });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("no 2D context");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    return Array.from({ length: data.length / 4 }, (_, i) => [
      ...data.slice(4 * i, 4 * i + 3),
    ]);
  }, png.toString("base64"));
}

// Whether the pixel whose top left corner is at (x, y) from the crosshair's centre is in a stroke.
function inStroke(x: number, y: number): boolean {
  const across = (v: number) => v >= -HALF_THICK && v < HALF_THICK;
  const along = (v: number) =>
    (v >= INNER && v < OUTER) || (v >= -OUTER && v < -INNER);
  return (across(x) && along(y)) || (across(y) && along(x));
}

// Expects the crosshair of 3D-7 at its place on the page as it is now, and gives its pixels.
async function expectCrosshair(page: Page, when: string): Promise<number[][]> {
  await expect(crosshair(page), when).toBeVisible();
  const at = await place(page);
  // The tests' canvas sizes put the centre on a whole pixel.
  expect([at.x % 1, at.y % 1], "guard: a whole pixel").toEqual([0, 0]);
  const black = await read(page, at, "#000");
  const white = await read(page, at, "#fff");
  const side = 2 * REACH;
  expect(black, "guard: the pixels read").toHaveLength(side * side);

  const pixels = black.map((over, i) => {
    const opacity = 1 - (white[i][0] - over[0]) / 255;
    return { x: (i % side) - REACH, y: Math.floor(i / side) - REACH, opacity };
  });
  const lit = pixels.filter((p) => p.opacity > 0.1);
  expect(lit.length, `${when}: something is drawn`).toBeGreaterThan(0);
  const middle = (values: number[]) =>
    (Math.min(...values) + Math.max(...values) + 1) / 2;
  const centre = {
    x: middle(lit.map((p) => p.x)),
    y: middle(lit.map((p) => p.y)),
  };
  expect(Math.abs(centre.x), `${when}: centre, across`).toBeLessThanOrEqual(1);
  expect(Math.abs(centre.y), `${when}: centre, down`).toBeLessThanOrEqual(1);

  // The strokes, and nothing else, round the centre drawn.
  const key = ({ x, y }: { x: number; y: number }) =>
    `${x - centre.x},${y - centre.y}`;
  const strokes: string[] = [];
  for (let y = -REACH; y < REACH; y++) {
    for (let x = -REACH; x < REACH; x++) {
      if (inStroke(x, y)) strokes.push(`${x},${y}`);
    }
  }
  expect(strokes, "guard: four strokes of 2 x 8 px").toHaveLength(4 * 2 * 8);
  expect(lit.map(key), `${when}: the strokes' pixels`).toEqual(strokes);

  // Their colour and opacity, within what rounding to whole colour values allows.
  black.forEach((over, i) => {
    if (pixels[i].opacity <= 0.1) return;
    COLOUR.forEach((value, c) => {
      const onBlack = Math.abs(over[c] - OPACITY * value);
      const onWhite = Math.abs(
        white[i][c] - (OPACITY * value + (1 - OPACITY) * 255),
      );
      expect(onBlack, `${when}: colour ${c} over black`).toBeLessThan(3);
      expect(onWhite, `${when}: colour ${c} over white`).toBeLessThan(3);
    });
  });
  return black;
}

test.describe("3D-7 Crosshair: Place and Look", () => {
  test("its four strokes are centred in the middle of the canvas across and 2.5% of its width below its middle, also after the window is resized", async ({
    page,
  }) => {
    const errors = await open(page);
    await start(page);
    await expectCrosshair(page, "at first");
    for (const [width, height] of [
      [1000, 600],
      [800, 1000],
      [1600, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(async () => {
          const box = await page.locator("#game").boundingBox();
          return [box?.width, box?.height];
        })
        .toEqual([width, height]);
      await frames(page, 2);
      await expectCrosshair(page, `${width} x ${height}`);
    }
    expect(errors).toEqual([]);
  });

  test("is the same while firing, with Shift held and with X-ray on", async ({
    page,
  }) => {
    const errors = await open(page);
    await start(page);
    const still = await expectCrosshair(page, "standing still");
    const shots = () =>
      page.evaluate(
        () =>
          (window as unknown as { __audio: FakeAudioLog }).__audio.starts
            .length,
      );
    const energy = async () =>
      Number(await page.getByRole("meter").getAttribute("aria-valuenow"));

    await page.keyboard.down("Space");
    for (let i = 0; i < 4; i++) {
      await frames(page, 4);
      expect(await expectCrosshair(page, `firing ${i}`)).toEqual(still);
    }
    await page.keyboard.up("Space");
    expect(await shots(), "guard: shots were fired").toBeGreaterThan(0);

    await page.keyboard.down("Shift");
    await frames(page, 4);
    expect(await expectCrosshair(page, "Shift held")).toEqual(still);
    await page.keyboard.up("Shift");

    expect(await energy(), "guard: X-ray is off").toBe(1);
    await page.keyboard.down("x");
    // Past the 200 ms in which the walls fade (3D-10).
    await frames(page, 15);
    expect(await energy(), "guard: X-ray is on").toBeLessThan(1);
    expect(await expectCrosshair(page, "X-ray on")).toEqual(still);
    await page.keyboard.up("x");
    expect(errors).toEqual([]);
  });

  test("is hidden from assistive technology and takes no mouse input", async ({
    page,
  }) => {
    await open(page);
    await start(page);
    await expect(crosshair(page)).toBeVisible();
    await expect(crosshair(page)).toHaveAttribute("aria-hidden", "true");
    await expect(crosshair(page)).toHaveCSS("pointer-events", "none");
    // The mouse reaches the canvas at the centre and on each of the strokes.
    const { x, y } = await place(page);
    for (const [dx, dy] of [
      [0, 0],
      [0, -8],
      [0, 8],
      [-8, 0],
      [8, 0],
    ]) {
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.id,
        [x + dx, y + dy],
      );
      expect(hit, `at ${dx}, ${dy}`).toBe("game");
    }
  });
});

test.describe("3D-7 Crosshair: When", () => {
  test("is hidden on the splash, while paused, and after quitting, and is back on resuming with P or a click", async ({
    page,
  }) => {
    const errors = await open(page);
    await frames(page, 2);
    await expect(crosshair(page)).toBeHidden();
    await start(page);
    await expect(crosshair(page)).toBeVisible();

    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    await frames(page, 1);
    await expect(crosshair(page)).toBeHidden();
    await frames(page, 5);
    await expect(crosshair(page)).toBeHidden();
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    await frames(page, 1);
    await expect(crosshair(page)).toBeVisible();

    await page.keyboard.press("p");
    await frames(page, 1);
    await expect(crosshair(page)).toBeHidden();
    await paused(page).click();
    await expect(paused(page)).toBeHidden();
    await frames(page, 1);
    await expect(crosshair(page)).toBeVisible();

    await page.keyboard.press("p");
    await page.keyboard.press("q");
    await expect(prompt(page)).toBeVisible();
    await frames(page, 2);
    await expect(crosshair(page)).toBeHidden();

    // Quit from a game played, not from one in which it was hidden already.
    await start(page);
    await expect(crosshair(page)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("is hidden from a death until the camera is back in first person, and on the game-over panel", async ({
    page,
  }) => {
    const errors = await open(page);
    for (const key of ["z", "9"]) await page.keyboard.press(key);
    await start(page);
    await expect(hud(page)).toHaveText(/Lives 2/);
    await expect(crosshair(page)).toBeVisible();
    await page.keyboard.down("s");
    for (let i = 0; i < 300; i++) {
      if (/Lives 1/.test(await hud(page).innerText())) break;
      await expect(crosshair(page)).toBeVisible();
      await frames(page, 1);
    }
    await page.keyboard.up("s");
    // The frame of the death, and those until the glide back's end: 2 s out of play (2.2), and then
    // 800 and 600 ms (3D-6), each from the first frame after its tick.
    await expect(hud(page)).toHaveText(/Lives 1/);
    await expect(crosshair(page)).toBeHidden();
    for (let ms = 100; ms <= 3300; ms += 100) {
      await frames(page, 1, 100);
      await expect(crosshair(page), `${ms} ms on`).toBeHidden();
    }
    await frames(page, 3, 100);
    await expect(hud(page)).toHaveText(/Lives 1/);
    await expect(crosshair(page)).toBeVisible();

    await page.keyboard.down("s");
    const panel = page.locator("#panel");
    for (let i = 0; i < 80 && !(await panel.isVisible()); i++) {
      await frames(page, 1, 250);
    }
    await page.keyboard.up("s");
    await expect(panel).toContainText("Game over");
    await expect(crosshair(page)).toBeHidden();
    await frames(page, 2);
    await expect(crosshair(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("is hidden on the won panel, and in a campaign from a level's clear on, also on the level screen", async ({
    page,
  }) => {
    const errors = await open(page, "/?won=1");
    await page.keyboard.press("Enter");
    // The first frame runs no tick, so the game is not won yet.
    await frames(page, 1);
    await expect(crosshair(page)).toBeVisible();
    const panel = page.locator("#panel");
    for (let i = 0; i < 50 && !(await panel.isVisible()); i++) {
      await frames(page, 1);
    }
    await expect(panel).toBeVisible();
    await expect(crosshair(page)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(prompt(page)).toBeVisible();

    await page.keyboard.press("Space");
    await frames(page, 1);
    await expect(crosshair(page)).toBeVisible();
    // The first frame drawn after the clearing tick has its score in the HUD.
    for (let i = 0; i < 50; i++) {
      if (/\b2000\b/.test(await hud(page).innerText())) break;
      await frames(page, 1);
    }
    await expect(hud(page)).toHaveText(/\b2000\b/);
    const level = page.locator("#level");
    await expect(level).toBeHidden();
    await expect(crosshair(page)).toBeHidden();
    await frames(page, 4, 300);
    await expect(level).toBeVisible();
    await expect(crosshair(page)).toBeHidden();
    expect(errors).toEqual([]);
  });
});
