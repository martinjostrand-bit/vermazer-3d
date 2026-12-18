import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Spec 3D-5 (Splash screen), 3 (Title: the skill-level keys and the stored last skill level),
// 2.11 (a campaign does not change the last skill level started), 3D-4 (Pointer lock, Held
// inputs), 3D-11 (Stored keys) and 3D-12.1 WP 10.
//
// The splash's text is HTML text over the game's canvas (3D-5), so it is found by its text. Its
// skill level is the one letter A-Z followed by a digit 1-9 in its visible text, apart from the
// campaign line "Space: campaign A1 to Z9, best N" and the version.
//
// The page's pointer lock is replaced before its scripts run, as in controls.spec.ts: every
// `requestPointerLock` is counted by the test (through an exposed function, so that the count
// survives the page navigating away) and refused, firing `pointerlockerror` and returning
// nothing, as Firefox and Safari do. With the lock refused the game plays without it (3D-4).
//
// Whether a game runs is seen in the drawn view: the canvas's screenshot, with every element
// but the canvases hidden. The splash's drift moves all the time; a game's view does not change
// without input while no figure is in sight. Games have nests and Mazerats from WP 12 on (3D-12),
// so the tests play seed 19: at A1, with the Vermazer where it starts or backed up against the
// wall behind it, no nest, Mazerat, ghost or shot comes within 66 cells of it in the first minute,
// and nothing beyond 60 cells is drawn (3D-6, fog). 6.3 rule 2, WP 12: the tests played seed 1,
// which the interim walk (3D-12, until WP 12) kept empty.

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};

const PROMPT = "Click or press Enter to play";
const CONTROLS =
  "WASD move · Mouse or ←→ turn · Click or Space fire · Right button or X: X-ray · Shift fast · P pause · M mute";
const CREDITS =
  "© 2026 Martin Strand · Specification: Martin Strand · Code: Claude";
const LICENSE = "Open source under the MIT License";
const SOURCE = "https://github.com/martinjostrand-bit/vermazer-3d";
const CAMPAIGN = /Space: campaign A1 to Z9, best \d+/gi;

// The palette's colours (3D-5).
const ACCENT = "rgb(53, 224, 255)"; // #35e0ff
const SHADE = "rgb(174, 189, 204)"; // #aebdcc

const REFUSE_LOCK = `
  (() => {
    window.__lockRequests = 0;
    Object.defineProperty(document, "pointerLockElement", {
      configurable: true,
      get: () => null,
    });
    Element.prototype.requestPointerLock = function () {
      window.__lockRequests += 1;
      window.__noteLockRequest?.();
      setTimeout(() => document.dispatchEvent(new Event("pointerlockerror", { bubbles: true })), 0);
      return undefined;
    };
    document.exitPointerLock = () => undefined;
    window.__loseLock = () =>
      document.dispatchEvent(new Event("pointerlockchange", { bubbles: true }));
  })();
`;

// Hides everything but the canvases while a screenshot is taken.
const ONLY_CANVAS =
  "* { visibility: hidden !important; } canvas { visibility: visible !important; }";

interface Opened {
  readonly errors: string[];
  /** The lock requests made so far by the page, on this page and any it navigated to. */
  readonly lockRequests: () => number;
}

// Opens the page on the splash with the lock refused, and collects its errors.
async function open(page: Page, path = "/?seed=19"): Promise<Opened> {
  const errors: string[] = [];
  let requests = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.exposeFunction("__noteLockRequest", () => {
    requests += 1;
  });
  await page.addInitScript({ content: REFUSE_LOCK });
  await page.goto(path);
  await expect(prompt(page)).toBeVisible();
  return { errors, lockRequests: () => requests };
}

function prompt(page: Page): Locator {
  return page.getByText(PROMPT, { exact: true });
}

function paused(page: Page): Locator {
  return page.getByText("Paused", { exact: true });
}

// The first visible element whose own text contains `text` (case-insensitive).
function visibleText(page: Page, text: string): Locator {
  return page.getByText(text).filter({ visible: true }).first();
}

