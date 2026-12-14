import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
  await page.getByLabel("Request URL").fill(`${ECHO}/api`);
  await page.getByRole("tab", { name: "Auth" }).click();
  await page.getByLabel("Auth type").selectOption("oauth2");
  await page.getByLabel("Token URL").fill(`${ECHO}/oauth/token`);
  await page.getByLabel("Client ID").fill("app");
});

/** The Authorization header the server echoed back. */
const received = (page: Page, value: string) =>
  expect(page.getByText(value)).toBeVisible();

test("fetches a client credentials token when sending", async ({ page }) => {
  await page.getByLabel("Client secret").fill("s3cret");
  await expect(page.getByLabel("OAuth token status")).toHaveText(
    "No token yet.",
  );
  await clickSend(page);
  await received(page, "Bearer token-for-client_credentials");
  await expect(page.getByLabel("OAuth token status")).toContainText(
    "Token valid until",
  );
});

test("signs in with PKCE in a pop-up, then sends the token", async ({
  page,
}) => {
  await page.getByLabel("Grant type").selectOption("authorization_code");
  await page.getByLabel("Auth URL").fill(`${ECHO}/oauth/authorize`);

  // Nothing is sent without signing in.
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("There's no token yet")).toBeVisible();

  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Get token" }).click();
  await popup;
  await expect(page.getByLabel("OAuth token status")).toContainText(
    "Token valid until",
  );
  await clickSend(page);
  await received(page, "Bearer token-for-authorization_code");

  await page.getByRole("button", { name: "Clear token" }).click();
  await expect(page.getByLabel("OAuth token status")).toHaveText(
    "No token yet.",
  );
});
