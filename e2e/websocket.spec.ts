import { expect, test } from "@playwright/test";
import { SOCKET_PORT } from "../playwright.config";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("connects a WebSocket, exchanges messages and disconnects", async ({
  page,
}) => {
  await page
    .getByLabel("Request URL")
    .fill(`ws://localhost:${SOCKET_PORT}/live`);
  await expect(page.getByLabel("HTTP method")).toHaveValue("WEBSOCKET");
  await expect(page.getByRole("tab", { name: "Body" })).toHaveCount(0);

  await page.getByRole("tab", { name: "Headers" }).click();
  await page.getByLabel("Headers key 1").fill("X-Token");
  await page.getByLabel("Headers value 1").fill("abc");
  await page.getByRole("button", { name: "Connect" }).click();

  const log = page.getByRole("list", { name: "Message log" });
  await expect(log).toContainText("Connected");
  // The greeting shows the header the server was sent.
  await expect(log).toContainText('"x-token":"abc"');

  await page.getByRole("tab", { name: "Message" }).click();
  await page.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.insertText('{"ping": "{{$randomInt}}"}');
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(log.getByLabel("Sent")).toHaveCount(1);
  await expect(log.getByLabel("Received")).toHaveCount(2);
  await expect(log).toContainText(/\{"ping": "\d+"\}/);

  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(log).toContainText("Disconnected");
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeDisabled();
});
