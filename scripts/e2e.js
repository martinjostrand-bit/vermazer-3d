// Runs the Playwright tests, passing on any arguments. Firefox on Linux runs headed, to have
// WebGL (playwright.config.ts), so on Linux with no display the tests run in a virtual one,
// xvfb-run with 24-bit colour, as GL needs more than its default 8. Elsewhere they run as
// they are.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const playwright = [
  process.execPath,
  fileURLToPath(import.meta.resolve("@playwright/test/cli")),
  "test",
  ...process.argv.slice(2),
];
const display =
  process.platform === "linux" && !process.env.DISPLAY
    ? ["xvfb-run", "--auto-servernum", "--server-args=-screen 0 1280x720x24"]
    : [];
const [command, ...args] = [...display, ...playwright];
const { status, error } = spawnSync(command, args, { stdio: "inherit" });
if (error) throw error;
process.exit(status ?? 1);
