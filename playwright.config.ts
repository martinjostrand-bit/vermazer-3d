import { defineConfig, devices } from "@playwright/test";

// Without BASE_URL, tests run against `vite preview` of the production build in dist/.
const baseURL = process.env["BASE_URL"] ?? "http://localhost:4173";

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  // Locally, Chromium's software WebGL keeps every core busy; with Playwright's default of
  // half the cores as workers, Firefox then starts too slowly and its first tests time out.
  workers: process.env["CI"] ? undefined : 3,
  reporter: process.env["CI"]
    ? [["list"], ["html", { open: "never" }]]
    : "list",
  use: { baseURL },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        // The page needs WebGL (3D-6). Headless Firefox on Linux has none (Mozilla bug
        // 1375585), so there it runs headed, in a virtual display if there is no other
        // (scripts/e2e.js), and with no GPU its blocklist is overridden to use software
        // rendering.
        headless: process.platform !== "linux",
        launchOptions: { firefoxUserPrefs: { "webgl.force-enabled": true } },
      },
    },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: process.env["BASE_URL"]
    ? undefined
    : {
        command: "npx vite preview --port 4173 --strictPort",
        url: baseURL,
        reuseExistingServer: !process.env["CI"],
      },
});
