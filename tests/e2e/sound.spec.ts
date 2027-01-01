import { expect, test, type Page } from "@playwright/test";
import {
  installFakeAudio,
  type AudioMode,
  type FakeAudioLog,
  type FakeStart,
} from "../fake-audio";

// Spec 3D-8 (Sound), 3.2 (The audio context, Mute), 3D-4 (Mute: M while playing, paused, or on the
// won, game-over, level and celebration screens), 3D-11 (Previews, Stored keys) and 3D-12.1 WP 18:
// the page's sound. Which sounds play and how they are made is unit-tested in
// tests/unit/sound.test.ts.
//
// - `?preview=sounds` shows five lines, "1 vermazerShot" to "5 mazeratStep", as the page's text, and
//   the keys 1 to 5 play them, whatever the stored mute (4.3).
// - The page makes its audio context on the first key press or mouse button press that lets sound
//   start (3D-8, Starting the audio), so a game started and played with the mouse alone is heard.
// - M's stored key is not named: it begins with `vermazer-3d.` (3D-11), and the tests find it, and
//   the value the game writes for muted, by pressing M.
//
// The page's `AudioContext` is the recording one of tests/fake-audio.ts, whose `starts` tell each
// sound's sources, whether they could be heard, and whether through a panner; one test uses the
// browser's own. The page's clock is stopped, as in gameflow.spec.ts, and frames run one by one. The
// seeds are those of the earlier tests: 19 at Z9 loses its 2 lives by backing into walls, 241 at A1
// has a nest 5 cells ahead whose first Mazerat kills the Vermazer standing still, about 4.4 s in.
// The Vermazer's shot is told by its two sources, a sawtooth and a sine wave, not placed (3D-8).
//
// 6.3 rule 2, WP 19: the shot is a muffled laser gun; these tests expected the square and sine waves
// of 3.2.

test.setTimeout(90_000);

const PROMPT = "Click or press Enter to play";
const FRAME = 20;
const LINES = [
  "1 vermazerShot",
  "2 mazeratShot",
  "3 mazeratHit",
  "4 nestExplosion",
  "5 mazeratStep",
];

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

