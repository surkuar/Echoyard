import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("globals, collection and request variables are used and explained", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Manage environments" }).click();
  const envs = page.getByRole("dialog", { name: "Manage environments" });
  await envs.getByRole("button", { name: "Globals" }).click();
  await envs.getByLabel("Global variables key 1").fill("host");
  await envs.getByLabel("Global variables value 1").fill(ECHO);
  await envs.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "Actions for New collection" })
    .click();
  await page.getByRole("menuitem", { name: "Variables…" }).click();
  const settings = page.getByRole("dialog", {
    name: "Variables for New collection",
  });
  await settings.getByLabel("Variables key 1").fill("base");
  await settings.getByLabel("Variables value 1").fill("shop");
  await settings.getByRole("button", { name: "Save" }).click();

  await page
    .getByRole("button", { name: "Actions for New collection" })
    .click();
  await page.getByRole("menuitem", { name: "Add request" }).click();
  await page.keyboard.press("Enter");

  await page.getByRole("tab", { name: "Variables" }).click();
  await page.getByLabel("Request variables key 1").fill("id");
  await page.getByLabel("Request variables value 1").fill("42");

  await page.getByLabel("Request URL").fill("{{host}}/{{base}}/{{id}}");
  const tooltip = page.getByRole("tooltip");
  await page.getByText("{{host}}", { exact: true }).hover();
  await expect(tooltip).toHaveText(`host = ${ECHO}from globals`);
  await page.getByText("{{base}}", { exact: true }).hover();
  await expect(tooltip).toHaveText(
    'base = shopfrom collection "New collection"',
  );
  await page.getByText("{{id}}", { exact: true }).hover();
  await expect(tooltip).toHaveText("id = 42from this request");

  const sent = page.waitForRequest("**/api/proxy");
  await clickSend(page);
  expect((await sent).postDataJSON().url).toBe(`${ECHO}/shop/42`);
});
