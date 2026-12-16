import { defineConfig, devices } from "@playwright/test";

// Without BASE_URL, tests run against `vite preview` of the production build in dist/.
const baseURL = process.env["BASE_URL"] ?? "http://localhost:4173";

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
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
        // Headless Firefox on a Linux runner with no GPU blocklists WebGL, which the page
        // needs (3D-6); this lets it run on software rendering.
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
