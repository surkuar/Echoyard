import { expect, type Page } from "@playwright/test";

/**
 * Click Send and wait for this send's reply. Checking the status alone isn't
 * enough: the previous response stays on screen while the next one loads.
 */
export async function clickSend(page: Page) {
  const reply = page.waitForResponse("**/api/proxy");
  await page.getByRole("button", { name: "Send" }).click();
  await (await reply).finished();
  // Send shows Cancel until the new response is in place.
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
}
