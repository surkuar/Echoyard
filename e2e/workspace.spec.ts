import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";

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

  await page.getByRole("button", { name: /Cookies/ }).click();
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

test("theme and request survive a reload", async ({ page }) => {
  const html = page.locator("html");
  const wasDark = await html.evaluate((el) => el.classList.contains("dark"));

  await page.getByRole("button", { name: /Switch to/ }).click();
  await page.getByLabel("Request URL").fill(`${ECHO}/persisted`);
  await page.reload();

  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/persisted`);
  if (wasDark) await expect(html).not.toHaveClass(/dark/);
  else await expect(html).toHaveClass(/dark/);
});
