import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

async function send(page: Page, url: string, status = "200 OK") {
  await page.getByLabel("Request URL").fill(url);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText(status);
}

test("reopens a history entry with its response, also after a reload", async ({
  page,
}) => {
  await send(page, `${ECHO}/alpha`);
  await send(page, `${ECHO}/beta?status=404`, "404 Not Found");
  await page.reload();
  await expect(page.getByText("No response yet")).toBeVisible();

  await page.getByRole("tab", { name: "History" }).click();
  const history = page.getByLabel("History", { exact: true });
  const tabs = page.getByRole("tablist", { name: "Open requests" });
  const saved = page.getByText(/Saved response from/);

  await history.getByRole("button", { name: /alpha/ }).click();
  await expect(saved).toBeVisible();
  await expect(page.getByText('"path": "/alpha"')).toBeVisible();
  const open = await tabs.getByRole("tab").count();

  // Looking through history reuses the tab.
  await history.getByRole("button", { name: /beta/ }).click();
  await expect(page.getByText('"path": "/beta"')).toBeVisible();
  await expect(page.getByLabel("Response status")).toContainText("404");
  await expect(tabs.getByRole("tab")).toHaveCount(open);

  // A new send replaces the saved response.
  await page.getByRole("button", { name: "Send" }).click();
  await expect(saved).toBeHidden();
});

test("filters history by URL and status", async ({ page }) => {
  await send(page, `${ECHO}/alpha`);
  await send(page, `${ECHO}/beta?status=404`, "404 Not Found");
  await page.getByRole("tab", { name: "History" }).click();
  const history = page.getByLabel("History", { exact: true });
  const filter = page.getByLabel("Filter history");

  await filter.fill("404");
  await expect(page.getByText("1 of 2 requests")).toBeVisible();
  await expect(history.getByRole("button", { name: /alpha/ })).toBeHidden();
  await expect(history.getByRole("button", { name: /beta/ })).toBeVisible();

  await filter.fill("nothing");
  await expect(page.getByText("No matching requests.")).toBeVisible();
  await filter.press("Escape");
  await expect(history.getByRole("button", { name: /alpha/ })).toBeVisible();
});

test("filters collections by request name", async ({ page }) => {
  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByLabel("Name", { exact: true }).press("Enter");
  for (const name of ["Get users", "Get orders"]) {
    await page
      .getByRole("button", { name: "Add request to New collection" })
      .click();
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("Name", { exact: true }).press("Enter");
  }
  const tree = page.getByRole("tree", { name: "Collections" });
  const item = (name: string) => tree.getByRole("treeitem", { name });

  // A match shows even inside a collapsed collection.
  await tree.getByText("New collection").click();
  await expect(item("Get users")).toBeHidden();
  await page.getByLabel("Filter collections").fill("users");
  await expect(item("Get users")).toBeVisible();
  await expect(item("Get orders")).toBeHidden();

  await page.getByRole("button", { name: "Clear filter" }).click();
  await expect(item("Get users")).toBeHidden();
});

test("clearing history removes the saved responses", async ({ page }) => {
  const count = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve, reject) => {
          const open = indexedDB.open("echoyard");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const request = open.result
              .transaction("responses")
              .objectStore("responses")
              .count();
            request.onsuccess = () => {
              open.result.close();
              resolve(request.result);
            };
          };
        }),
    );
  await send(page, `${ECHO}/alpha`);
  await send(page, `${ECHO}/beta`);
  await expect.poll(count).toBe(2);

  await page.getByRole("tab", { name: "History" }).click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect.poll(count).toBe(0);
});
