import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};

test.describe("Skeleton: the page is live", () => {
  test("shows the title and the version", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle("Vermazer 3D");
    await expect(
      page.getByRole("heading", { name: "Vermazer 3D" }),
    ).toBeVisible();
    await expect(page.getByText(`Version ${version}`)).toBeVisible();
  });
});
