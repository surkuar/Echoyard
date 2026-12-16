import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import pkg from "../package.json" with { type: "json" };

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("sends a request through the proxy and shows the response", async ({
  page,
}) => {
  await page.getByLabel("HTTP method").selectOption("POST");
  await page.getByLabel("Request URL").fill(`${ECHO}/users?id=7`);
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page.getByText("200 OK")).toBeVisible();
  await expect(page.getByText('"method": "POST"')).toBeVisible();
  await expect(page.getByText('"path": "/users"')).toBeVisible();

  await page.getByRole("tab", { name: /Cookies/ }).click();
  await expect(page.getByRole("cell", { name: "sid" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "abc123" })).toBeVisible();
});

test("shows error status codes", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/missing?status=404`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("404 Not Found")).toBeVisible();
});

test("shows a readable error when the host is unreachable", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill("http://localhost:1/");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Request failed")).toBeVisible();
});

test("theme can be light, dark or follow the system, and survives a reload", async ({
  page,
}) => {
  const html = page.locator("html");

  await page.getByRole("radio", { name: "Light" }).click();
  await expect(html).not.toHaveClass(/dark/);
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(html).toHaveClass(/dark/);

  // Auto follows the OS setting, live.
  await page.getByRole("radio", { name: /Auto/ }).click();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).not.toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveClass(/dark/);

  await page.getByRole("radio", { name: "Light" }).click();
  await page.getByLabel("Request URL").fill(`${ECHO}/persisted`);
  await page.reload();
  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/persisted`);
  await expect(html).not.toHaveClass(/dark/);
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
});

test("data saved under the old app name carries over", async ({ page }) => {
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem(
      "api-tester",
      JSON.stringify({ state: { theme: "light" }, version: 3 }),
    );
  });
  await page.reload();
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  expect(
    await page.evaluate(() => localStorage.getItem("api-tester")),
  ).toBeNull();
  await expect(page.getByText("Echoyard", { exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Echoyard");
});

test("deleting an environment asks first", async ({ page }) => {
  await page.getByRole("button", { name: "Manage environments" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage environments" });
  const staging = dialog.getByRole("button", { name: "Staging", exact: true });
  await staging.click();

  await dialog.getByRole("button", { name: "Delete Staging" }).click();
  await expect(dialog.getByText("Delete with 2 variables?")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(staging).toBeVisible();

  await dialog.getByRole("button", { name: "Delete Staging" }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(staging).toBeHidden();
});

test("shows the app version next to the name", async ({ page }) => {
  await expect(page.getByTitle(`Echoyard version ${pkg.version}`)).toHaveText(
    `v${pkg.version}`,
  );
});

test("native dropdown lists follow the theme (#99)", async ({ page }) => {
  const option = page
    .getByLabel("Active environment")
    .locator("option")
    .first();
  // The tokens --ey-raised and --ey-fg, as each theme resolves them.
  const colors = () =>
    option.evaluate((el) => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.cssText =
        "background-color: var(--ey-raised); color: var(--ey-fg)";
      const want = getComputedStyle(probe);
      const got = getComputedStyle(el);
      const result = {
        matches:
          got.backgroundColor === want.backgroundColor &&
          got.color === want.color,
        background: got.backgroundColor,
      };
      probe.remove();
      return result;
    });

  await page.getByRole("radio", { name: "Light" }).click();
  const light = await colors();
  expect(light.matches).toBe(true);

  await page.getByRole("radio", { name: "Dark" }).click();
  const dark = await colors();
  expect(dark.matches).toBe(true);
  expect(dark.background).not.toBe(light.background);

  await page.getByRole("radio", { name: /Auto/ }).click();
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(colors).toEqual(light);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(colors).toEqual(dark);
});