// The skill levels the page shows, apart from the campaign line and the version.
async function shownSkills(page: Page): Promise<string[]> {
  const text = (await page.locator("body").innerText())
    .replace(CAMPAIGN, "")
    .replaceAll(new RegExp(`v${version.replaceAll(".", "\\.")}`, "gi"), "");
  return [...new Set(text.match(/\b[A-Z][1-9]\b/g) ?? [])];
}

async function expectSkill(page: Page, skill: string): Promise<void> {
  await expect.poll(() => shownSkills(page)).toEqual([skill]);
}

// Starts a game from the splash with `key`, and waits until the splash has gone.
async function start(page: Page, key: "Enter" | " "): Promise<void> {
  await page.keyboard.press(key === " " ? "Space" : key);
  await expect(prompt(page)).toBeHidden();
}

// The game's drawing, without the page's text.
function shot(page: Page): Promise<Buffer> {
  return page
    .locator("canvas")
    .first()
    .screenshot({ style: ONLY_CANVAS, animations: "disabled" });
}

// The view once it has stopped changing: two screenshots in a row, 200 ms apart, the same.
async function steadyView(page: Page): Promise<Buffer> {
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

async function expectViewChangedFrom(
  page: Page,
  before: Buffer,
): Promise<void> {
  await expect
    .poll(async () => (await shot(page)).equals(before), { timeout: 5_000 })
    .toBe(false);
}

async function expectViewStill(page: Page, before: Buffer): Promise<void> {
  await page.waitForTimeout(500);
  expect((await shot(page)).equals(before)).toBe(true);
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

function colourOf(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).color);
}

// The page's stored keys and values.
function stored(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const all: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (name !== null) all[name] = localStorage.getItem(name) ?? "";
    }
    return all;
  });
}