// Grants every pointer lock, as gameflow.spec.ts does. With the lock, the left button fires (3D-4);
// without it, a click only requests the lock again.
const GRANT_LOCK = `
  (() => {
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

type Sounding = { __audio: FakeAudioLog };

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

// Opens the page on the splash with the recording audio and its clock stopped, and collects its
// errors.
async function open(
  page: Page,
  path: string,
  mode: AudioMode = "works",
  lock = REFUSE_LOCK,
): Promise<string[]> {
  const errors = collectErrors(page);
  await page.clock.install({ time: 0 });
  await page.addInitScript({ content: lock });
  await page.addInitScript(installFakeAudio, mode);
  await page.goto(path);
  await expect(prompt(page)).toBeVisible();
  await page.clock.pauseAt(60_000);
  return errors;
}

// Opens the page anew at `path`, keeping what it stored, with its clock stopped at `time`.
async function reopen(page: Page, path: string, time: number): Promise<void> {
  await page.clock.resume();
  await page.goto(path);
  await expect(prompt(page)).toBeVisible();
  await page.clock.pauseAt(time);
}

async function frames(page: Page, count: number, ms = FRAME): Promise<void> {
  for (let i = 0; i < count; i++) await page.clock.fastForward(ms);
}

function prompt(page: Page) {
  return page.getByText(PROMPT, { exact: true });
}

function paused(page: Page) {
  return page.getByText("Paused", { exact: true });
}

function hud(page: Page) {
  return page.locator("#hud");
}

// The sources started since the page opened.
function starts(page: Page): Promise<FakeStart[]> {
  return page.evaluate(() => (window as unknown as Sounding).__audio.starts);
}

function contexts(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as Sounding).__audio.contexts.length,
  );
}

// Whether the Vermazer's shots can be heard: fires for a third of a second, longer than from one
// shot to the next (2.5), and looks for a sawtooth and a sine wave among the sources heard that are
// not placed, as a mazeratShot's sawtooth is. It fires with Space, or with the left mouse button,
// which needs the lock.
async function shotsHeard(
  page: Page,
  by: "Space" | "mouse" = "Space",
): Promise<boolean> {
  const before = (await starts(page)).length;
  if (by === "mouse") await page.mouse.down();
  else await page.keyboard.down("Space");
  await frames(page, 16);
  if (by === "mouse") await page.mouse.up();
  else await page.keyboard.up("Space");
  const waves = (await starts(page))
    .slice(before)
    .filter((s) => s.heard && !s.placed)
    .map((s) => s.wave);
  return waves.includes("sawtooth") && waves.includes("sine");
}

// Starts the game shown on the splash with Enter, and draws its first frames.
async function start(page: Page): Promise<void> {
  await page.keyboard.press("Enter");
  await frames(page, 3);
  await expect(prompt(page)).toBeHidden();
  await expect(hud(page)).toBeVisible();
}

// Starts the game shown on the splash with a click, and draws its first frames.
async function startByClick(page: Page): Promise<void> {
  await prompt(page).click();
  await frames(page, 3);
  await expect(prompt(page)).toBeHidden();
  await expect(hud(page)).toBeVisible();
}

// What the page has stored, but for the skill level and best scores, which M does not change.
function stored(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => ({ ...localStorage }));
}

// Presses M, and gives the key and value stored that it changed.
async function pressM(page: Page): Promise<[key: string, value: string]> {
  const before = await stored(page);
  await page.keyboard.press("m");
  const after = await stored(page);
  const changed = Object.entries(after).filter(
    ([key, value]) => before[key] !== value,
  );
  expect(changed, "what M stored").toHaveLength(1);
  return changed[0];
}

test.describe("3D-8 ?preview=sounds", () => {
  test("shows its five lines instead of the game, and plays them with the browser's own audio without errors", async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto("/?preview=sounds");
    await expect
      .poll(async () =>
        (await page.locator("body").innerText())
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== ""),
      )
      .toEqual(LINES);
    await expect(prompt(page)).toBeHidden();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(5, 7, 13)",
    );
    for (const key of ["1", "2", "3", "4", "5", "Enter", "m"]) {
      await page.keyboard.press(key);
    }
    // Enter starts no game.
    await expect(page.getByText(LINES[4], { exact: true })).toBeVisible();
    await expect(hud(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  // Opens the preview with the recording audio and its clock stopped.
  async function openPreview(page: Page): Promise<void> {
    await page.clock.install({ time: 0 });
    await page.addInitScript(installFakeAudio, "works" as const);
    await page.goto("/?preview=sounds");
    await expect(page.getByText(LINES[4], { exact: true })).toBeVisible();
    await page.clock.pauseAt(60_000);
  }

  // The waves heard after pressing `key`, and then nothing for a second.
  async function wavesOf(page: Page, key: string): Promise<string[]> {
    const before = (await starts(page)).length;
    await page.keyboard.press(key);
    await frames(page, 2);
    const heard = (await starts(page)).slice(before).filter((s) => s.heard);
    await frames(page, 2, 500);
    return heard.map((s) => s.wave).sort();
  }

  test("each of the keys 1 to 5 plays its sound, and other keys play none", async ({
    page,
  }) => {
    await openPreview(page);
    expect(await starts(page)).toEqual([]);
    for (const [key, waves] of [
      ["1", ["sawtooth", "sine"]],
      ["2", ["sawtooth"]],
      ["3", ["noise", "square", "triangle"]],
      ["4", ["noise", "sine", "square"]],
      ["5", ["triangle"]],
      ...["0", "6", "9", "m", "Space", "Enter"].map((k) => [k, []] as const),
    ] as const) {
      expect(await wavesOf(page, key), `key ${key}`).toEqual(waves);
    }
    // The fifth is mazeratStep, from 180 Hz (3D-8).
    const step = (await starts(page)).at(-1);
    expect(step?.frequency).toBeGreaterThanOrEqual(180 * 0.95 - 0.01);
    expect(step?.frequency).toBeLessThanOrEqual(180 * 1.05 + 0.01);
  });

  test("a key's auto-repeat plays nothing, and at most 4 mazeratShot sounds play at once", async ({
    page,
  }) => {
    await openPreview(page);
    await page.keyboard.down("1");
    // Playwright sends a second keydown of a key already down with `repeat` set.
    await page.keyboard.down("1");
    await page.keyboard.up("1");
    await expect.poll(async () => (await starts(page)).length).toBe(2);
    await frames(page, 2, 500);
    for (let i = 0; i < 6; i++) await page.keyboard.press("2");
    await expect.poll(async () => (await starts(page)).length).toBe(2 + 4);
  });

  test("plays also with muted stored", async ({ page }) => {
    await open(page, "/?seed=19");
    await start(page);
    await pressM(page);
    await page.clock.resume();
    await page.goto("/?preview=sounds");
    await expect(page.getByText(LINES[4], { exact: true })).toBeVisible();
    await page.clock.pauseAt(120_000);
    expect(await wavesOf(page, "1")).toEqual(["sawtooth", "sine"]);
  });
});

test.describe("3.2 The audio context, 3D-8 Starting the audio", () => {
  test("is made on a key press, not before, and is the only one, also in later games", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19");
    // Moving the mouse presses nothing.
    await page.mouse.move(200, 200);
    await page.mouse.move(300, 250);
    await frames(page, 5);
    expect(await contexts(page)).toBe(0);
    await start(page);
    expect(await contexts(page)).toBe(1);
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.press("p");
    await page.keyboard.press("q");
    await expect(prompt(page)).toBeVisible();
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
    expect(await contexts(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test("is made on a mouse button press: a game started by a click and played with the mouse alone is heard, on the one context, also after key presses", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19", "works", GRANT_LOCK);
    expect(await contexts(page)).toBe(0);
    await startByClick(page);
    expect(await contexts(page)).toBe(1);
    expect(await shotsHeard(page, "mouse")).toBe(true);
    await page.keyboard.press("w");
    await frames(page, 2);
    expect(await shotsHeard(page)).toBe(true);
    expect(await contexts(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test("a game started by a click is silent with muted stored", async ({
    page,
  }) => {
    await open(page, "/?seed=19", "works", GRANT_LOCK);
    await start(page);
    await pressM(page);
    await reopen(page, "/?seed=19", 120_000);
    await startByClick(page);
    expect(await contexts(page)).toBe(1);
    expect(await shotsHeard(page, "mouse")).toBe(false);
  });

  for (const [name, press] of [
    ["a key press", (page: Page) => page.keyboard.press("w")],
    [
      "a mouse button press",
      // The right button, which holds X-ray (3D-4) and does not fire.
      (page: Page) => page.mouse.click(300, 250, { button: "right" }),
    ],
  ] as const) {
    test(`a suspended context is resumed on ${name}`, async ({ page }) => {
      const errors = await open(page, "/?seed=19", "works", GRANT_LOCK);
      const setAudio = (blocked: boolean) =>
        page.evaluate((blocked) => {
          const log = (window as unknown as Sounding).__audio;
          log.blocked = blocked;
          for (const context of log.contexts) context.state = "suspended";
        }, blocked);
      const running = () =>
        page.evaluate(() =>
          (window as unknown as Sounding).__audio.contexts.map((c) => c.state),
        );

      // The browser does not let sound start at once.
      await setAudio(true);
      await start(page);
      expect(await shotsHeard(page)).toBe(false);
      await setAudio(false);
      await press(page);
      await frames(page, 2);
      // Before any other press.
      expect(await running()).toEqual(["running"]);
      expect(await shotsHeard(page)).toBe(true);

      // The browser suspends it in the middle of the game.
      await setAudio(false);
      await press(page);
      await frames(page, 2);
      expect(await running()).toEqual(["running"]);
      expect(await shotsHeard(page)).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  for (const [name, mode] of [
    ["the browser has no Web Audio", "none"],
    ["a context cannot be made", "throws"],
    ["its sounds cannot be made", "broken"],
    ["it may not be resumed", "rejects"],
  ] as const) {
    test(`the game runs silently without errors when ${name}`, async ({
      page,
    }) => {
      const errors = await open(page, "/?seed=19", mode);
      // Started by a click, and then by a key.
      await startByClick(page);
      await page.keyboard.press("p");
      await page.keyboard.press("q");
      await expect(prompt(page)).toBeVisible();
      for (const key of ["z", "9"]) await page.keyboard.press(key);
      await start(page);
      await expect(hud(page)).toHaveText(/Lives 2/);
      expect(await shotsHeard(page)).toBe(false);
      // M still sets the stored mute, for a later visit.
      const [key, muted] = await pressM(page);
      await page.keyboard.press("m");
      expect((await stored(page))[key]).not.toBe(muted);
      await page.keyboard.press("p");
      await expect(paused(page)).toBeVisible();
      await page.keyboard.press("p");
      await expect(paused(page)).toBeHidden();
      // It goes on through a death to its end.
      await page.keyboard.down("s");
      for (let i = 0; i < 80 && (await hud(page).isVisible()); i++) {
        if (await page.locator("#panel").isVisible()) break;
        await frames(page, 1, 250);
      }
      await expect(page.locator("#panel")).toContainText("Game over");
      expect(errors).toEqual([]);
    });
  }
});

test.describe("3D-8 Sound in a game", () => {
  test("a nest's Mazerats are heard through panners, and the death they bring, which is not", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=241");
    await start(page);
    for (let i = 0; i < 400; i++) {
      if (/Lives 4/.test(await hud(page).innerText())) break;
      await frames(page, 1);
    }
    await expect(hud(page)).toHaveText(/Lives 4/);
    const all = await starts(page);
    // A mazeratStep: a triangle wave from 180 Hz, at any pitch factor.
    const steps = all.filter((s) => s.wave === "triangle");
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.placed).toBe(true);
      expect(step.heard).toBe(true);
    }
    // The death beep: a square wave from 160 Hz (3.2).
    const deaths = all.filter(
      (s) => s.wave === "square" && Math.abs(s.frequency - 160) < 0.01,
    );
    expect(deaths).toHaveLength(1);
    expect(deaths[0]).toMatchObject({ heard: true, placed: false });
    expect(errors).toEqual([]);
  });

  test("nothing new plays while paused or on the splash", async ({ page }) => {
    await open(page, "/?seed=19");
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.press("p");
    await expect(paused(page)).toBeVisible();
    const before = (await starts(page)).length;
    await page.keyboard.down("Space");
    await frames(page, 20);
    await page.keyboard.up("Space");
    await page.keyboard.press("q");
    await expect(prompt(page)).toBeVisible();
    await frames(page, 10);
    await page.keyboard.press("5");
    await frames(page, 2);
    expect((await starts(page)).length).toBe(before);
  });

  // The way the listener faces and its up, now.
  function listener(page: Page): Promise<{ forward: number[]; up: number[] }> {
    return page.evaluate(() => {
      const [context] = (window as unknown as Sounding).__audio.contexts;
      const { forward, up } = context.listener.at(context.currentTime);
      return { forward, up };
    });
  }
  const dot = (a: number[], b: number[]) =>
    a.reduce((sum, value, i) => sum + value * b[i], 0);

  test("the listener turns with the Vermazer, clockwise to the right", async ({
    page,
  }) => {
    await open(page, "/?seed=19");
    await start(page);
    const { forward, up } = await listener(page);
    // 3 degrees a tick (3D-4), so some 36 degrees.
    await page.keyboard.down("ArrowRight");
    await frames(page, 10);
    await page.keyboard.up("ArrowRight");
    await frames(page, 2);
    const turned = await listener(page);
    const [fx, fy, fz] = forward;
    const [ux, uy, uz] = up;
    const right = [fy * uz - fz * uy, fz * ux - fx * uz, fx * uy - fy * ux];
    expect(dot(turned.forward, forward)).toBeGreaterThan(0.5);
    expect(dot(turned.forward, forward)).toBeLessThan(0.95);
    expect(dot(turned.forward, right)).toBeGreaterThan(0.3);
  });

  // Spec 3D-8: also during the death and respawn view, when the camera is behind and above the
  // Vermazer, looking down on it (3D-6).
  test("the listener keeps the Vermazer's heading, level, during the death and respawn view", async ({
    page,
  }) => {
    await open(page, "/?seed=19");
    for (const key of ["z", "9"]) await page.keyboard.press(key);
    await start(page);
    const before = await listener(page);
    await page.keyboard.down("s");
    for (let i = 0; i < 300; i++) {
      if (/Lives 1/.test(await hud(page).innerText())) break;
      await frames(page, 1);
    }
    await page.keyboard.up("s");
    await expect(hud(page)).toHaveText(/Lives 1/);
    for (let i = 0; i < 6; i++) {
      await frames(page, 1, 250);
      const { forward, up } = await listener(page);
      expect(dot(forward, before.forward), `after ${i + 1}`).toBeCloseTo(1, 5);
      expect(dot(up, before.up)).toBeCloseTo(1, 5);
    }
    // It comes back 2 s after the death, and builds up for 800 ms.
    for (let i = 0; i < 5; i++) {
      await frames(page, 1, 250);
      const { forward, up } = await listener(page);
      expect(dot(forward, before.up), "level").toBeCloseTo(0, 5);
      expect(dot(up, before.up)).toBeCloseTo(1, 5);
    }
  });
});

test.describe("3.2 Mute, 3D-4 M", () => {
  test("M mutes and unmutes while playing, in either case, without pausing, and not by its auto-repeat", async ({
    page,
  }) => {
    await open(page, "/?seed=19");
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.press("m");
    expect(await shotsHeard(page)).toBe(false);
    await expect(paused(page)).toBeHidden();
    await page.keyboard.press("Shift+M");
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.down("m");
    // Playwright sends a second keydown of a key already down with `repeat` set.
    await page.keyboard.down("m");
    await page.keyboard.up("m");
    expect(await shotsHeard(page)).toBe(false);
  });

  test("mute set while paused holds on resuming, in the next game, and after a reload, stored under the game's prefix", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19");
    await start(page);
    await page.keyboard.press("p");
    const [key] = await pressM(page);
    expect(key.startsWith("vermazer-3d.")).toBe(true);
    await expect(paused(page)).toBeVisible();
    await page.keyboard.press("p");
    await expect(paused(page)).toBeHidden();
    expect(await shotsHeard(page)).toBe(false);

    await page.keyboard.press("p");
    await page.keyboard.press("q");
    await start(page);
    expect(await shotsHeard(page)).toBe(false);

    await reopen(page, "/?seed=19", 120_000);
    await start(page);
    expect(await shotsHeard(page)).toBe(false);
    await page.keyboard.press("m");
    expect(await shotsHeard(page)).toBe(true);

    // Unmuted survives a reload too.
    await reopen(page, "/?seed=19", 180_000);
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("on the splash M only sets the letter", async ({ page }) => {
    await open(page, "/?seed=19");
    const before = await stored(page);
    await page.keyboard.press("m");
    await expect(page.locator("#skill")).toHaveText("M1");
    expect(await stored(page)).toEqual(before);
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
  });

  // The celebration screen's M is checked at the end of the campaign in gameflow.spec.ts.
  test("M toggles on the won panel, in the 600 ms after a level's clear, and on the level screen, which stay", async ({
    page,
  }) => {
    await open(page, "/?won=1");
    await page.keyboard.press("Enter");
    const panel = page.locator("#panel");
    for (let i = 0; i < 50 && !(await panel.isVisible()); i++) {
      await frames(page, 1);
    }
    await expect(panel).toBeVisible();
    const [key, muted] = await pressM(page);
    await expect(panel).toBeVisible();
    await page.keyboard.press("m");
    expect((await stored(page))[key]).not.toBe(muted);
    await page.keyboard.press("Escape");
    await expect(prompt(page)).toBeVisible();

    await page.keyboard.press("Space");
    // The first frame drawn after the clearing tick has its score in the HUD.
    for (let i = 0; i < 50; i++) {
      if (/\b2000\b/.test(await hud(page).innerText())) break;
      await frames(page, 1);
    }
    const level = page.locator("#level");
    await expect(level).toBeHidden();
    await page.keyboard.press("m");
    expect((await stored(page))[key]).toBe(muted);
    await frames(page, 4, 300);
    await expect(level).toBeVisible();
    await page.keyboard.press("m");
    expect((await stored(page))[key]).not.toBe(muted);
    await page.keyboard.press("m");
    expect((await stored(page))[key]).toBe(muted);
    await expect(level).toBeVisible();
  });

  test("M toggles on the game-over panel, for the next game", async ({
    page,
  }) => {
    await open(page, "/?seed=19");
    for (const key of ["z", "9"]) await page.keyboard.press(key);
    await start(page);
    await page.keyboard.down("s");
    const panel = page.locator("#panel");
    for (let i = 0; i < 80 && !(await panel.isVisible()); i++) {
      await frames(page, 1, 250);
    }
    await page.keyboard.up("s");
    await expect(panel).toContainText("Game over");
    await page.keyboard.press("m");
    await expect(panel).toBeVisible();
    await start(page);
    expect(await shotsHeard(page)).toBe(false);
    await page.keyboard.press("m");
    expect(await shotsHeard(page)).toBe(true);
  });

  test("sound starts on with any stored value but the game's own for muted", async ({
    page,
  }) => {
    await open(page, "/?seed=19");
    await start(page);
    const [key, muted] = await pressM(page);
    let time = 120_000;
    for (const [value, heard] of [
      [`${muted} `, true],
      [`${muted}x`, true],
      ["", true],
      [muted, false],
    ] as const) {
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [
        key,
        value,
      ] as const);
      await reopen(page, "/?seed=19", time);
      time += 60_000;
      await start(page);
      expect(await shotsHeard(page), JSON.stringify(value)).toBe(heard);
    }
  });

  test("with storage that can be read but not written, a stored mute holds, and M toggles for the page's life", async ({
    page,
  }) => {
    const errors = await open(page, "/?seed=19");
    await start(page);
    const [key, muted] = await pressM(page);
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
      Storage.prototype.removeItem = () => {
        throw new DOMException("not allowed", "SecurityError");
      };
    });
    await reopen(page, "/?seed=19", 120_000);
    await start(page);
    expect(await shotsHeard(page)).toBe(false);
    await page.keyboard.press("m");
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.press("p");
    await page.keyboard.press("q");
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.press("m");
    expect(await shotsHeard(page)).toBe(false);
    expect((await stored(page))[key]).toBe(muted);
    expect(errors).toEqual([]);
  });

  test("with storage that cannot be read, sound starts on, and M works for the page's life", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get: () => {
          throw new DOMException("Storage is not available", "SecurityError");
        },
      });
    });
    const errors = await open(page, "/?seed=19");
    await start(page);
    expect(await shotsHeard(page)).toBe(true);
    await page.keyboard.press("m");
    expect(await shotsHeard(page)).toBe(false);
    await page.keyboard.press("p");
    await page.keyboard.press("q");
    await start(page);
    expect(await shotsHeard(page)).toBe(false);
    expect(errors).toEqual([]);
  });
});
