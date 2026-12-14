import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

async function writeScript(
  page: Page,
  phase: "Before request" | "After response",
  code: string,
) {
  await page.getByRole("button", { name: phase }).click();
  await page.getByRole("textbox", { name: `${phase} script` }).fill(code);
}

test("scripts change the request, keep a value and log", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/login`);
  await page.getByRole("tab", { name: "Scripts" }).click();
  await writeScript(
    page,
    "Before request",
    'req.setHeader("X-From-Script", "yes"); console.log("sending", req.url);',
  );
  await writeScript(
    page,
    "After response",
    'vars.set("token", res.json().path.slice(1));\ntest("status", () => assert(res.status === 200));',
  );

  const first = page.waitForRequest("**/api/proxy");
  await clickSend(page);
  expect((await first).postDataJSON().headers).toContainEqual([
    "X-From-Script",
    "yes",
  ]);
  await page.getByRole("tab", { name: /^Console/ }).click();
  await expect(page.getByText(`sending ${ECHO}/login`)).toBeVisible();
  await page.getByRole("tab", { name: /^Tests/ }).click();
  await expect(
    page.getByRole("list", { name: "Test results" }).getByText("status"),
  ).toBeVisible();

  // The value is there for the next send.
  await page.getByLabel("Request URL").fill(`${ECHO}/use/{{token}}`);
  const second = page.waitForRequest("**/api/proxy");
  await clickSend(page);
  expect((await second).postDataJSON().url).toBe(`${ECHO}/use/login`);
});

test("a collection's script runs, and a failing one stops the send", async ({
  page,
}) => {
  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "Actions for New collection" })
    .click();
  await page.getByRole("menuitem", { name: "Variables…" }).click();
  const settings = page.getByRole("dialog");
  await settings.getByRole("tab", { name: "Scripts" }).click();
  await writeScript(
    page,
    "Before request",
    'req.setUrl(req.url + "?from=collection");',
  );
  await settings.getByRole("button", { name: "Save" }).click();

  await page
    .getByRole("button", { name: "Actions for New collection" })
    .click();
  await page.getByRole("menuitem", { name: "Add request" }).click();
  await page.keyboard.press("Enter");
  await page.getByLabel("Request URL").fill(`${ECHO}/a`);

  const sent = page.waitForRequest("**/api/proxy");
  await clickSend(page);
  expect((await sent).postDataJSON().url).toBe(`${ECHO}/a?from=collection`);

  await page.getByRole("tab", { name: "Scripts" }).click();
  await writeScript(page, "Before request", "while (true) {}");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("It ran for more than 2 seconds.")).toBeVisible();
});
