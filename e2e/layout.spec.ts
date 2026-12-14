import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("the sidebar can be resized and hidden, and stays that way", async ({
  page,
}) => {
  const sidebar = page.locator("#sidebar");
  const handle = page.getByRole("separator", { name: "Resize sidebar" });
  const width = async () => (await sidebar.boundingBox())!.width;
  expect(await width()).toBe(288);

  await handle.focus();
  await handle.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", "304");
  expect(await width()).toBe(304);

  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(400, box.y + 100);
  await page.mouse.up();
  expect(await width()).toBe(400);

  await page.reload();
  await expect.poll(width).toBe(400);

  await page.keyboard.press("Control+b");
  await expect(sidebar).toBeHidden();
  await page.reload();
  await expect(page.getByLabel("Request URL")).toBeVisible();
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(sidebar).toBeVisible();
});

test("request and response can sit side by side", async ({ page }) => {
  const handle = page.getByRole("separator", {
    name: "Resize request and response panes",
  });
  const toggle = page.getByRole("button", { name: "Side-by-side layout" });
  await expect(handle).toHaveAttribute("aria-orientation", "horizontal");
  await handle.press("ArrowDown");
  await expect(handle).toHaveAttribute("aria-valuenow", "52");

  await toggle.click();
  await expect(handle).toHaveAttribute("aria-orientation", "vertical");
  await handle.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "20");
  await handle.press("Enter");
  await expect(handle).toHaveAttribute("aria-valuenow", "50");

  // The URL bar stays usable in the narrower pane.
  const url = page.getByLabel("Request URL");
  expect((await url.boundingBox())!.width).toBeGreaterThan(150);
  await url.fill(`${ECHO}/side`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("200 OK")).toBeVisible();
  const request = (await url.boundingBox())!;
  const status = (await page.getByText("200 OK").boundingBox())!;
  expect(status.x).toBeGreaterThan(request.x + request.width);

  // Too narrow for two columns: back to one, and no button.
  await page.setViewportSize({ width: 1100, height: 720 });
  await expect(toggle).toBeHidden();
  await expect(handle).toHaveAttribute("aria-orientation", "horizontal");
});

test("on a narrow window the sidebar is a drawer", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/drawer`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("200 OK")).toBeVisible();

  await page.setViewportSize({ width: 600, height: 800 });
  const sidebar = page.locator("#sidebar");
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  await expect(sidebar).toBeHidden();
  // Nothing spills off the side.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(600);
  await expect(page.getByRole("button", { name: "Send" })).toBeInViewport();

  await toggle.click();
  await expect(sidebar).toBeVisible();
  await page.getByRole("tab", { name: "History" }).press("Escape");
  await expect(sidebar).toBeHidden();

  // Picking a request closes the drawer.
  await toggle.click();
  await page.getByRole("tab", { name: "History" }).click();
  await page
    .getByLabel("History", { exact: true })
    .getByRole("button", { name: /drawer/ })
    .click();
  await expect(sidebar).toBeHidden();
});
