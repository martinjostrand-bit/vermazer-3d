import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

// Temporary: logs what the page gets for each mouse movement. Never merged.
test.setTimeout(90_000);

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

interface Log {
  __events: string[];
}

test("diagnose mouse", async ({ page }, info) => {
  await page.clock.install({ time: 0 });
  await page.addInitScript({ content: GRANT_LOCK });
  await page.addInitScript(() => {
    const log = window as unknown as Log;
    log.__events = [];
    window.addEventListener("mousemove", (e) => {
      const lock = document.pointerLockElement !== null;
      log.__events.push(
        `x=${e.clientX} dx=${e.movementX} dy=${e.movementY} sx=${e.screenX} lock=${lock} trusted=${e.isTrusted}`,
      );
    });
  });
  await page.goto("/?seed=19");
  const prompt = page.getByText("Click or press Enter to play", {
    exact: true,
  });
  await expect(prompt).toBeVisible();
  await page.clock.pauseAt(60_000);
  const lines: string[] = [];
  const note = async (what: string): Promise<void> => {
    const png = await page.locator("#game").screenshot({
      style:
        "* { visibility: hidden !important; } #game { visibility: visible !important; }",
    });
    const hash = createHash("sha1").update(png).digest("hex").slice(0, 8);
    const events = await page.evaluate(() =>
      (window as unknown as Log).__events.splice(0),
    );
    lines.push(
      `${what}: view=${hash} bytes=${png.length} [${events.join(" | ")}]`,
    );
  };
  const frames = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) await page.clock.fastForward(20);
  };
  await page.mouse.move(100, 300);
  await note("splash, move 100");
  await page.keyboard.press("Enter");
  await expect(prompt).toBeHidden();
  await frames(3);
  await note("game, 3 frames");
  await page.waitForTimeout(400);
  await note("game, 400 ms later");
  await page.mouse.move(400, 300);
  await note("move 400, no frame");
  await frames(3);
  await note("3 frames");
  await page.waitForTimeout(1000);
  await note("1 s later");
  await frames(3);
  await note("3 more frames");
  await page.mouse.move(500, 300);
  await frames(3);
  await note("move 500, 3 frames");
  await page.mouse.move(650, 300);
  await frames(3);
  await note("move 650, 3 frames");
  console.log(`DIAG ${info.repeatEachIndex}\n  ${lines.join("\n  ")}`);
});
