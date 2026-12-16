import { expect, test } from "@playwright/test";
import { ECHO_PORT, GRPC_PORT } from "../playwright.config";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
  await page.getByLabel("Request URL").fill(`grpc://localhost:${GRPC_PORT}`);
  await expect(page.getByLabel("HTTP method")).toHaveValue("GRPC");
  await page.getByRole("button", { name: "Load methods" }).click();
});

test("makes a unary gRPC call and keeps it in History", async ({ page }) => {
  await page
    .getByLabel("gRPC method", { exact: true })
    .selectOption("greet.Greeter/SayHello");
  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill('{"name": "Ada"}');
  await page.getByRole("button", { name: "Send" }).click();
  const status = page.getByLabel("Response status");
  await expect(status).toContainText("0 OK");
  await expect(page.getByRole("tree")).toContainText("Hello Ada");

  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByLabel("History", { exact: true })).toContainText(
    "gRPC",
  );
});

test("sends an OAuth token as metadata", async ({ page }) => {
  await page.getByRole("tab", { name: "Auth" }).click();
  await page.getByLabel("Auth type").selectOption("oauth2");
  await page
    .getByLabel("Token URL")
    .fill(`http://localhost:${ECHO_PORT}/oauth/token`);
  await page.getByLabel("Client ID").fill("app");
  await page.getByLabel("Client secret").fill("s3cret");

  await page.getByRole("tab", { name: /Message/ }).click();
  await page
    .getByLabel("gRPC method", { exact: true })
    .selectOption("greet.Greeter/SayHello");
  await page.getByRole("textbox", { name: "Message" }).fill('{"name": "Ada"}');
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("tree")).toContainText(
    "Hello Ada with Bearer token-for-client_credentials",
  );
});

test("streams both ways in the message log", async ({ page }) => {
  await page
    .getByLabel("gRPC method", { exact: true })
    .selectOption("greet.Greeter/Chat");
  await page.getByRole("button", { name: "Start" }).click();
  const log = page.getByLabel("Message log");
  await expect(log).toContainText("Connected");
  await page.getByRole("textbox", { name: "Message" }).fill('{"name": "hi"}');
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(log).toContainText("re: hi");
  await page.getByRole("button", { name: "Finish sending" }).click();
  await expect(log).toContainText("Closed (0: OK)");
});