test.describe("3D-5 Splash screen: shown when the page opens", () => {
  test("shows the title, subtitle and version", async ({ page }) => {
    await open(page);
    await expect(visibleText(page, "Vermazer 3D")).toBeVisible();
    await expect(visibleText(page, "Mutant Sniper Maze Rats")).toBeVisible();
    await expect(visibleText(page, `v${version}`)).toBeVisible();
  });

  test("shows the start prompt, the controls summary and the credits", async ({
    page,
  }) => {
    await open(page);
    await expect(prompt(page)).toBeVisible();
    await expect(page.getByText(CONTROLS, { exact: true })).toBeVisible();
    await expect(page.getByText(CREDITS, { exact: true })).toBeVisible();
    await expect(page.getByText(LICENSE, { exact: true })).toBeVisible();
  });

  test("links to the source", async ({ page }) => {
    await open(page);
    const link = page.getByRole("link", { name: "Source", exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", SOURCE);
  });

  test("shows the skill level, A1 with nothing stored, and the campaign line", async ({
    page,
  }) => {
    await open(page);
    await expectSkill(page, "A1");
    await expect(
      page.getByText("Space: campaign A1 to Z9, best 0", { exact: true }),
    ).toBeVisible();
  });

  test("uses the palette's colours", async ({ page }) => {
    await open(page);
    expect(await colourOf(visibleText(page, "Vermazer 3D"))).toBe(ACCENT);
    expect(await colourOf(visibleText(page, "Mutant Sniper Maze Rats"))).toBe(
      SHADE,
    );
    expect(await colourOf(page.getByText(CREDITS, { exact: true }))).toBe(
      SHADE,
    );
    expect(await colourOf(page.getByText(LICENSE, { exact: true }))).toBe(
      SHADE,
    );
    expect(await colourOf(prompt(page))).toBe(ACCENT);
  });

  test("the prompt blinks, from opacity 1 down to 0.15 and back, as in 3.1", async ({
    page,
  }) => {
    await open(page);
    const seen: number[] = [];
    for (let i = 0; i < 24; i++) {
      seen.push(await drawnOpacity(prompt(page)));
      await page.waitForTimeout(80);
    }
    expect(Math.min(...seen)).toBeLessThan(0.4);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0.15 - 0.01);
    expect(Math.max(...seen)).toBeGreaterThan(0.85);
  });

  test("draws the drifting maze live behind its text, with WebGL and no errors", async ({
    page,
  }) => {
    const { errors } = await open(page);
    await expect(page.locator("canvas").first()).toBeVisible();
    const first = await shot(page);
    await expectViewChangedFrom(page, first);
    const later = await shot(page);
    await page.waitForTimeout(1000);
    expect((await shot(page)).equals(later)).toBe(false);
    expect(errors).toEqual([]);
  });

  test("starts no game: no lock request, and losing the lock does not pause", async ({
    page,
  }) => {
    const { lockRequests } = await open(page);
    await page.waitForTimeout(500);
    expect(lockRequests()).toBe(0);
    await page.evaluate(() =>
      (window as unknown as { __loseLock: () => void }).__loseLock(),
    );
    await page.waitForTimeout(300);
    await expect(paused(page)).toBeHidden();
    await expect(prompt(page)).toBeVisible();
  });
});

test.describe("3 Title: the skill-level keys on the splash (3D-5)", () => {
  test("typing C5 sets the skill level", async ({ page }) => {
    await open(page);
    await page.keyboard.press("c");
    await expectSkill(page, "C1");
    await page.keyboard.press("5");
    await expectSkill(page, "C5");
  });

  test("letters work in either case, and digits 1 to 9 set the digit", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.press("Shift+K");
    await expectSkill(page, "K1");
    await page.keyboard.press("9");
    await expectSkill(page, "K9");
    await page.keyboard.press("z");
    await expectSkill(page, "Z9");
    await page.keyboard.press("1");
    await expectSkill(page, "Z1");
    await page.keyboard.press("Shift+A");
    await expectSkill(page, "A1");
  });

  test("0 and other keys do nothing", async ({ page }) => {
    const { lockRequests } = await open(page);
    await page.keyboard.press("d");
    await page.keyboard.press("4");
    await expectSkill(page, "D4");
    for (const key of ["0", "Escape", "ArrowUp", "ArrowRight", "-", "F2"]) {
      await page.keyboard.press(key);
    }
    await page.waitForTimeout(300);
    await expectSkill(page, "D4");
    await expect(prompt(page)).toBeVisible();
    expect(lockRequests()).toBe(0);
  });

  test("M, P, R and Q only set the letter", async ({ page }) => {
    await open(page);
    for (const letter of ["m", "p", "r", "q"]) {
      await page.keyboard.press(letter);
      await expectSkill(page, `${letter.toUpperCase()}1`);
      await expect(paused(page)).toBeHidden();
      await expect(prompt(page)).toBeVisible();
    }
  });

  test("acts on a key press, not on its auto-repeat", async ({ page }) => {
    await open(page);
    await page.keyboard.down("c");
    await expectSkill(page, "C1");
    await page.keyboard.press("k");
    await expectSkill(page, "K1");
    // Playwright sends a second keydown of a key already down with `repeat` set.
    await page.keyboard.down("c");
    await page.keyboard.down("c");
    await page.keyboard.up("c");
    await page.waitForTimeout(300);
    await expectSkill(page, "K1");
  });
});

test.describe("3 Title: the last skill level started is stored (3D-5)", () => {
  test("a game started at C5 shows C5 again after a reload", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.press("c");
    await page.keyboard.press("5");
    await start(page, "Enter");
    await page.reload();
    await expect(prompt(page)).toBeVisible();
    await expectSkill(page, "C5");
  });

  test("a skill level typed but not started is not stored", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.press("c");
    await page.keyboard.press("5");
    await expectSkill(page, "C5");
    await page.reload();
    await expect(prompt(page)).toBeVisible();
    await expectSkill(page, "A1");
  });

  test("starting a campaign does not change the last skill level started (2.11)", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.press("g");
    await page.keyboard.press("3");
    await start(page, "Enter");
    await page.reload();
    await expectSkill(page, "G3");
    await page.keyboard.press("c");
    await page.keyboard.press("5");
    await start(page, " ");
    await page.reload();
    await expect(prompt(page)).toBeVisible();
    await expectSkill(page, "G3");
  });

  test("is stored under a key that begins with vermazer-3d. (3D-11)", async ({
    page,
  }) => {
    await open(page);
    const before = await stored(page);
    await page.keyboard.press("c");
    await page.keyboard.press("5");
    await start(page, "Enter");
    const after = await stored(page);
    const written = Object.keys(after).filter(
      (name) => after[name] !== before[name],
    );
    expect(written.filter((name) => after[name].includes("C5"))).not.toEqual(
      [],
    );
    for (const name of Object.keys(after)) {
      expect(name.startsWith("vermazer-3d.")).toBe(true);
    }
  });

  test("a stored value that is not a letter A-Z and a digit 1-9 shows A1", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.press("c");
    await page.keyboard.press("5");
    await start(page, "Enter");
    const after = await stored(page);
    const name = Object.keys(after).find((n) => after[n].includes("C5"));
    expect(name).toBeDefined();
    const format = after[name as string];

    // The same format with another skill level is shown.
    await page.evaluate(([n, v]) => localStorage.setItem(n, v), [
      name as string,
      format.replace("C5", "K7"),
    ] as const);
    await page.reload();
    await expectSkill(page, "K7");

    for (const bad of [
      format.replace("C5", "Q0"),
      format.replace("C5", "C10"),
      format.replace("C5", "5C"),
      format.replace("C5", "?5"),
      "",
      "not a skill level",
    ]) {
      await page.evaluate(([n, v]) => localStorage.setItem(n, v), [
        name as string,
        bad,
      ] as const);
      await page.reload();
      await expect(prompt(page)).toBeVisible();
      await expectSkill(page, "A1");
    }
  });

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
    const { errors, lockRequests } = await open(page);
    await expectSkill(page, "A1");
    await page.keyboard.press("c");
    await page.keyboard.press("5");
    await expectSkill(page, "C5");
    await start(page, "Enter");
    await expect.poll(lockRequests).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([]);
  });
});

