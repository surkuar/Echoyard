import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("signs a request with AWS Signature v4", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/signed`);
  await page.getByRole("tab", { name: /Auth/ }).click();
  await page.getByLabel("Auth type").selectOption("awsv4");
  await page.getByLabel("Access key").fill("AKIDEXAMPLE");
  await page.getByLabel("Secret key").fill("not-a-real-secret");
  await page.getByLabel("Region").fill("eu-west-1");
  await page.getByLabel("Service").fill("execute-api");
  await clickSend(page);
  await expect(page.getByLabel("Response status")).toContainText("200");
  await expect(
    page.getByText(/AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/),
  ).toBeVisible();
});

test("offers Digest auth on a collection", async ({ page }) => {
  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
  await page
    .getByRole("button", { name: "Actions for New collection" })
    .click();
  await page.getByRole("menuitem", { name: "Auth…" }).click();
  const dialog = page.getByRole("dialog", { name: "Auth for New collection" });
  await dialog.getByLabel("Auth type").selectOption("digest");
  await dialog.getByLabel("Username").fill("ada");
  await dialog.getByLabel("Password").fill("pw");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  await page
    .getByRole("button", { name: "Add request to New collection" })
    .click();
  await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
  await page.getByRole("tab", { name: /Auth/ }).click();
  await expect(page.getByLabel("Inherited auth")).toContainText(
    "Uses Digest auth from the collection New collection.",
  );
});