test.describe("3D-5 Splash screen: Enter, click and Space start a game", () => {
  test("Enter starts a game and requests the pointer lock", async ({
    page,
  }) => {
    const { errors, lockRequests } = await open(page);
    await start(page, "Enter");
    await expect.poll(lockRequests).toBeGreaterThanOrEqual(1);
    await expect(paused(page)).toBeHidden();
    // The game, unlike the drift, is still without input, and the arrows turn it (3D-4).
    const still = await steadyView(page);
    await page.keyboard.down("ArrowRight");
    await expectViewChangedFrom(page, still);
    await page.keyboard.up("ArrowRight");
    expect(errors).toEqual([]);
  });

  test("a click on the splash's title starts a game and requests the lock", async ({
    page,
  }) => {
    const { lockRequests } = await open(page);
    await visibleText(page, "Vermazer 3D").click();
    await expect(prompt(page)).toBeHidden();
    await expect.poll(lockRequests).toBeGreaterThanOrEqual(1);
    await steadyView(page);
  });

  test("a click on the splash away from its text starts a game", async ({
    page,
  }) => {
    const { lockRequests } = await open(page);
    const size = page.viewportSize();
    if (size === null) throw new Error("no viewport");
    await page.mouse.click(8, size.height - 8);
    await expect(prompt(page)).toBeHidden();
    await expect.poll(lockRequests).toBeGreaterThanOrEqual(1);
  });

  test("a click on the Source link opens it and does not start a game", async ({
    page,
  }) => {
    await page
      .context()
      .route("https://github.com/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "<p>source</p>" }),
      );
    const { lockRequests } = await open(page);
    const opened: string[] = [];
    page.context().on("page", (other) => opened.push(other.url()));
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) opened.push(frame.url());
    });
    await page.getByRole("link", { name: "Source", exact: true }).click();
    await expect
      .poll(() =>
        page
          .context()
          .pages()
          .map((p) => p.url())
          .concat(opened)
          .some((url) => url.startsWith(SOURCE)),
      )
      .toBe(true);
    await page.waitForTimeout(500);
    expect(lockRequests()).toBe(0);
    if (!page.url().startsWith(SOURCE)) {
      await expect(prompt(page)).toBeVisible();
    }
  });

  test("Space starts a campaign and requests the pointer lock", async ({
    page,
  }) => {
    const { lockRequests } = await open(page);
    await start(page, " ");
    await expect.poll(lockRequests).toBeGreaterThanOrEqual(1);
    await expect(paused(page)).toBeHidden();
    await steadyView(page);
  });

  test("a key held when the game starts does nothing until it is released (3D-4)", async ({
    page,
  }) => {
    await open(page);
    await page.keyboard.down("ArrowRight");
    await start(page, "Enter");
    const still = await steadyView(page);
    await expectViewStill(page, still);
    await page.keyboard.up("ArrowRight");
    await expectViewStill(page, still);
    await page.keyboard.down("ArrowRight");
    await expectViewChangedFrom(page, still);
    await page.keyboard.up("ArrowRight");
  });
});

// Spec 3D-5, 2.6 and 2.2: which skill level a game is played at, seen in the game of seed 19.
// Its Vermazer starts facing east, with the wall west of it 5 cells away. Backing into that wall
// with S for half a second: at A1 it stops flush against it and stays there, with no figure in
// sight, so its view is steady; at Z9, with deadly walls, it dies touching the wall within a
// third of a second and respawns 2 s later in a block far away, so its view 4 s after the start
// is far from A1's. At Z9 the view is taken 4 s after the start without waiting for it to be
// steady, as Mazerats may be in sight there (6.3 rule 2, WP 12: games have nests and Mazerats).
async function viewAfterBackingUp(
  page: Page,
  skill: string,
  key: "Enter" | " ",
): Promise<Buffer> {
  await page.goto("/?seed=19");
  await expect(prompt(page)).toBeVisible();
  for (const typed of skill.toLowerCase()) await page.keyboard.press(typed);
  await expectSkill(page, skill);
  await start(page, key);
  await page.waitForTimeout(300);
  await page.keyboard.down("s");
  await page.waitForTimeout(500);
  await page.keyboard.up("s");
  await page.waitForTimeout(3200);
  const view =
    skill === "A1" || key === " " ? await steadyView(page) : await shot(page);
  await expect(prompt(page)).toBeHidden();
  return view;
}

test.describe("3D-5 Splash screen: the game's skill level", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript({ content: REFUSE_LOCK });
  });

  test("Enter starts a game at the skill level shown", async ({ page }) => {
    test.setTimeout(60_000);
    const atA1 = await viewAfterBackingUp(page, "A1", "Enter");
    const atZ9 = await viewAfterBackingUp(page, "Z9", "Enter");
    expect(atZ9.equals(atA1)).toBe(false);
  });

  test("Space starts a campaign at A1, whatever skill level is shown", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const atA1 = await viewAfterBackingUp(page, "A1", "Enter");
    const campaign = await viewAfterBackingUp(page, "Z9", " ");
    expect(campaign.equals(atA1)).toBe(true);
  });
});

// Spec 3D-12 (until WP 17, a game that is over returns to the splash), 2.2 and 3D-5. At Z9 the
// game of seed 19, backing into walls with S held from 0.3 s after the start, loses its first
// life about 0.6 s after the start and its second and last about 3.6 s after it, and is over at
// the end of the 120th tick after that, about 5.6 s after the start. The page's game time never
// runs ahead of the time since the start, so 3 s after the start the game is not yet over.
test.describe("3D-12 Interim behaviour: a game that is over returns to the splash (2.2)", () => {
  test("a lost game at Z9 returns to the splash with its prompt, and Enter starts again", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const { errors, lockRequests } = await open(page);
    await page.keyboard.press("z");
    await page.keyboard.press("9");
    await expectSkill(page, "Z9");
    const started = Date.now();
    await start(page, "Enter");
    await expect.poll(lockRequests).toBeGreaterThanOrEqual(1);
    const requestsInGame = lockRequests();
    await page.waitForTimeout(Math.max(0, started + 300 - Date.now()));
    await page.keyboard.down("s");

    // Not over at the last death: the splash is not back 3 s after the start.
    await page.waitForTimeout(Math.max(0, started + 3000 - Date.now()));
    expect(await prompt(page).isVisible()).toBe(false);

    await expect(prompt(page)).toBeVisible({ timeout: 20_000 });
    await page.keyboard.up("s");
    await expect(paused(page)).toBeHidden();
    await expect(visibleText(page, "Vermazer 3D")).toBeVisible();
    // The splash shows the last skill level shown (3), and its drift runs again.
    await expectSkill(page, "Z9");
    await expectViewChangedFrom(page, await shot(page));

    // Enter on the splash starts a new game, which requests the lock again.
    await start(page, "Enter");
    await expect.poll(lockRequests).toBeGreaterThan(requestsInGame);
    await expect(paused(page)).toBeHidden();
    expect(errors).toEqual([]);
  });
});
